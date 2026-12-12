import test from "node:test";
import assert from "node:assert/strict";
import { addNode, createEmptyDocument, deleteNodeOnly, renameNode } from "../src/domain/tree";
import {
  buildReviewPresentation,
  collectReviewItems,
  decideReview,
  ghostReviewNodeId,
  type ReviewDecisions
} from "../src/domain/review";
import type { MindTreeDocument, NodeId } from "../src/types";

function tree(): { document: MindTreeDocument; root: NodeId; a: NodeId; b: NodeId; c: NodeId; d: NodeId } {
  const document = createEmptyDocument("Tree");
  const a = addNode(document, document.rootId, "A").id;
  const b = addNode(document, document.rootId, "B").id;
  const c = addNode(document, a, "C").id;
  const d = addNode(document, c, "D").id;
  return { document, root: document.rootId, a, b, c, d };
}

function addOnly(): { baseline: MindTreeDocument; candidate: MindTreeDocument; added: NodeId } {
  const { document, root } = tree();
  const baseline = structuredClone(document);
  const candidate = structuredClone(document);
  const added = addNode(candidate, root, "New").id;
  return { baseline, candidate, added };
}

test("an added node is a pending green change and accepting keeps it", () => {
  const { baseline, candidate, added } = addOnly();
  const items = collectReviewItems(baseline, candidate);
  assert.equal(items.length, 1);
  assert.equal(items[0]!.kind, "added");

  const presentation = buildReviewPresentation(baseline, candidate, {});
  assert.equal(presentation.document.nodes[added]!.title, "New");
  const visual = presentation.visualByNodeId.get(added);
  assert.equal(visual?.kind, "added");
  assert.equal(visual?.side, "new");
  assert.equal(visual?.state, "pending");
  assert.deepEqual(presentation.pendingItemIds, [added]);
  assert.equal(presentation.processedCount, 0);
  assert.equal(presentation.totalCount, 1);

  const decided = decideReview(baseline, candidate, {}, items, added, "accepted", false);
  assert.deepEqual(decided.candidate, candidate, "accepting never mutates the candidate");
  const after = buildReviewPresentation(baseline, decided.candidate, decided.decisions);
  assert.equal(after.visualByNodeId.get(added)?.state, "accepted");
  assert.equal(after.pendingItemIds.length, 0);
  assert.equal(after.processedCount, 1);
  assert.equal(after.totalCount, 1);
});

test("rejecting an added subtree removes it from the candidate", () => {
  const { document, root } = tree();
  const baseline = structuredClone(document);
  const candidate = structuredClone(document);
  const added = addNode(candidate, root, "New").id;
  const child = addNode(candidate, added, "Child").id;
  const items = collectReviewItems(baseline, candidate);
  assert.equal(items.length, 2);

  const decided = decideReview(baseline, candidate, {}, items, added, "rejected", true);
  assert.deepEqual(decided.candidate, baseline);
  assert.equal(decided.decisions[added]?.decision, "rejected");
  assert.equal(decided.decisions[child]?.decision, "rejected");

  const presentation = buildReviewPresentation(baseline, decided.candidate, decided.decisions);
  assert.equal(presentation.items.length, 0);
  assert.equal(presentation.pendingItemIds.length, 0);
  // Vanished rejected changes stay in the processed count for the x/n display.
  assert.equal(presentation.processedCount, 2);
  assert.equal(presentation.totalCount, 2);
});

test("a deleted node is a red ghost carrying its old subtree", () => {
  const { document, root, a, c, d } = tree();
  const baseline = structuredClone(document);
  const candidate = structuredClone(document);
  deleteNodeOnly(candidate, c);

  const items = collectReviewItems(baseline, candidate);
  assert.deepEqual(items.map((item) => [item.id, item.kind]), [[c, "removed"]]);

  const presentation = buildReviewPresentation(baseline, candidate, {});
  const ghost = ghostReviewNodeId(c);
  assert.equal(presentation.document.nodes[ghost]?.title, "C");
  assert.equal(presentation.document.nodes[ghostReviewNodeId(d)]?.title, "D");
  assert.equal(presentation.document.nodes[ghost]?.childIds[0], ghostReviewNodeId(d));
  assert.equal(presentation.document.nodes[root]!.childIds.includes(ghost), false, "ghost C stays under A");
  assert.equal(presentation.document.nodes[a]!.childIds[0], ghost);
  assert.equal(presentation.visualByNodeId.get(ghost)?.kind, "removed");
  assert.equal(presentation.visualByNodeId.get(ghost)?.side, "old");
  assert.deepEqual(presentation.pendingItemIds, [c]);
  assert.equal(presentation.pendingNodeByRealId.get(c), ghost);
});

test("rejecting a deletion restores the node and re-parents promoted children", () => {
  const { document, root, a, c, d } = tree();
  const baseline = structuredClone(document);
  const candidate = structuredClone(document);
  deleteNodeOnly(candidate, c);
  // delete_node_only promotes D to A in the staged candidate.
  assert.equal(candidate.nodes[a]!.childIds.includes(d), true);

  const items = collectReviewItems(baseline, candidate);
  const decided = decideReview(baseline, candidate, {}, items, c, "rejected", false);
  assert.deepEqual(decided.candidate, baseline);
  assert.equal(decided.candidate.nodes[c]!.childIds[0], d);
  assert.equal(decided.candidate.nodes[a]!.childIds.includes(c), true, "C returns under A");
  assert.equal(decided.candidate.nodes[root]!.childIds.includes(c), false);
});

test("rejecting an added branch returns a moved baseline node to its old parent", () => {
  const { document, root, b } = tree();
  const baseline = structuredClone(document);
  const candidate = structuredClone(document);
  const added = addNode(candidate, root, "Added").id;
  candidate.nodes[root]!.childIds = candidate.nodes[root]!.childIds.filter((id) => id !== b);
  candidate.nodes[added]!.childIds.push(b);

  const items = collectReviewItems(baseline, candidate);
  assert.deepEqual(items.map((item) => [item.id, item.kind]), [[added, "added"]]);

  const decided = decideReview(baseline, candidate, {}, items, added, "rejected", true);
  assert.deepEqual(decided.candidate, baseline);
  assert.equal(decided.candidate.nodes[root]!.childIds.includes(b), true);
});

test("a modified intermediate node shows both subtrees and rolls back on reject", () => {
  const { document, a, c, d } = tree();
  const baseline = structuredClone(document);
  const candidate = structuredClone(document);
  renameNode(candidate, c, "C2");

  const items = collectReviewItems(baseline, candidate);
  assert.deepEqual(items.map((item) => [item.id, item.kind]), [[c, "modified"]]);

  const presentation = buildReviewPresentation(baseline, candidate, {});
  const ghost = ghostReviewNodeId(c);
  // The old (red) copy is inserted before the new (green) copy under A.
  assert.deepEqual(presentation.document.nodes[a]!.childIds, [ghost, c]);
  assert.equal(presentation.document.nodes[ghost]!.title, "C");
  assert.equal(presentation.document.nodes[ghost]!.childIds[0], ghostReviewNodeId(d));
  assert.equal(presentation.document.nodes[c]!.title, "C2");
  assert.equal(presentation.document.nodes[c]!.childIds[0], d);
  assert.equal(presentation.visualByNodeId.get(ghost)?.side, "old");
  assert.equal(presentation.visualByNodeId.get(c)?.side, "new");
  assert.deepEqual(presentation.pendingItemIds, [c]);

  const decided = decideReview(baseline, candidate, {}, items, c, "rejected", false);
  assert.deepEqual(decided.candidate, baseline);
  const after = buildReviewPresentation(baseline, decided.candidate, decided.decisions);
  assert.equal(after.items.length, 0);
});

test("rejecting a rename keeps an unrelated added child", () => {
  const { document, c } = tree();
  const baseline = structuredClone(document);
  const candidate = structuredClone(document);
  const added = addNode(candidate, c, "Added").id;
  renameNode(candidate, c, "C2");

  const items = collectReviewItems(baseline, candidate);
  assert.deepEqual(new Set(items.map((item) => item.id)), new Set([c, added]));

  const renameItem = items.find((item) => item.id === c)!;
  const decided = decideReview(baseline, candidate, {}, items, c, "rejected", false);
  assert.equal(decided.candidate.nodes[c]!.title, "C");
  assert.equal(decided.candidate.nodes[c]!.childIds.includes(added), true);
  assert.equal(decided.decisions[c]?.signature, renameItem.signature);
});

test("a node moved to a new parent keeps its old red copy at the old position", () => {
  const { document, a, b, c } = tree();
  const baseline = structuredClone(document);
  const candidate = structuredClone(document);
  candidate.nodes[a]!.childIds = candidate.nodes[a]!.childIds.filter((id) => id !== c);
  candidate.nodes[b]!.childIds.push(c);

  const items = collectReviewItems(baseline, candidate);
  assert.equal(items.length, 1);
  assert.equal(items[0]!.kind, "modified");

  const presentation = buildReviewPresentation(baseline, candidate, {});
  const ghost = ghostReviewNodeId(c);
  assert.equal(presentation.document.nodes[a]!.childIds.includes(ghost), true);
  assert.equal(presentation.document.nodes[b]!.childIds.includes(c), true);
});

test("adding a child at index 0 does not flag its unchanged siblings", () => {
  const { document, root } = tree();
  const baseline = structuredClone(document);
  const candidate = structuredClone(document);
  addNode(candidate, root, "First", 0);
  const items = collectReviewItems(baseline, candidate);
  assert.deepEqual(items.map((item) => item.kind), ["added"]);
});

test("deleting a leaf does not flag the siblings that moved up", () => {
  const { document, b } = tree();
  const baseline = structuredClone(document);
  const candidate = structuredClone(document);
  deleteNodeOnly(candidate, b);
  const items = collectReviewItems(baseline, candidate);
  assert.deepEqual(items.map((item) => item.kind), ["removed"]);
});

test("decisions are only valid for the exact change that was reviewed", () => {
  const { baseline, candidate, added } = addOnly();
  const items = collectReviewItems(baseline, candidate);
  const accepted: ReviewDecisions = {
    [added]: { signature: items[0]!.signature, decision: "accepted" }
  };
  const changed = structuredClone(candidate);
  renameNode(changed, added, "Changed again");

  const presentation = buildReviewPresentation(baseline, changed, accepted);
  assert.equal(presentation.visualByNodeId.get(added)?.state, "pending");
  assert.deepEqual(presentation.pendingItemIds, [added]);
  assert.equal(presentation.processedCount, 0);
});
