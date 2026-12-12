import { addNode, deleteNodeOnly, getDepth, moveNodes, renameNode } from "../../domain/tree";
import { createNodeLink, NodeLinkError, removeNodeLinks } from "../../domain/node-link";
import { parseMindTreeFile, type ParseMindTreeOptions } from "../../format/document";
import { isMindTreePath } from "../../format/resource-id";
import { MAX_MIND_TREE_DEPTH, MAX_MIND_TREE_NODES, exceedsDepthBudget, exceedsNodeBudget } from "../../input-limits";
import { t } from "../../i18n";
import type { MindTreeDocument, NodeId, ResourceRef } from "../../types";
import { assessExternalVersion } from "../document-conflict";
import { SaveConflictError } from "../document-session";
import type { MindTreeSessionRegistry, SharedMindTreeSession } from "../mind-tree-session-registry";
import { canonicalTreePath } from "../pending-conflict-store";
import type { McpCreatedTree } from "./contracts";
import { McpToolError, normalizeToolError, type McpToolErrorCode } from "./tool-error";

/** The identity this writer uses when it publishes a change to a shared session. */
const HEADLESS_ORIGIN = "mcp-headless";

/** Where a new tree comes from. The one creation path lives in tree-creation.ts. */
export interface MindTreeCreatePort {
  create(input: {
    title: string;
    folderPath?: string;
    children?: readonly string[];
    focus?: boolean;
  }): Promise<{ path: string; documentId?: string; rootId: NodeId; childIds: NodeId[] }>;
}

export interface MindTreeSessionWriterPorts {
  /** The same registry open views use, so a canvas and a tool share one history. */
  sessions: MindTreeSessionRegistry;
  fileExists(path: string): boolean;
  read(path: string): Promise<string>;
  /** `Vault.process`: the compare-and-set read, under the vault's per-file lock. */
  process(path: string, transform: (source: string) => string): Promise<unknown>;
  parseOptions(): Readonly<ParseMindTreeOptions>;
  /** Turns one existing vault file into a stable resource reference. */
  fileReference(filePath: string): Promise<ResourceRef>;
  creation: MindTreeCreatePort;
  /** Tells open views for this path to re-read the disk after a refused write. */
  notifyExternalChange(path: string): void;
  /**
   * The durable staging area. Tool writes extend a candidate here instead of
   * the `.mtn.md`, so the user can review every change before it is applied.
   */
  review: MindTreeReviewStagePort;
}

/** Narrow boundary the writer needs from the pending-review store. */
export interface MindTreeReviewStagePort {
  stage(input: {
    path: string;
    baselineSource: string;
    baseline: MindTreeDocument;
    run: (candidate: MindTreeDocument) => NodeId;
  }): Promise<{ nodeId: NodeId; snapshot: { candidate: MindTreeDocument } }>;
}

export interface MindTreeWriteOutcome {
  readonly path: string;
  /** The document exactly as it was persisted (external settings merged in). */
  readonly document: MindTreeDocument;
  readonly nodeId: NodeId;
}

export interface MindTreeDeleteOutcome {
  readonly path: string;
  readonly document: MindTreeDocument;
  readonly removedId: NodeId;
  readonly promotedChildIds: NodeId[];
}

/**
 * Headless *staged* writes for MCP tools.
 *
 * A tool never edits `.mtn.md`: `apply` reads the newest bytes under the vault's
 * per-file lock, proves the live session agrees with them, and then extends the
 * durable review candidate maintained by the pending-review store. The view
 * diffs that candidate against the baseline and asks the user to accept or
 * reject each change; only an approved candidate reaches the file. Three rules
 * are non-negotiable:
 *
 * 1. A tool may not stage a change on top of a document with unsaved local work
 *    or an unresolved external version, because the review baseline would then
 *    describe a tree the user cannot see.
 * 2. If the disk no longer matches the session baseline — another editor wrote,
 *    the identity changed, or the external data cannot be parsed — staging is
 *    abandoned and reported, never forced onto the new tree.
 * 3. A file that already has a file-level lock the writer cannot see
 *    (`mutationLocked`) is refused, because the user is in the middle of
 *    resolving something and a tool must not decide it for them.
 *
 * Tool reads and later tool calls see the staged candidate, i.e. the tree as if
 * every staged change had been accepted, so review state never changes the
 * structure a client works against.
 */
export class MindTreeSessionWriter {
  constructor(private readonly ports: MindTreeSessionWriterPorts) {}

  async addNode(treePath: string, parentId: NodeId, title: string, index?: number): Promise<MindTreeWriteOutcome> {
    return this.apply(treePath, "invalid-operation", (draft) => {
      if (!draft.nodes[parentId]) throw this.nodeNotFound(parentId);
      const clean = title.trim();
      if (!clean) throw this.invalidTitle();
      // Checked here, not left to the domain, so the client can branch on
      // node-limit/depth-limit instead of parsing an English sentence.
      if (exceedsNodeBudget(Object.keys(draft.nodes).length, 1)) throw this.nodeLimit();
      if (exceedsDepthBudget(getDepth(draft, parentId) + 1)) throw this.depthLimit();
      return addNode(draft, parentId, clean, index).id;
    });
  }

  async moveNode(treePath: string, nodeId: NodeId, targetId: NodeId): Promise<MindTreeWriteOutcome> {
    return this.apply(treePath, "invalid-operation", (draft) => {
      if (!draft.nodes[nodeId]) throw this.nodeNotFound(nodeId);
      if (!draft.nodes[targetId]) throw this.nodeNotFound(targetId);
      moveNodes(draft, [nodeId], targetId, "inside");
      return nodeId;
    });
  }

  async renameNode(treePath: string, nodeId: NodeId, title: string): Promise<MindTreeWriteOutcome> {
    return this.apply(treePath, "invalid-operation", (draft) => {
      if (!draft.nodes[nodeId]) throw this.nodeNotFound(nodeId);
      if (!title.trim()) throw this.invalidTitle();
      renameNode(draft, nodeId, title);
      return nodeId;
    });
  }

  /** Deletes one node and promotes its children; never a branch, never a file. */
  async deleteNode(treePath: string, nodeId: NodeId): Promise<MindTreeDeleteOutcome> {
    let promotedChildIds: NodeId[] = [];
    const outcome = await this.apply(treePath, "invalid-operation", (draft) => {
      const node = draft.nodes[nodeId];
      if (!node) throw this.nodeNotFound(nodeId);
      promotedChildIds = [...node.childIds];
      deleteNodeOnly(draft, nodeId);
      return nodeId;
    });
    return { path: outcome.path, document: outcome.document, removedId: nodeId, promotedChildIds };
  }

  async linkFile(treePath: string, nodeId: NodeId, filePath: string): Promise<MindTreeWriteOutcome> {
    // Identity resolution is vault work, not a document mutation, so it happens
    // before the write lane is entered and before any session is touched.
    const reference = await this.ports.fileReference(filePath);
    return this.apply(treePath, "invalid-operation", (draft) => {
      const node = draft.nodes[nodeId];
      if (!node) throw this.nodeNotFound(nodeId);
      // The interactive association refuses a node that already carries an
      // association; a tool must not stack a second one on top.
      if (node.resource || node.nodeLink) throw this.associationRefused();
      node.resource = structuredClone(reference);
      // Deliberately NOT the interactive default: filename sync can later rename
      // (move) the user's existing file, and a link tool must never schedule a
      // file move the client did not ask for.
      node.titleSync = "off";
      return nodeId;
    });
  }

  async unlinkFile(treePath: string, nodeId: NodeId): Promise<MindTreeWriteOutcome> {
    return this.apply(treePath, "invalid-operation", (draft) => {
      const node = draft.nodes[nodeId];
      if (!node) throw this.nodeNotFound(nodeId);
      // Removing an absent resource is a no-op, like every other tree command;
      // the returned node view reports the node's real state either way.
      delete node.resource;
      delete node.titleSync;
      return nodeId;
    });
  }

  async linkNode(treePath: string, sourceId: NodeId, targetId: NodeId): Promise<MindTreeWriteOutcome> {
    return this.apply(treePath, "invalid-operation", (draft) => {
      if (!draft.nodes[sourceId]) throw this.nodeNotFound(sourceId);
      if (!draft.nodes[targetId]) throw this.nodeNotFound(targetId);
      try {
        createNodeLink(draft, sourceId, targetId);
      } catch (error) {
        if (error instanceof NodeLinkError) throw this.describeNodeLinkError(error, sourceId, targetId);
        throw error;
      }
      return sourceId;
    });
  }

  async unlinkNode(treePath: string, sourceId: NodeId): Promise<MindTreeWriteOutcome> {
    return this.apply(treePath, "invalid-operation", (draft) => {
      if (!draft.nodes[sourceId]) throw this.nodeNotFound(sourceId);
      removeNodeLinks(draft, sourceId);
      return sourceId;
    });
  }

  /**
   * Creates a new tree through the one shared creation path, without focus.
   *
   * No permission check here: the single server only listens while the user
   * enabled it, and whether a call is approved is the MCP client's policy for
   * that endpoint — not a per-tool switch inside the plugin.
   */
  async createTree(input: { title: string; folder?: string; children?: readonly string[] }): Promise<McpCreatedTree> {
    const created = await this.ports.creation.create({
      title: input.title,
      ...(input.folder !== undefined ? { folderPath: input.folder } : {}),
      ...(input.children ? { children: input.children } : {}),
      // Focus stealing is forbidden for a tool call: the user may be typing.
      focus: false
    });
    return {
      path: created.path,
      ...(created.documentId ? { documentId: created.documentId } : {}),
      rootId: created.rootId,
      childIds: created.childIds
    };
  }

  /**
   * The single guarded staging boundary every command goes through.
   *
   * The command runs on a clone of the staged candidate inside the session's
   * serial lane, so two tool calls from the same client cannot interleave, and
   * no view mutation or file write can slip between the baseline check and the
   * staging write.
   */
  private async apply(
    treePath: string,
    fallback: McpToolErrorCode,
    run: (document: MindTreeDocument) => NodeId
  ): Promise<{ path: string; document: MindTreeDocument; nodeId: NodeId }> {
    const path = canonicalTreePath(treePath);
    if (!isMindTreePath(path) || !this.ports.fileExists(path)) {
      throw new McpToolError("tree-not-found", t("mcp.error.treeNotFound", { target: path }));
    }
    const session = this.ports.sessions.acquire(path);
    try {
      await this.initialize(session, path);
      return await session.history.runExclusiveWrite(async () => {
        if (session.mutationLocked) throw this.conflictLocked();
        // The review baseline must be the tree the user sees. A draft or an
        // unsaved local command would otherwise surface as tool changes.
        if (session.draft) throw this.unsavedChanges();
        if (session.commitEditorBeforeMutation(HEADLESS_ORIGIN) === "rejected") throw this.conflictLocked();
        if (session.history.dirty) throw this.unsavedChanges();
        const options = this.ports.parseOptions();
        let latest = "";
        // Reading through `Vault.process` hands us the newest bytes under the
        // same per-file lock a write would use, while returning them unchanged
        // makes Obsidian skip the write entirely.
        await this.ports.process(path, (source) => {
          latest = source;
          return source;
        });
        if (!latest) throw new McpToolError("tree-not-found", t("mcp.error.treeNotFound", { target: path }));
        let baseline: MindTreeDocument;
        try {
          baseline = parseMindTreeFile(latest, options).document;
        } catch {
          throw new McpToolError("tree-not-found", t("mcp.error.treeNotFound", { target: path }));
        }
        if (session.document) {
          const liveBaseline = session.history.sourceBaseline || session.source;
          const assessment = assessExternalVersion(liveBaseline, session.document, latest, options);
          if (assessment.kind !== "unchanged") {
            // `choose` means a real external edit, `blocked` means an identity
            // or format problem. Both end the attempt; neither may be forced.
            this.ports.notifyExternalChange(path);
            throw new McpToolError("save-conflict", t("mcp.error.saveConflict"));
          }
        }
        try {
          const staged = await this.ports.review.stage({
            path,
            baselineSource: latest,
            baseline,
            run
          });
          return { path, document: staged.snapshot.candidate, nodeId: staged.nodeId };
        } catch (error) {
          throw this.toToolError(error, fallback);
        }
      });
    } finally {
      // A session nobody else uses is dropped again; a session an open view owns
      // is left alone, and a locked one is kept so its conflict can be resolved.
      this.ports.sessions.releaseSession(session, HEADLESS_ORIGIN);
    }
  }

  /** A tool must not start from a half-loaded session with no document. */
  private async initialize(session: SharedMindTreeSession, path: string): Promise<void> {
    if (session.initialized) return;
    const source = await this.ports.read(path);
    try {
      const document = parseMindTreeFile(source, this.ports.parseOptions()).document;
      session.initialize(document, source);
    } catch (error) {
      session.initialize(undefined, source, error instanceof Error ? error.message : String(error));
      throw new McpToolError("tree-not-found", t("mcp.error.treeNotFound", { target: path }));
    }
  }

  private toToolError(error: unknown, fallback: McpToolErrorCode): McpToolError {
    if (error instanceof McpToolError) return error;
    // A locked session is never a generic failure: the client has to stop and
    // let the user resolve the pending version first.
    if (error instanceof SaveConflictError) return this.conflictLocked();
    return normalizeToolError(error, fallback);
  }

  private describeNodeLinkError(error: NodeLinkError, sourceId: NodeId, targetId: NodeId): McpToolError {
    switch (error.code) {
      case "missing-source": return this.nodeNotFound(sourceId);
      case "missing-target": return this.nodeNotFound(targetId);
      case "source-has-resource":
        return new McpToolError("invalid-operation", t("notice.nodeLinkBlockedByResource"));
      case "self":
      case "source-linked":
        return new McpToolError("invalid-operation", t("notice.associationTargetChanged"));
    }
  }

  private conflictLocked(): McpToolError {
    return new McpToolError("conflict-locked", t("mcp.error.conflictLocked"));
  }

  /** The review baseline must be a settled document, not a half-open editor. */
  private unsavedChanges(): McpToolError {
    return new McpToolError("save-conflict", t("mcp.error.unsavedChanges"));
  }

  private nodeNotFound(nodeId: NodeId): McpToolError {
    return new McpToolError("node-not-found", t("mcp.error.nodeNotFound", { nodeId }));
  }

  private nodeLimit(): McpToolError {
    return new McpToolError("node-limit", t("mcp.error.nodeLimit", { max: MAX_MIND_TREE_NODES }));
  }

  private depthLimit(): McpToolError {
    return new McpToolError("depth-limit", t("mcp.error.depthLimit", { max: MAX_MIND_TREE_DEPTH }));
  }

  private invalidTitle(): McpToolError {
    return new McpToolError("invalid-arguments", t("mcp.error.invalidArguments", { detail: "title" }));
  }

  private associationRefused(): McpToolError {
    return new McpToolError("invalid-operation", t("notice.associationTargetChanged"));
  }
}
