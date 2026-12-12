import { cloneDocument } from "../domain/tree";
import {
  collectReviewItems,
  decideReview,
  pendingReviewItems,
  type ReviewDecision,
  type ReviewDecisions
} from "../domain/review";
import { parseMindTreeFile, serializeMindTreeFile, type ParseMindTreeOptions } from "../format/document";
import { isMindTreePath } from "../format/resource-id";
import { utf8ByteLength } from "../input-limits";
import type { MindTreeDocument, NodeId } from "../types";
import { canonicalTreePath } from "./pending-conflict-store";
import { SerialTaskQueue } from "./serial-lane";
import { snapshotPathHash } from "./snapshot-store";

/**
 * Durable staging area for MCP modifications awaiting review.
 *
 * An MCP write never touches `.mtn.md`: it extends the candidate document here,
 * and the view diffs that candidate against the persisted baseline. Because the
 * candidate is serialized with the normal `.mtn.md` writer and re-parsed on
 * load, the sidecar is untrusted input handled by the same format validation as
 * a real tree file. The baseline's content hash ties the staged candidate to
 * the bytes it was computed from; if the file changes underneath, the staging
 * record is discarded instead of being applied to a tree it never matched.
 */
export const PENDING_REVIEW_DIRECTORY = ".mind-tree-nature-data/pending";
export const MAX_PENDING_REVIEW_SOURCE_BYTES = 8 * 1024 * 1024;
const MAX_PENDING_REVIEW_DECISIONS = 10_000;
const PENDING_REVIEW_VERSION = 1;

export interface PendingReviewIO {
  exists(path: string): Promise<boolean>;
  mkdir(path: string): Promise<void>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  remove(path: string): Promise<void>;
}

export interface PendingReviewLogger {
  error(message: string, detail?: unknown): void;
  warn(message: string): void;
}

export interface PendingReviewSnapshot {
  readonly path: string;
  readonly baselineHash: string;
  /** Parsed persisted tree the staged changes were computed against. */
  readonly baseline: MindTreeDocument;
  /** The "everything accepted" tree MCP reads and the review diffs against. */
  readonly candidate: MindTreeDocument;
  readonly decisions: ReviewDecisions;
}

export interface PendingReviewStageInput {
  readonly path: string;
  readonly baselineSource: string;
  readonly baseline: MindTreeDocument;
  /** Runs inside a clone of the candidate; returns the node the tool reports. */
  readonly run: (candidate: MindTreeDocument) => NodeId;
}

interface StoredPendingReview {
  readonly version: number;
  readonly path: string;
  readonly documentId?: string;
  readonly baselineHash: string;
  readonly candidateSource: string;
  readonly decisions: Record<string, { signature: string; decision: ReviewDecision }>;
}

const defaultLogger: PendingReviewLogger = {
  error: (message, detail) => console.error(message, detail),
  warn: (message) => console.warn(message)
};

export function pendingReviewKey(path: string): string {
  return snapshotPathHash(path);
}

export function pendingReviewFilePath(path: string): string {
  return `${PENDING_REVIEW_DIRECTORY}/${pendingReviewKey(path)}.json`;
}

/** Stable content hash; only equality matters, not cryptographic strength. */
export function pendingReviewHash(source: string): string {
  let first = 0x811c9dc5;
  let second = 0x01000193;
  for (let index = 0; index < source.length; index += 1) {
    const code = source.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193) >>> 0;
    second = Math.imul(second ^ code, 0x85ebca6b) >>> 0;
  }
  return `${first.toString(16).padStart(8, "0")}${second.toString(16).padStart(8, "0")}`;
}

export type PendingReviewEvent = "changed" | "invalidated" | "cleared";

export class PendingReviewStore {
  private readonly cache = new Map<string, PendingReviewSnapshot>();
  private readonly listeners = new Set<(path: string, event: PendingReviewEvent) => void>();
  private readonly lanes = new Map<string, SerialTaskQueue>();

  constructor(
    private readonly io: PendingReviewIO,
    private readonly parseOptions: () => Readonly<ParseMindTreeOptions>,
    private readonly logger: PendingReviewLogger = defaultLogger
  ) {}

  subscribe(listener: (path: string, event: PendingReviewEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The in-memory record wins; disk is consulted once per path. */
  async inspect(
    path: string,
    baselineSource: string,
    baseline: MindTreeDocument
  ): Promise<PendingReviewSnapshot | undefined> {
    const key = canonicalTreePath(path);
    const cached = this.cache.get(key);
    if (cached) {
      if (cached.baselineHash === pendingReviewHash(baselineSource)) return cached;
      await this.invalidate(key, "The staged tree no longer matches the file on disk.");
      return undefined;
    }
    if (!isMindTreePath(key)) return undefined;
    return this.load(key, baselineSource, baseline);
  }

  /** Extend the staged candidate; never writes the `.mtn.md` itself. */
  async stage(input: PendingReviewStageInput): Promise<{ snapshot: PendingReviewSnapshot; nodeId: NodeId }> {
    const key = canonicalTreePath(input.path);
    return this.serial(key, async () => {
      const snapshot = await this.require(key, input.baselineSource, input.baseline);
      const decisions = snapshot?.decisions ?? {};
      const draft = cloneDocument(snapshot?.candidate ?? input.baseline);
      const nodeId = input.run(draft);
      const next: PendingReviewSnapshot = {
        path: key,
        baselineHash: pendingReviewHash(input.baselineSource),
        baseline: snapshot?.baseline ?? input.baseline,
        candidate: draft,
        decisions
      };
      const source = this.serializeVerified(draft, input.baselineSource);
      await this.persist(next, source);
      this.cache.set(key, next);
      this.emit(key, "changed");
      return { snapshot: next, nodeId };
    });
  }

  /** Decide one change, or its whole subtree, and persist the new candidate. */
  async decide(
    path: string,
    baselineSource: string,
    baseline: MindTreeDocument,
    nodeId: NodeId,
    decision: ReviewDecision,
    subtree: boolean
  ): Promise<PendingReviewSnapshot | undefined> {
    const key = canonicalTreePath(path);
    return this.serial(key, async () => {
      const snapshot = await this.require(key, baselineSource, baseline);
      if (!snapshot) return undefined;
      const items = collectReviewItems(snapshot.baseline, snapshot.candidate);
      const result = decideReview(
        snapshot.baseline,
        snapshot.candidate,
        snapshot.decisions,
        items,
        nodeId,
        decision,
        subtree
      );
      if (result.candidate === snapshot.candidate && result.decisions === snapshot.decisions) {
        return snapshot;
      }
      const next: PendingReviewSnapshot = {
        ...snapshot,
        candidate: result.candidate,
        decisions: result.decisions
      };
      const source = this.serializeVerified(next.candidate, baselineSource);
      await this.persist(next, source);
      this.cache.set(key, next);
      this.emit(key, "changed");
      return next;
    });
  }

  /** Accept or reject every still-pending change of this tree. */
  async decideAll(
    path: string,
    baselineSource: string,
    baseline: MindTreeDocument,
    decision: ReviewDecision
  ): Promise<PendingReviewSnapshot | undefined> {
    const key = canonicalTreePath(path);
    return this.serial(key, async () => {
      const snapshot = await this.require(key, baselineSource, baseline);
      if (!snapshot) return undefined;
      const items = collectReviewItems(snapshot.baseline, snapshot.candidate);
      if (pendingReviewItems(items, snapshot.decisions).length === 0) return snapshot;
      const result = decideReview(
        snapshot.baseline,
        snapshot.candidate,
        snapshot.decisions,
        items,
        snapshot.baseline.rootId,
        decision,
        true
      );
      const next: PendingReviewSnapshot = {
        ...snapshot,
        candidate: result.candidate,
        decisions: result.decisions
      };
      const source = this.serializeVerified(next.candidate, baselineSource);
      await this.persist(next, source);
      this.cache.set(key, next);
      this.emit(key, "changed");
      return next;
    });
  }

  /**
   * Delete the staged record after the accepted candidate reached the disk.
   *
   * `expected` guards the narrow race where another tool call staged a newer
   * change while the view was saving the accepted one: that newer record must
   * not be deleted by the older completion step.
   */
  async clear(path: string, expected?: PendingReviewSnapshot): Promise<void> {
    const key = canonicalTreePath(path);
    await this.serial(key, async () => {
      if (expected && this.cache.get(key) !== expected) return;
      this.cache.delete(key);
      await this.removeFile(key);
      this.emit(key, "cleared");
    });
  }

  /** True when a staged record exists for the path (used by tests and wiring). */
  async hasPending(path: string): Promise<boolean> {
    const key = canonicalTreePath(path);
    if (this.cache.has(key)) return true;
    try {
      return await this.io.exists(pendingReviewFilePath(key));
    } catch (error) {
      this.logger.warn(`Unable to check the staged review record: ${String(error)}`);
      return false;
    }
  }

  private async require(
    path: string,
    baselineSource: string,
    baseline: MindTreeDocument
  ): Promise<PendingReviewSnapshot | undefined> {
    const snapshot = await this.inspect(path, baselineSource, baseline);
    if (!snapshot) return undefined;
    if (snapshot.baseline.documentId !== baseline.documentId) {
      await this.invalidate(path, "The tree identity changed while a review was staged.");
      return undefined;
    }
    return snapshot;
  }

  private async load(
    path: string,
    baselineSource: string,
    baseline: MindTreeDocument
  ): Promise<PendingReviewSnapshot | undefined> {
    const file = pendingReviewFilePath(path);
    let exists = false;
    try {
      exists = await this.io.exists(file);
    } catch (error) {
      this.logger.warn(`Unable to read the staged review record: ${String(error)}`);
      return undefined;
    }
    if (!exists) return undefined;
    let raw: string;
    try {
      raw = await this.io.read(file);
    } catch (error) {
      this.logger.warn(`Unable to read the staged review record: ${String(error)}`);
      return undefined;
    }
    if (utf8ByteLength(raw) > MAX_PENDING_REVIEW_SOURCE_BYTES) {
      await this.invalidate(path, "The staged review record exceeded its size limit.");
      return undefined;
    }
    let stored: StoredPendingReview;
    try {
      stored = parseStored(raw, path);
    } catch (error) {
      this.logger.warn(`Discarding an invalid staged review record: ${String(error)}`);
      await this.invalidate(path, "The staged review record could not be read.");
      return undefined;
    }
    if (stored.baselineHash !== pendingReviewHash(baselineSource)) {
      await this.invalidate(path, "The file changed on disk after the staged change was created.");
      return undefined;
    }
    let candidate: MindTreeDocument;
    try {
      candidate = parseMindTreeFile(stored.candidateSource, this.parseOptions()).document;
    } catch (error) {
      this.logger.warn(`Discarding an unparseable staged candidate: ${String(error)}`);
      await this.invalidate(path, "The staged change could not be parsed.");
      return undefined;
    }
    if (stored.documentId && candidate.documentId !== stored.documentId) {
      await this.invalidate(path, "The staged change belongs to a different tree identity.");
      return undefined;
    }
    const snapshot: PendingReviewSnapshot = {
      path,
      baselineHash: stored.baselineHash,
      baseline,
      candidate,
      decisions: stored.decisions
    };
    this.cache.set(path, snapshot);
    return snapshot;
  }

  private serializeVerified(document: MindTreeDocument, baselineSource: string): string {
    const source = serializeMindTreeFile(document, baselineSource);
    parseMindTreeFile(source, this.parseOptions());
    return source;
  }

  private async persist(snapshot: PendingReviewSnapshot, candidateSource: string): Promise<void> {
    const stored: StoredPendingReview = {
      version: PENDING_REVIEW_VERSION,
      path: snapshot.path,
      ...(snapshot.candidate.documentId ? { documentId: snapshot.candidate.documentId } : {}),
      baselineHash: snapshot.baselineHash,
      candidateSource,
      decisions: snapshot.decisions as StoredPendingReview["decisions"]
    };
    const raw = JSON.stringify(stored);
    if (utf8ByteLength(raw) > MAX_PENDING_REVIEW_SOURCE_BYTES) {
      throw new Error("The staged review record exceeds its size limit.");
    }
    await this.ensureDirectory(PENDING_REVIEW_DIRECTORY);
    await this.io.write(pendingReviewFilePath(snapshot.path), raw);
  }

  /** Vault adapters create one folder at a time, so walk the prefix. */
  private async ensureDirectory(directory: string): Promise<void> {
    const parts = directory.split("/");
    for (let index = 1; index <= parts.length; index += 1) {
      const path = parts.slice(0, index).join("/");
      try {
        if (!await this.io.exists(path)) await this.io.mkdir(path);
      } catch (error) {
        // An existing folder may race the check; a real failure surfaces on write.
        this.logger.warn(`Unable to prepare the staged review directory: ${String(error)}`);
      }
    }
  }

  private async invalidate(path: string, reason: string): Promise<void> {
    this.logger.warn(`Discarding staged MCP changes for ${path}: ${reason}`);
    this.cache.delete(path);
    await this.removeFile(path);
    this.emit(path, "invalidated");
  }

  private async removeFile(path: string): Promise<void> {
    try {
      await this.io.remove(pendingReviewFilePath(path));
    } catch {
      // A missing file is the expected state; a real failure must not block a
      // review from being dismissed, so the in-memory record is still dropped.
    }
  }

  private serial<T>(path: string, task: () => Promise<T>): Promise<T> {
    let lane = this.lanes.get(path);
    if (!lane) {
      lane = new SerialTaskQueue();
      this.lanes.set(path, lane);
    }
    return lane.serial(task);
  }

  private emit(path: string, event: PendingReviewEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(path, event);
      } catch (error) {
        this.logger.error("A staged-review listener failed", error);
      }
    }
  }
}

function parseStored(raw: string, path: string): StoredPendingReview {
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
  const record = parsed as Record<string, unknown>;
  if (record.version !== PENDING_REVIEW_VERSION) throw new Error("unsupported version");
  if (record.path !== path) throw new Error("path mismatch");
  if (typeof record.baselineHash !== "string" || !/^[0-9a-f]{16}$/.test(record.baselineHash)) {
    throw new Error("invalid baseline hash");
  }
  if (typeof record.candidateSource !== "string" || record.candidateSource.length === 0) {
    throw new Error("missing candidate");
  }
  if (record.documentId !== undefined && typeof record.documentId !== "string") {
    throw new Error("invalid document id");
  }
  const decisions = record.decisions;
  if (!decisions || typeof decisions !== "object" || Array.isArray(decisions)) {
    throw new Error("missing decisions");
  }
  const entries = Object.entries(decisions as Record<string, unknown>);
  if (entries.length > MAX_PENDING_REVIEW_DECISIONS) throw new Error("too many decisions");
  const clean: Record<string, { signature: string; decision: ReviewDecision }> = {};
  for (const [nodeId, value] of entries) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid decision");
    const item = value as Record<string, unknown>;
    if (typeof item.signature !== "string" || (item.decision !== "accepted" && item.decision !== "rejected")) {
      throw new Error("invalid decision");
    }
    clean[nodeId] = { signature: item.signature, decision: item.decision };
  }
  return {
    version: PENDING_REVIEW_VERSION,
    path,
    ...(typeof record.documentId === "string" ? { documentId: record.documentId } : {}),
    baselineHash: record.baselineHash,
    candidateSource: record.candidateSource,
    decisions: clean
  };
}
