import test from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

// Only the host boundary is stubbed: the writer runs the real sessions, the real
// conflict assessment, the real domain commands and the real pending-review
// store, because those are exactly the parts that must not be re-implemented.
//
// `module.register` (Node >= 20.6) is used instead of `module.registerHooks`
// (Node >= 22.15) because AGENTS.md and the release workflow pin this project at
// Node >= 20. A file-specific data URL keeps the ESM cache entry unique under
// `--test-isolation=none`.
const OBSIDIAN_STUB = "data:text/javascript," + encodeURIComponent(
  '// obsidian stub for mcp-session-writer.test.ts\nexport const getLanguage = () => "en";\n'
);
register("data:text/javascript," + encodeURIComponent(
  "export async function resolve(specifier, context, next) {\n" +
  '  if (specifier === "obsidian" && context.parentURL?.endsWith("/i18n/index.ts")) {\n' +
  `    return { url: ${JSON.stringify(OBSIDIAN_STUB)}, shortCircuit: true };\n` +
  "  }\n" +
  "  return next(specifier, context);\n" +
  "}\n"
));
const { MindTreeSessionWriter } = await import("../src/services/mcp/session-writer");
const { McpToolError } = await import("../src/services/mcp/tool-error");
const { MindTreeSessionRegistry } = await import("../src/services/mind-tree-session-registry");
const { createEmptyDocument, addNode } = await import("../src/domain/tree");
const { parseMindTreeFile, serializeMindTreeFile } = await import("../src/format/document");
const { PendingReviewStore } = await import("../src/services/pending-review-store");
const { t } = await import("../src/i18n");
import type { MindTreeDocument } from "../src/types";

const PATH = "Folder/Tree.mtn.md";

function buildTree(): { document: MindTreeDocument; source: string; rootId: string; first: string; second: string; third: string } {
  const document = createEmptyDocument("Tree");
  const first = addNode(document, document.rootId, "First").id;
  const second = addNode(document, document.rootId, "Second").id;
  const third = addNode(document, first, "Third").id;
  return { document, source: serializeMindTreeFile(document), rootId: document.rootId, first, second, third };
}

class MemoryIO {
  readonly files = new Map<string, string>();
  async exists(path: string): Promise<boolean> { return this.files.has(path); }
  async mkdir(): Promise<void> { /* directories are implicit */ }
  async read(path: string): Promise<string> {
    const value = this.files.get(path);
    if (value === undefined) throw new Error(`missing: ${path}`);
    return value;
  }
  async write(path: string, data: string): Promise<void> { this.files.set(path, data); }
  async remove(path: string): Promise<void> { this.files.delete(path); }
}

interface Participant {
  onSessionChange(snapshot: { reason: string }): void;
  commitActiveDraft(): "committed" | "rejected";
}

function fixture(initial = buildTree()) {
  const files = new Map<string, string>([[PATH, initial.source]]);
  const processCalls: string[] = [];
  const writes: string[] = [];
  const notified: string[] = [];
  const createdTrees: Array<Record<string, unknown>> = [];
  const registry = new MindTreeSessionRegistry();
  const reviewIO = new MemoryIO();
  const review = new PendingReviewStore(reviewIO, () => ({}), { error: () => undefined, warn: () => undefined });
  const writer = new MindTreeSessionWriter({
    sessions: registry,
    fileExists: (path) => files.has(path),
    read: async (path) => {
      const source = files.get(path);
      if (source === undefined) throw new Error(`missing file: ${path}`);
      return source;
    },
    process: async (path, transform) => {
      processCalls.push(path);
      const current = files.get(path);
      if (current === undefined) throw new Error(`missing file: ${path}`);
      const next = transform(current);
      if (next !== current) {
        writes.push(path);
        files.set(path, next);
      }
      return next;
    },
    parseOptions: () => ({}),
    fileReference: async (filePath) => ({
      type: "file",
      resourceId: `rid-${filePath}`,
      pathHint: filePath,
      fileKind: filePath.endsWith(".md") ? "note" : "attachment"
    }),
    creation: {
      create: async (input) => {
        createdTrees.push({ ...input });
        return { path: "New/Tree.mtn.md", documentId: "new-id", rootId: "root", childIds: ["child-1"] };
      }
    },
    notifyExternalChange: (path) => { notified.push(path); },
    review
  });
  const documentAt = (path = PATH) => parseMindTreeFile(files.get(path) ?? "").document;
  const candidateAt = async (path = PATH) => {
    const baseline = documentAt(path);
    const snapshot = await review.inspect(path, files.get(path) ?? "", baseline);
    return snapshot?.candidate ?? baseline;
  };
  const titles = (document: MindTreeDocument) => Object.values(document.nodes).map((node) => node.title).sort();
  return {
    writer, registry, files, processCalls, writes, notified, createdTrees, documentAt, candidateAt, titles,
    review, initial
  };
}

function openView(fixtureState: ReturnType<typeof fixture>, participant?: Participant) {
  const session = fixtureState.registry.acquire(PATH);
  const reasons: string[] = [];
  session.attach("view-1", participant ?? {
    onSessionChange: (snapshot) => { reasons.push(snapshot.reason); },
    commitActiveDraft: () => "committed"
  });
  return { session, reasons };
}

async function expectError(run: () => Promise<unknown>, code: string, message: string): Promise<void> {
  await assert.rejects(run, (error: unknown) => {
    assert.ok(error instanceof McpToolError, `expected McpToolError, got ${String(error)}`);
    assert.equal(error.code, code);
    assert.equal(error.message, message);
    return true;
  });
}

test("adding a node stages it, returns its id, and leaves the file untouched", async () => {
  const fixtureState = fixture();
  const outcome = await fixtureState.writer.addNode(PATH, fixtureState.initial.rootId, "Added");

  assert.deepEqual(fixtureState.writes, []);
  assert.equal(fixtureState.files.get(PATH), fixtureState.initial.source);
  assert.equal(fixtureState.documentAt().nodes[outcome.nodeId], undefined);
  const candidate = await fixtureState.candidateAt();
  assert.equal(candidate.nodes[outcome.nodeId]!.title, "Added");
  assert.deepEqual(fixtureState.titles(candidate), ["Added", "First", "Second", "Third", "Tree"]);
  assert.equal(outcome.path, PATH);
});

test("staged changes accumulate and tool reads see the all-accepted tree", async () => {
  const fixtureState = fixture();
  const first = await fixtureState.writer.addNode(PATH, fixtureState.initial.rootId, "One");
  const second = await fixtureState.writer.addNode(PATH, first.nodeId, "Two");
  assert.deepEqual(fixtureState.writes, []);
  const candidate = await fixtureState.candidateAt();
  assert.equal(candidate.nodes[first.nodeId]!.childIds.includes(second.nodeId), true);
  assert.equal(Object.values(candidate.nodes).filter((node) => node.title === "Two").length, 1);
});

test("staging does not publish to the live session; the view keeps showing the baseline", async () => {
  const fixtureState = fixture();
  const { session, reasons } = openView(fixtureState);
  const outcome = await fixtureState.writer.addNode(PATH, fixtureState.initial.rootId, "Staged");

  assert.deepEqual(reasons.filter((reason) => reason !== "status"), []);
  assert.equal(session.history.dirty, false);
  assert.equal(session.history.canUndo, false);
  assert.equal(session.document!.nodes[outcome.nodeId], undefined);
  assert.equal(session.source, fixtureState.initial.source);
  assert.equal(session.document!.nodes[fixtureState.initial.first]!.title, "First");
});

test("a locked session is refused and no staged record is written", async () => {
  const fixtureState = fixture();
  const { session } = openView(fixtureState);
  await fixtureState.writer.addNode(PATH, fixtureState.initial.rootId, "Warm up");
  const before = fixtureState.files.get(PATH)!;
  const processBefore = fixtureState.processCalls.length;

  session.restoring = true;
  await expectError(
    () => fixtureState.writer.addNode(PATH, fixtureState.initial.rootId, "Forbidden"),
    "conflict-locked",
    t("mcp.error.conflictLocked")
  );
  session.restoring = false;

  assert.equal(fixtureState.files.get(PATH), before);
  // The lock is checked before the tool ever reads the file for staging.
  assert.equal(fixtureState.processCalls.length, processBefore);
  assert.deepEqual(fixtureState.notified, []);
});

test("a live draft or unsaved local work blocks staging", async () => {
  const fixtureState = fixture();
  const { session } = openView(fixtureState);
  session.claimEditor("view-1");
  session.updateTitleDraft("view-1", fixtureState.initial.first, "First", "Draft");

  await expectError(
    () => fixtureState.writer.addNode(PATH, fixtureState.initial.rootId, "Forbidden"),
    "save-conflict",
    t("mcp.error.unsavedChanges")
  );

  session.releaseEditor("view-1");
  session.history.markChanged();
  await expectError(
    () => fixtureState.writer.renameNode(PATH, fixtureState.initial.first, "Forbidden"),
    "save-conflict",
    t("mcp.error.unsavedChanges")
  );
  assert.equal(fixtureState.files.get(PATH), fixtureState.initial.source);
});

test("an external edit is refused and never staged over the newer tree", async () => {
  const fixtureState = fixture();
  const { session } = openView(fixtureState);
  await fixtureState.writer.addNode(PATH, fixtureState.initial.rootId, "Mine");

  // Another editor rewrites the file behind the session's back.
  const external = buildTree().source;
  fixtureState.files.set(PATH, external);

  await expectError(
    () => fixtureState.writer.addNode(PATH, fixtureState.initial.rootId, "Theirs"),
    "save-conflict",
    t("mcp.error.saveConflict")
  );

  assert.equal(fixtureState.files.get(PATH), external);
  assert.deepEqual(fixtureState.writes, []);
  assert.deepEqual(fixtureState.notified, [PATH]);
  assert.equal(session.document!.nodes[fixtureState.initial.first]!.title, "First");
});

test("renaming trims the title and deleting promotes the children in the candidate", async () => {
  const fixtureState = fixture();
  await fixtureState.writer.renameNode(PATH, fixtureState.initial.first, "  Renamed  ");
  const renamed = await fixtureState.candidateAt();
  assert.equal(renamed.nodes[fixtureState.initial.first]!.title, "Renamed");

  const deleted = await fixtureState.writer.deleteNode(PATH, fixtureState.initial.first);
  assert.equal(deleted.removedId, fixtureState.initial.first);
  assert.deepEqual(deleted.promotedChildIds, [fixtureState.initial.third]);
  const document = await fixtureState.candidateAt();
  assert.equal(document.nodes[fixtureState.initial.first], undefined);
  assert.equal(document.nodes[fixtureState.initial.third]!.title, "Third");
  assert.equal(document.nodes[document.rootId]!.childIds.includes(fixtureState.initial.third), true);
});

test("moving a node changes its parent without touching the other branches", async () => {
  const fixtureState = fixture();
  await fixtureState.writer.moveNode(PATH, fixtureState.initial.third, fixtureState.initial.second);
  const document = await fixtureState.candidateAt();
  assert.deepEqual(document.nodes[fixtureState.initial.second]!.childIds, [fixtureState.initial.third]);
  assert.deepEqual(document.nodes[fixtureState.initial.first]!.childIds, []);
});

test("missing nodes and blank titles never reach the staged record", async () => {
  const fixtureState = fixture();
  await expectError(
    () => fixtureState.writer.renameNode(PATH, "nope", "X"),
    "node-not-found",
    t("mcp.error.nodeNotFound", { nodeId: "nope" })
  );
  await expectError(
    () => fixtureState.writer.addNode(PATH, "nope", "X"),
    "node-not-found",
    t("mcp.error.nodeNotFound", { nodeId: "nope" })
  );
  await expectError(
    () => fixtureState.writer.addNode(PATH, fixtureState.initial.rootId, "   "),
    "invalid-arguments",
    t("mcp.error.invalidArguments", { detail: "title" })
  );
  await expectError(
    () => fixtureState.writer.deleteNode(PATH, fixtureState.initial.rootId),
    "invalid-operation",
    "The root node cannot be deleted."
  );
  assert.deepEqual(fixtureState.writes, []);
  assert.equal(await fixtureState.review.hasPending(PATH), false);
  assert.equal(fixtureState.files.get(PATH), fixtureState.initial.source);
});

test("a linked file keeps its own name: no sync is started by a tool", async () => {
  const fixtureState = fixture();
  const outcome = await fixtureState.writer.linkFile(PATH, fixtureState.initial.second, "Notes/Report.pdf");
  const node = (await fixtureState.candidateAt()).nodes[fixtureState.initial.second]!;
  assert.deepEqual(node.resource, {
    type: "file", resourceId: "rid-Notes/Report.pdf", pathHint: "Notes/Report.pdf", fileKind: "attachment"
  });
  assert.equal(node.titleSync, "off");
  assert.equal(node.title, "Second");
  assert.equal(outcome.nodeId, fixtureState.initial.second);
});

test("an association is refused on a node that already carries one", async () => {
  const fixtureState = fixture();
  await fixtureState.writer.linkFile(PATH, fixtureState.initial.second, "Notes/Report.pdf");
  await expectError(
    () => fixtureState.writer.linkFile(PATH, fixtureState.initial.second, "Notes/Other.pdf"),
    "invalid-operation",
    t("notice.associationTargetChanged")
  );
  const unlinked = await fixtureState.writer.unlinkFile(PATH, fixtureState.initial.second);
  const node = (await fixtureState.candidateAt()).nodes[unlinked.nodeId]!;
  assert.equal(node.resource, undefined);
  assert.equal(node.titleSync, undefined);
});

test("node links are one-way and reject self or second links", async () => {
  const fixtureState = fixture();
  await fixtureState.writer.linkNode(PATH, fixtureState.initial.second, fixtureState.initial.third);
  const linked = await fixtureState.candidateAt();
  assert.equal(linked.nodes[fixtureState.initial.second]!.nodeLink, fixtureState.initial.third);
  assert.equal(linked.nodes[fixtureState.initial.third]!.nodeLink, undefined);

  await expectError(
    () => fixtureState.writer.linkNode(PATH, fixtureState.initial.second, fixtureState.initial.first),
    "invalid-operation",
    t("notice.associationTargetChanged")
  );
  await expectError(
    () => fixtureState.writer.linkNode(PATH, fixtureState.initial.third, fixtureState.initial.third),
    "invalid-operation",
    t("notice.associationTargetChanged")
  );

  await fixtureState.writer.unlinkNode(PATH, fixtureState.initial.second);
  assert.equal((await fixtureState.candidateAt()).nodes[fixtureState.initial.second]!.nodeLink, undefined);
});

test("create_tree is not reviewable: a new file is written through the creation path", async () => {
  const fixtureState = fixture();
  const created = await fixtureState.writer.createTree({ title: "New", folder: "New", children: ["One"] });
  assert.deepEqual(fixtureState.createdTrees, [
    { title: "New", folderPath: "New", children: ["One"], focus: false }
  ]);
  assert.deepEqual(created, { path: "New/Tree.mtn.md", documentId: "new-id", rootId: "root", childIds: ["child-1"] });
});

test("create_tree invents no folder or children and always asks for no focus", async () => {
  const fixtureState = fixture();
  await fixtureState.writer.createTree({ title: "Solo" });
  assert.deepEqual(fixtureState.createdTrees, [{ title: "Solo", focus: false }]);
});
