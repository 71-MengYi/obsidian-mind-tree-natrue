import type { MindTreeDocument, MindTreeNode, NodeId } from "../types";
import { cloneDocument, collectBranchIds, pruneNodeLinksAfterRemoval } from "./tree";
import { getDocumentTreeIndex, invalidateDocumentTreeIndex, type DocumentTreeIndex } from "./tree-index";

/**
 * Staged-change review ("git-like diff" for MCP writes).
 *
 * MCP tools never write `.mtn.md` directly. They extend a staged candidate
 * document; the view diffs it against the persisted baseline and lets the user
 * accept or reject each change. This module is pure: it computes the diff, the
 * red/green composite tree the canvas renders, and the effect of a rejection,
 * so every rule can be tested without a vault, a session or a DOM.
 *
 * Accepting a change is NOT a tree mutation: the candidate already contains it,
 * and the whole candidate is persisted once every change has been decided.
 * Rejecting one is the only operation that mutates the candidate: an addition
 * is deleted, a deletion is restored from the baseline, and a modification is
 * rolled back to the baseline node while keeping unrelated additions beneath it.
 */

export type ReviewChangeKind = "added" | "removed" | "modified";
export type ReviewDecision = "accepted" | "rejected";

/** One API-level change; the review unit for hover buttons and the x/n counter. */
export interface ReviewItem {
  readonly id: NodeId;
  readonly kind: ReviewChangeKind;
  /**
   * Content fingerprint. A later MCP call that changes the same node again
   * produces a different signature, so an old decision cannot silently approve
   * the new change.
   */
  readonly signature: string;
  /** Parent in the tree that contains the change (candidate unless removed). */
  readonly parentId: NodeId | null;
}

export interface ReviewDecisionRecord {
  readonly signature: string;
  readonly decision: ReviewDecision;
}

export type ReviewDecisions = Readonly<Record<NodeId, ReviewDecisionRecord>>;

/** Where one rendered node sits in the diff. */
export type ReviewNodeKind = ReviewChangeKind | "context";
export type ReviewNodeSide = "new" | "old" | "context";
export type ReviewNodeState = "pending" | "accepted" | "context";

export interface ReviewNodeVisual {
  readonly kind: ReviewNodeKind;
  readonly side: ReviewNodeSide;
  readonly realId: NodeId;
  readonly state: ReviewNodeState;
}

export interface ReviewPresentation {
  /** The composite tree the canvas renders; ghost nodes are included. */
  readonly document: MindTreeDocument;
  readonly items: readonly ReviewItem[];
  /** Real node ids that still need a decision, in presentation order. */
  readonly pendingItemIds: readonly NodeId[];
  /** Preferred presentation id for every pending real id (real copy if any). */
  readonly pendingNodeByRealId: ReadonlyMap<NodeId, NodeId>;
  /** Presentation node id to real node id (identity for real nodes). */
  readonly realIdByNodeId: ReadonlyMap<NodeId, NodeId>;
  readonly visualByNodeId: ReadonlyMap<NodeId, ReviewNodeVisual>;
  readonly processedCount: number;
  readonly totalCount: number;
}

/** Prefix that can never collide with a generated node id. */
const GHOST_PREFIX = "mtn-review-old:";

export function ghostReviewNodeId(realId: NodeId, document?: MindTreeDocument): NodeId {
  const preferred = `${GHOST_PREFIX}${realId}`;
  if (!document || !document.nodes[preferred]) return preferred;
  let suffix = 2;
  while (document.nodes[`${preferred}#${suffix}`]) suffix += 1;
  return `${preferred}#${suffix}`;
}

export function isGhostReviewNodeId(nodeId: NodeId): boolean {
  return nodeId.startsWith(GHOST_PREFIX);
}

/** Two FNV-1a passes: a stable, dependency-free content fingerprint. */
function hashText(input: string): string {
  let first = 0x811c9dc5;
  let second = 0x01000193;
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193) >>> 0;
    second = Math.imul(second ^ code, 0x85ebca6b) >>> 0;
  }
  return first.toString(16).padStart(8, "0") + second.toString(16).padStart(8, "0");
}

/**
 * Fields that make a node's content. Timestamps are excluded on purpose:
 * adding a child touches its parent's `updatedAt`, which must not make the
 * parent look modified. Child order is compared separately as a position.
 */
function contentKey(node: MindTreeNode): string {
  return hashText(JSON.stringify([
    node.title,
    node.resource ?? null,
    node.titleSync ?? null,
    node.nodeLink ?? null,
    node.markers ?? null,
    node.numbering ?? null,
    node.collapsed ?? null,
    node.style ?? null,
    node.unknownFields ?? null
  ]));
}

function positionKey(document: MindTreeDocument, index: DocumentTreeIndex, nodeId: NodeId): string {
  // Only the parent is structural for review purposes. MCP has no
  // before/after move, and comparing sibling indexes would flag every
  // following sibling when one node is inserted or removed — one tool call
  // would produce a whole row of fake "modified" items.
  return index.parentById.get(nodeId) ?? "#root";
}

function siblingPosition(document: MindTreeDocument, parentId: NodeId | null, nodeId: NodeId): number {
  if (!parentId) return 0;
  const parent = document.nodes[parentId];
  if (!parent) return 0;
  const position = parent.childIds.indexOf(nodeId);
  return position < 0 ? parent.childIds.length : position;
}

/** Diff the persisted baseline against the staged candidate. */
export function collectReviewItems(
  baseline: Readonly<MindTreeDocument>,
  candidate: Readonly<MindTreeDocument>
): ReviewItem[] {
  const baselineIndex = getDocumentTreeIndex(baseline as MindTreeDocument);
  const candidateIndex = getDocumentTreeIndex(candidate as MindTreeDocument);
  const baselineIds = new Set(baselineIndex.preorderIds);
  const candidateIds = new Set(candidateIndex.preorderIds);
  const items: ReviewItem[] = [];
  const seen = new Set<NodeId>();
  nodeIds(baselineIndex, candidateIndex).forEach((id) => {
    if (seen.has(id)) return;
    seen.add(id);
    const before = baseline.nodes[id];
    const after = candidate.nodes[id];
    if (before && !after) {
      items.push({
        id,
        kind: "removed",
        signature: `removed:${contentKey(before)}`,
        parentId: baselineIndex.parentById.get(id) ?? null
      });
      return;
    }
    if (!before && after) {
      items.push({
        id,
        kind: "added",
        signature: `added:${contentKey(after)}`,
        parentId: candidateIndex.parentById.get(id) ?? null
      });
      return;
    }
    if (!before || !after) return;
    const beforeParent = baselineIndex.parentById.get(id) ?? null;
    const afterParent = candidateIndex.parentById.get(id) ?? null;
    const beforeKey = `${contentKey(before)}@${positionKey(baseline as MindTreeDocument, baselineIndex, id)}`;
    const afterKey = `${contentKey(after)}@${positionKey(candidate as MindTreeDocument, candidateIndex, id)}`;
    if (beforeKey === afterKey) return;
    // A promoted child is a consequence of deleting its parent, not a second
    // change: `delete_node` promotes every child, and flagging each one would
    // turn one deletion into a whole subtree of review items. The same applies
    // to a node that moved into a newly added branch.
    const sameContent = contentKey(before) === contentKey(after);
    if (sameContent && !isStructuralChange(beforeParent, afterParent, baselineIndex, candidateIds, baselineIds)) return;
    items.push({
      id,
      kind: "modified",
      signature: `modified:${beforeKey}>${afterKey}`,
      parentId: afterParent
    });
  });
  return items;
}

/** True when the parent move is a real edit, not a promotion by deletion/addition. */
function isStructuralChange(
  beforeParent: NodeId | null,
  afterParent: NodeId | null,
  baselineIndex: DocumentTreeIndex,
  candidateIds: ReadonlySet<NodeId>,
  baselineIds: ReadonlySet<NodeId>
): boolean {
  if (beforeParent && !candidateIds.has(beforeParent)) {
    // The old parent was removed. Surviving under the nearest surviving
    // ancestor is pure promotion; landing anywhere else is a real move.
    let ancestor: NodeId | null = beforeParent;
    while (ancestor && !candidateIds.has(ancestor)) {
      ancestor = baselineIndex.parentById.get(ancestor) ?? null;
    }
    return ancestor !== afterParent;
  }
  if (afterParent && !baselineIds.has(afterParent)) return false;
  return true;
}

function nodeIds(baselineIndex: DocumentTreeIndex, candidateIndex: DocumentTreeIndex): NodeId[] {
  // Candidate order first: it is the order the user will browse. Baseline-only
  // ids are then appended so a removed branch still shows up in the diff.
  const ids = [...candidateIndex.preorderIds];
  const known = new Set(ids);
  for (const id of baselineIndex.preorderIds) if (!known.has(id)) ids.push(id);
  return ids;
}

export function isItemPending(item: ReviewItem, decisions: ReviewDecisions): boolean {
  return decisions[item.id]?.signature !== item.signature;
}

export function pendingReviewItems(
  items: readonly ReviewItem[],
  decisions: ReviewDecisions
): ReviewItem[] {
  return items.filter((item) => isItemPending(item, decisions));
}

/**
 * Descendant review items of one change. For a modified node the candidate
 * structure wins (that is what the user sees under the green copy); a removed
 * node is absent from the candidate, so the baseline structure is used.
 */
export function collectReviewSubtree(
  items: readonly ReviewItem[],
  rootId: NodeId,
  baseline: Readonly<MindTreeDocument>,
  candidate: Readonly<MindTreeDocument>
): ReviewItem[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const result: ReviewItem[] = [];
  const visited = new Set<NodeId>();
  const walk = (nodeId: NodeId): void => {
    if (visited.has(nodeId)) return;
    visited.add(nodeId);
    const item = byId.get(nodeId);
    if (item) result.push(item);
    const children = candidate.nodes[nodeId]?.childIds ?? baseline.nodes[nodeId]?.childIds ?? [];
    for (const childId of children) walk(childId);
  };
  walk(rootId);
  return result;
}

/**
 * Apply one decision (optionally to the whole subtree) and return the new
 * candidate plus the decision ledger. The inputs are never mutated.
 */
export function decideReview(
  baseline: Readonly<MindTreeDocument>,
  candidate: Readonly<MindTreeDocument>,
  decisions: ReviewDecisions,
  items: readonly ReviewItem[],
  rootId: NodeId,
  decision: ReviewDecision,
  subtree: boolean
): { candidate: MindTreeDocument; decisions: ReviewDecisions } {
  const targets = subtree
    ? collectReviewSubtree(items, rootId, baseline, candidate)
    : items.filter((item) => item.id === rootId);
  // A stale node id (the diff changed between render and click) must not crash
  // the view; the caller simply sees no state change.
  if (targets.length === 0) {
    return { candidate: candidate as MindTreeDocument, decisions };
  }
  const nextDecisions: Record<NodeId, ReviewDecisionRecord> = { ...decisions };
  let nextCandidate = candidate as MindTreeDocument;
  if (decision === "rejected") {
    nextCandidate = cloneDocument(candidate as MindTreeDocument);
    // Deepest first: rejecting a parent may restore a subtree that already
    // contains the children, and a child rejection then becomes a no-op.
    for (const item of [...targets].sort((left, right) => depthOf(baseline, candidate, right.id) - depthOf(baseline, candidate, left.id))) {
      nextCandidate = rejectOne(nextCandidate, baseline, item);
    }
    invalidateDocumentTreeIndex(nextCandidate);
  }
  for (const item of targets) {
    nextDecisions[item.id] = { signature: item.signature, decision };
  }
  return { candidate: nextCandidate, decisions: nextDecisions };
}

function depthOf(
  baseline: Readonly<MindTreeDocument>,
  candidate: Readonly<MindTreeDocument>,
  nodeId: NodeId
): number {
  return candidate.nodes[nodeId]
    ? getDocumentTreeIndex(candidate as MindTreeDocument).depthById.get(nodeId) ?? 0
    : getDocumentTreeIndex(baseline as MindTreeDocument).depthById.get(nodeId) ?? 0;
}

function rejectOne(
  document: MindTreeDocument,
  baseline: Readonly<MindTreeDocument>,
  item: ReviewItem
): MindTreeDocument {
  switch (item.kind) {
    case "added":
      rejectAddedSubtree(document, baseline, item.id);
      return document;
    case "removed":
      restoreRemovedSubtree(document, baseline, item.id);
      return document;
    case "modified":
      restoreModifiedNode(document, baseline, item.id);
      return document;
  }
}

/**
 * Remove a rejected addition.
 *
 * Deleting the whole rendered subtree is wrong when the staged addition was a
 * parent that a *baseline* node was moved into: those nodes predate the change
 * and must be re-attached to their original parent instead of disappearing
 * with the rejected branch.
 */
function rejectAddedSubtree(
  document: MindTreeDocument,
  baseline: Readonly<MindTreeDocument>,
  nodeId: NodeId
): void {
  if (!document.nodes[nodeId] || nodeId === document.rootId) return;
  const baselineIndex = getDocumentTreeIndex(baseline as MindTreeDocument);
  const baselineIds = new Set(baselineIndex.preorderIds);
  const affected = collectBranchIds(document, nodeId);
  const currentIndex = getDocumentTreeIndex(document);
  for (const id of affected) {
    const parentId = currentIndex.parentById.get(id);
    const parent = parentId ? document.nodes[parentId] : undefined;
    if (parent) parent.childIds = parent.childIds.filter((childId) => childId !== id);
  }
  const removed: NodeId[] = [];
  for (const id of affected) {
    if (baselineIds.has(id) && id !== document.rootId) continue;
    delete document.nodes[id];
    removed.push(id);
  }
  for (const node of Object.values(document.nodes)) {
    node.childIds = node.childIds.filter((childId) => Boolean(document.nodes[childId]));
  }
  // Baseline nodes the rejected branch had absorbed return to their original
  // place, in baseline order so a moved parent is attached before its children.
  for (const id of baselineIndex.preorderIds) {
    if (!affected.includes(id) || !document.nodes[id] || id === document.rootId) continue;
    let parentId = baselineIndex.parentById.get(id) ?? null;
    while (parentId && !document.nodes[parentId]) parentId = baselineIndex.parentById.get(parentId) ?? null;
    const parent = (parentId && document.nodes[parentId]) || document.nodes[document.rootId];
    if (!parent || parent.id === id) continue;
    const position = Math.min(
      siblingPosition(baseline as MindTreeDocument, baselineIndex.parentById.get(id) ?? null, id),
      parent.childIds.length
    );
    parent.childIds.splice(position, 0, id);
  }
  pruneNodeLinksAfterRemoval(document, removed);
  invalidateDocumentTreeIndex(document);
}

/** Remove one staged addition and everything below it. */
export function removeSubtree(document: MindTreeDocument, nodeId: NodeId): NodeId[] {
  if (!document.nodes[nodeId] || nodeId === document.rootId) return [];
  const removed = collectBranchIds(document, nodeId);
  detachFromParent(document, nodeId);
  for (const id of removed) delete document.nodes[id];
  pruneNodeLinksAfterRemoval(document, removed);
  invalidateDocumentTreeIndex(document);
  return removed;
}

function detachFromParent(document: MindTreeDocument, nodeId: NodeId): void {
  const parentId = getDocumentTreeIndex(document).parentById.get(nodeId);
  if (!parentId) return;
  const parent = document.nodes[parentId];
  if (!parent) return;
  parent.childIds = parent.childIds.filter((id) => id !== nodeId);
  invalidateDocumentTreeIndex(document);
}

/**
 * Put a rejected deletion back. Children that were promoted are re-parented
 * instead of copied, so a delete-node-only rejection restores the original
 * shape without duplicating the surviving branch.
 */
function restoreRemovedSubtree(
  document: MindTreeDocument,
  baseline: Readonly<MindTreeDocument>,
  nodeId: NodeId
): void {
  const source = baseline.nodes[nodeId];
  if (!source || document.nodes[nodeId]) return;
  const restored = structuredClone(source);
  document.nodes[nodeId] = restored;
  restored.childIds = [];
  for (const childId of source.childIds) {
    const childSource = baseline.nodes[childId];
    if (!childSource) continue;
    if (!document.nodes[childId]) restoreRemovedSubtree(document, baseline, childId);
    else detachFromParent(document, childId);
    if (document.nodes[childId]) restored.childIds.push(childId);
  }
  const baselineIndex = getDocumentTreeIndex(baseline as MindTreeDocument);
  const baselineParentId = baselineIndex.parentById.get(nodeId) ?? null;
  const parent = (baselineParentId && document.nodes[baselineParentId]) || document.nodes[document.rootId];
  if (!parent || parent.id === nodeId) return;
  if (!parent.childIds.includes(nodeId)) {
    const index = Math.min(
      siblingPosition(baseline as MindTreeDocument, baselineParentId, nodeId),
      parent.childIds.length
    );
    parent.childIds.splice(index, 0, nodeId);
  }
  invalidateDocumentTreeIndex(document);
}

/**
 * Roll one node back to the baseline. Unrelated children added beneath it stay:
 * rejecting a rename must not delete a subtree an accept-worthy change added.
 */
function restoreModifiedNode(
  document: MindTreeDocument,
  baseline: Readonly<MindTreeDocument>,
  nodeId: NodeId
): void {
  const source = baseline.nodes[nodeId];
  const current = document.nodes[nodeId];
  if (!source || !current) return;
  const baselineChildren = source.childIds.filter((id) => id !== nodeId && Boolean(document.nodes[id]));
  const extraChildren = current.childIds.filter((id) => !source.childIds.includes(id) && Boolean(document.nodes[id]));
  const restored = structuredClone(source);
  restored.childIds = [...baselineChildren, ...extraChildren];
  document.nodes[nodeId] = restored;

  if (nodeId === document.rootId) {
    document.title = restored.title || document.title;
    invalidateDocumentTreeIndex(document);
    return;
  }
  const baselineIndex = getDocumentTreeIndex(baseline as MindTreeDocument);
  const baselineParentId = baselineIndex.parentById.get(nodeId);
  const currentParentId = getDocumentTreeIndex(document).parentById.get(nodeId);
  if (baselineParentId && baselineParentId !== currentParentId && document.nodes[baselineParentId]) {
    detachFromParent(document, nodeId);
    const parent = document.nodes[baselineParentId]!;
    const index = Math.min(
      siblingPosition(baseline as MindTreeDocument, baselineParentId, nodeId),
      parent.childIds.length
    );
    parent.childIds.splice(index, 0, nodeId);
  }
  invalidateDocumentTreeIndex(document);
}

/** Build the red/green composite tree plus the review metadata the view needs. */
export function buildReviewPresentation(
  baseline: Readonly<MindTreeDocument>,
  candidate: Readonly<MindTreeDocument>,
  decisions: ReviewDecisions
): ReviewPresentation {
  const items = collectReviewItems(baseline, candidate);
  const itemById = new Map(items.map((item) => [item.id, item]));
  const document = cloneDocument(candidate as MindTreeDocument);
  const realIdByNodeId = new Map<NodeId, NodeId>();
  const visualByNodeId = new Map<NodeId, ReviewNodeVisual>();
  const preferredByRealId = new Map<NodeId, NodeId>();
  for (const nodeId of Object.keys(document.nodes)) {
    const node = document.nodes[nodeId]!;
    // A diff must be visible even when the live tree had collapsed branches.
    if (node.collapsed) delete node.collapsed;
    realIdByNodeId.set(nodeId, nodeId);
  }
  for (const item of items) {
    const pending = isItemPending(item, decisions);
    const state: ReviewNodeState = pending ? "pending" : "accepted";
    if (item.kind !== "removed" && document.nodes[item.id]) {
      visualByNodeId.set(item.id, { kind: item.kind, side: "new", realId: item.id, state });
      preferredByRealId.set(item.id, item.id);
    }
  }

  const baselineIndex = getDocumentTreeIndex(baseline as MindTreeDocument);
  const topLevelGhosts = items.filter((item) => {
    if (item.kind === "removed") {
      const parentId = baselineIndex.parentById.get(item.id);
      return !parentId || !itemById.has(parentId) || itemById.get(parentId)!.kind === "added";
    }
    if (item.kind === "modified") {
      const parentId = baselineIndex.parentById.get(item.id);
      return Boolean(parentId && !itemById.has(parentId));
    }
    return false;
  });
  for (const item of topLevelGhosts) {
    if (item.id === document.rootId) continue; // one root only; the new root stands alone
    const baselineParentId = baselineIndex.parentById.get(item.id) ?? null;
    const parentId = baselineParentId && document.nodes[baselineParentId] ? baselineParentId : document.rootId;
    const parent = document.nodes[parentId];
    if (!parent) continue;
    const ghostId = addGhostSubtree(document, baseline, item.id, realIdByNodeId, visualByNodeId, itemById, decisions);
    const realNodeId = item.kind === "modified" ? item.id : undefined;
    const index = realNodeId && parent.childIds.includes(realNodeId)
      ? parent.childIds.indexOf(realNodeId)
      : Math.min(siblingPosition(baseline as MindTreeDocument, baselineParentId, item.id), parent.childIds.length);
    if (!parent.childIds.includes(ghostId)) parent.childIds.splice(index, 0, ghostId);
    if (!preferredByRealId.has(item.id)) preferredByRealId.set(item.id, ghostId);
  }
  invalidateDocumentTreeIndex(document);

  const pendingItemIds: NodeId[] = [];
  const pendingNodeByRealId = new Map<NodeId, NodeId>();
  const seen = new Set<NodeId>();
  for (const presentationId of getDocumentTreeIndex(document).preorderIds) {
    const visual = visualByNodeId.get(presentationId);
    if (!visual || visual.state !== "pending") continue;
    const realId = visual.realId;
    if (seen.has(realId)) continue;
    seen.add(realId);
    const preferred = preferredByRealId.get(realId) ?? presentationId;
    pendingNodeByRealId.set(realId, document.nodes[preferred] ? preferred : presentationId);
    pendingItemIds.push(realId);
  }

  const known = new Set(items.map((item) => item.id));
  const vanished = Object.entries(decisions).filter(([nodeId]) => !known.has(nodeId)).length;
  const decided = items.filter((item) => !isItemPending(item, decisions)).length;
  return {
    document,
    items,
    pendingItemIds,
    pendingNodeByRealId,
    realIdByNodeId,
    visualByNodeId,
    processedCount: decided + vanished,
    totalCount: items.length + vanished
  };
}

/**
 * Clone a baseline subtree as red "old" nodes under a green/red review root.
 * Unchanged descendants become context nodes: they are visible as part of the
 * old version but carry no decision of their own.
 */
function addGhostSubtree(
  document: MindTreeDocument,
  baseline: Readonly<MindTreeDocument>,
  realId: NodeId,
  realIdByNodeId: Map<NodeId, NodeId>,
  visualByNodeId: Map<NodeId, ReviewNodeVisual>,
  itemById: ReadonlyMap<NodeId, ReviewItem>,
  decisions: ReviewDecisions
): NodeId {
  const source = baseline.nodes[realId];
  const ghostId = ghostReviewNodeId(realId, document);
  if (!source) return ghostId;
  const ghost = structuredClone(source);
  ghost.id = ghostId;
  ghost.childIds = [];
  delete ghost.collapsed;
  document.nodes[ghostId] = ghost;
  realIdByNodeId.set(ghostId, realId);
  const item = itemById.get(realId);
  if (item) {
    const pending = isItemPending(item, decisions);
    visualByNodeId.set(ghostId, {
      kind: item.kind,
      side: "old",
      realId,
      state: pending ? "pending" : "accepted"
    });
  } else {
    visualByNodeId.set(ghostId, { kind: "context", side: "context", realId, state: "context" });
  }
  for (const childId of source.childIds) {
    if (!baseline.nodes[childId]) continue;
    ghost.childIds.push(addGhostSubtree(document, baseline, childId, realIdByNodeId, visualByNodeId, itemById, decisions));
  }
  return ghostId;
}

/** True when the staged candidate is byte-for-byte equivalent to the baseline. */
export function reviewCandidateChanged(
  baseline: Readonly<MindTreeDocument>,
  candidate: Readonly<MindTreeDocument>
): boolean {
  return collectReviewItems(baseline, candidate).length > 0;
}
