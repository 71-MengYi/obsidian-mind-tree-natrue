import test from "node:test";
import assert from "node:assert/strict";
import { addNode, createEmptyDocument, renameNode } from "../src/domain/tree";
import { buildReviewPresentation, collectReviewItems, type ReviewDecisions } from "../src/domain/review";
import { parseMindTreeFile, serializeMindTreeFile } from "../src/format/document";
import {
  PendingReviewStore,
  pendingReviewFilePath,
  pendingReviewHash,
  type PendingReviewIO
} from "../src/services/pending-review-store";
import type { MindTreeDocument, NodeId } from "../src/types";

const PATH = "Folder/Tree.mtn.md";

class MemoryIO implements PendingReviewIO {
  readonly files = new Map<string, string>();
  readonly folders = new Set<string>();
  removed: string[] = [];

  async exists(path: string): Promise<boolean> {
    return this.files.has(path);
  }
  async mkdir(path: string): Promise<void> {
    this.folders.add(path);
  }
  async read(path: string): Promise<string> {
    const value = this.files.get(path);
    if (value === undefined) throw new Error(`missing: ${path}`);
    return value;
  }
  async write(path: string, data: string): Promise<void> {
    this.files.set(path, data);
  }
  async remove(path: string): Promise<void> {
    this.removed.push(path);
    this.files.delete(path);
  }
}

function fixture(initial?: MindTreeDocument): {
  io: MemoryIO;
  store: PendingReviewStore;
  baseline: MindTreeDocument;
  source: string;
} {
  const baseline = initial ?? createTree();
  const source = serializeMindTreeFile(baseline);
  const io = new MemoryIO();
  const store = new PendingReviewStore(io, () => ({}), { error: () => {}, warn: () => {} });
  return { io, store, baseline, source };
}

function createTree(): MindTreeDocument {
  const document = createEmptyDocument("Tree");
  addNode(document, document.rootId, "A");
  addNode(document, document.rootId, "B");
  return document;
}

function storeFor(io: MemoryIO): PendingReviewStore {
  return new PendingReviewStore(io, () => ({}), { error: () => {}, warn: () => {} });
}

test("staging keeps the tree file untouched and exposes an all-accepted candidate", async () => {
  const { io, store, baseline, source } = fixture();
  let added = "";
  const staged = await store.stage({
    path: PATH,
    baselineSource: source,
    baseline,
    run: (candidate) => {
      added = addNode(candidate, candidate.rootId, "New").id;
      return added;
    }
  });

  assert.equal(staged.nodeId, added);
  assert.equal(staged.snapshot.candidate.nodes[added]!.title, "New");
  assert.equal(io.files.has(pendingReviewFilePath(PATH)), true);
  const inspected = await store.inspect(PATH, source, baseline);
  assert.equal(inspected?.candidate.nodes[added]!.title, "New");
  const presentation = buildReviewPresentation(baseline, inspected!.candidate, inspected!.decisions);
  assert.deepEqual(presentation.pendingItemIds, [added]);
});

test("a second tool call extends the same staged candidate", async () => {
  const { store, baseline, source } = fixture();
  await store.stage({
    path: PATH,
    baselineSource: source,
    baseline,
    run: (candidate) => addNode(candidate, candidate.rootId, "First").id
  });
  const second = await store.stage({
    path: PATH,
    baselineSource: source,
    baseline,
    run: (candidate) => addNode(candidate, candidate.rootId, "Second").id
  });
  const titles = Object.values(second.snapshot.candidate.nodes).map((node) => node.title).sort();
  assert.deepEqual(titles, ["A", "B", "First", "Second", "Tree"]);
});

test("an accepted change is retained and the decision survives a reload", async () => {
  const { io, store, baseline, source } = fixture();
  const added: NodeId = await store.stage({
    path: PATH,
    baselineSource: source,
    baseline,
    run: (candidate) => addNode(candidate, candidate.rootId, "New").id
  }).then((result) => result.nodeId);
  await store.decide(PATH, source, baseline, added, "accepted", false);

  const reloaded = storeFor(io);
  const inspected = await reloaded.inspect(PATH, source, baseline);
  assert.equal(inspected!.decisions[added]?.decision, "accepted");
  const presentation = buildReviewPresentation(baseline, inspected!.candidate, inspected!.decisions);
  assert.equal(presentation.pendingItemIds.length, 0);
  assert.equal(presentation.processedCount, 1);
  assert.equal(presentation.totalCount, 1);
});

test("rejecting an added node removes it from the candidate and records the decision", async () => {
  const { store, baseline, source } = fixture();
  const added = (await store.stage({
    path: PATH,
    baselineSource: source,
    baseline,
    run: (candidate) => addNode(candidate, candidate.rootId, "New").id
  })).nodeId;
  const decided = await store.decide(PATH, source, baseline, added, "rejected", false);
  assert.equal(decided?.candidate.nodes[added], undefined);
  assert.equal(decided?.decisions[added]?.decision, "rejected");
  const inspected = await store.inspect(PATH, source, baseline);
  const presentation = buildReviewPresentation(baseline, inspected!.candidate, inspected!.decisions);
  assert.equal(presentation.items.length, 0);
  assert.equal(presentation.processedCount, 1);
});

test("rejecting a rename restores the baseline title", async () => {
  const { store, baseline, source } = fixture();
  const target = baseline.nodes[baseline.rootId]!.childIds[0]!;
  await store.stage({
    path: PATH,
    baselineSource: source,
    baseline,
    run: (candidate) => {
      renameNode(candidate, target, "Renamed");
      return target;
    }
  });
  const decided = await store.decide(PATH, source, baseline, target, "rejected", false);
  assert.equal(decided?.candidate.nodes[target]!.title, "A");
  assert.equal(collectReviewItems(baseline, decided!.candidate).length, 0);
});

test("decideAll accepts every pending change and reports full progress", async () => {
  const { store, baseline, source } = fixture();
  await store.stage({
    path: PATH,
    baselineSource: source,
    baseline,
    run: (candidate) => addNode(candidate, candidate.rootId, "One").id
  });
  await store.stage({
    path: PATH,
    baselineSource: source,
    baseline,
    run: (candidate) => addNode(candidate, candidate.rootId, "Two").id
  });
  const decided = await store.decideAll(PATH, source, baseline, "accepted");
  const presentation = buildReviewPresentation(baseline, decided!.candidate, decided!.decisions);
  assert.equal(presentation.items.length, 2);
  assert.equal(presentation.pendingItemIds.length, 0);
  assert.equal(presentation.processedCount, 2);
  assert.equal(presentation.totalCount, 2);
});

test("a baseline change on disk discards the staged record instead of applying it", async () => {
  const { io, store, baseline, source } = fixture();
  await store.stage({
    path: PATH,
    baselineSource: source,
    baseline,
    run: (candidate) => addNode(candidate, candidate.rootId, "New").id
  });
  const events: string[] = [];
  store.subscribe((path) => events.push(path));
  const changedSource = serializeMindTreeFile(baseline) + "\n";
  const inspected = await store.inspect(PATH, changedSource, baseline);
  assert.equal(inspected, undefined);
  assert.equal(io.files.has(pendingReviewFilePath(PATH)), false);
  assert.deepEqual(events, [PATH]);
});

test("a corrupted sidecar is discarded and never surfaces as a pending review", async () => {
  const { io, store, baseline, source } = fixture();
  const file = pendingReviewFilePath(PATH);
  io.files.set(file, "{ not json");
  const inspected = await store.inspect(PATH, source, baseline);
  assert.equal(inspected, undefined);
  assert.equal(io.files.has(file), false);
});

test("clear removes the record after the accepted candidate is saved", async () => {
  const { io, store, baseline, source } = fixture();
  await store.stage({
    path: PATH,
    baselineSource: source,
    baseline,
    run: (candidate) => addNode(candidate, candidate.rootId, "New").id
  });
  await store.clear(PATH);
  assert.equal(io.files.has(pendingReviewFilePath(PATH)), false);
  assert.equal(await store.hasPending(PATH), false);
});

test("the persisted candidate is a real .mtn.md document", async () => {
  const { io, store, baseline, source } = fixture();
  const added = (await store.stage({
    path: PATH,
    baselineSource: source,
    baseline,
    run: (candidate) => addNode(candidate, candidate.rootId, "New").id
  })).nodeId;
  const raw = io.files.get(pendingReviewFilePath(PATH))!;
  const parsed = JSON.parse(raw) as { candidateSource: string; baselineHash: string };
  assert.equal(parsed.baselineHash, pendingReviewHash(source));
  const document = parseMindTreeFile(parsed.candidateSource).document;
  assert.equal(document.nodes[added]!.title, "New");
});
