import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Static wiring tests: the review path spans a service, the renderer, the shell
// and the view, and several of its rules (never save while reviewing, never run
// ordinary node menus) are about *absence* in code paths that a DOM test cannot
// observe cheaply. Read from the workspace root like the other wiring suites.
const source = (path: string): string => readFileSync(resolve(process.cwd(), path), "utf8");
const view = source("src/ui/mind-tree-view.ts");
const renderer = source("src/ui/renderers/node-renderer.ts");
const shell = source("src/ui/components/mind-tree-view-shell.ts");
const bar = source("src/ui/components/review-bar.ts");
const menu = source("src/ui/menus/review-menu.ts");
const styles = source("styles.css");

test("the view loads staged changes and never persists them before a decision", () => {
  assert.match(view, /import type \{ PendingReviewSnapshot \} from "\.\.\/services\/pending-review-store";/);
  assert.match(view, /buildReviewPresentation/);
  assert.match(view, /this\.plugin\.pendingReviews\.inspect\(/);
  assert.match(view, /this\.plugin\.pendingReviews\.subscribe\(/);
  // Rendering reads the composite document, not the live tree.
  assert.match(view, /private presentedDocument\(\): MindTreeDocument \| undefined \{\s*return this\.reviewState\?\.presentation\.document \?\? this\.document;/);
  assert.match(view, /const document = this\.presentedDocument\(\);/);
  // Ordinary commands and saves are blocked while a review is open.
  assert.match(view, /private mutationLocked\(\): boolean \{[\s\S]*?\|\| this\.reviewState !== undefined;/);
  assert.match(view, /override async save\(_clear = false\): Promise<void> \{\s*[\s\S]*?if \(this\.reviewState\) return;/);
  // Node pointer/edit/menu paths are gated by the review mode.
  assert.match(view, /private onNodePointerDown\(event: PointerEvent, nodeId: NodeId\): void \{\s*if \(this\.reviewState\) return;/);
  assert.match(view, /private showNodeMenu\(event: Pick<MouseEvent, "clientX" \| "clientY">, nodeId: NodeId\): void \{\s*if \(this\.reviewState\) \{/);
});

test("review decisions flow through the store and apply as one undoable save", () => {
  assert.match(view, /this\.plugin\.pendingReviews\.decide\(/);
  assert.match(view, /this\.plugin\.pendingReviews\.decideAll\(/);
  assert.match(view, /this\.documentSession\.replaceDocument\(previous, state\.snapshot\.candidate\)/);
  assert.match(view, /this\.markDocumentDirty\(true, "document", false\)/);
  assert.match(view, /await this\.saveImmediately\(\)/);
  assert.match(view, /if \(this\.hasUnsavedState\(\)\) \{[\s\S]*?this\.setStatus\(t\("status\.saveConflict"\), "warning"\)/);
  // The staged record is only dropped after the save proved complete.
  assert.match(view, /await this\.plugin\.pendingReviews\.clear\(file\.path, state\.snapshot\);\s*this\.updateMinimap\(\);/);
});

test("the review cursor walks pending changes in presentation order", () => {
  assert.match(view, /private focusReviewItem\(direction: -1 \| 1\): void \{/);
  assert.match(view, /const pending = state\.presentation\.pendingItemIds;/);
  assert.match(view, /state\.presentation\.pendingNodeByRealId\.get\(realId\)/);
  assert.match(view, /this\.centerCanvasOnWorldPoint\(positioned\.x \+ positioned\.width \/ 2, positioned\.y \+ positioned\.height \/ 2\)/);
  assert.match(view, /previous: \(\) => this\.focusReviewItem\(-1\)/);
  assert.match(view, /next: \(\) => this\.focusReviewItem\(1\)/);
});

test("the renderer draws green/red review nodes and their hover decisions", () => {
  assert.match(renderer, /readonly review\?: \{/);
  assert.match(renderer, /element\.addClass\(`is-review-\$\{reviewVisual\.kind\}`\)/);
  assert.match(renderer, /element\.toggleClass\("is-review-ghost", reviewVisual\.side === "old"\)/);
  assert.match(renderer, /is-review-focus/);
  assert.match(renderer, /cls: "mtn-review-action is-accept"/);
  assert.match(renderer, /cls: "mtn-review-action is-reject"/);
  assert.match(renderer, /t\("review\.accept"\)/);
  assert.match(renderer, /t\("review\.reject"\)/);
  // Pending nodes must not keep the ordinary pointer/dblclick/menu handlers.
  assert.match(renderer, /if \(reviewVisual\) \{[\s\S]*?actions\.showReviewMenu!?\(event, reviewVisual\.realId\)[\s\S]*?return;\s*\}/);
});

test("the shell mounts the review bar and disposes it with the other chrome", () => {
  assert.match(shell, /import \{ ReviewBar \} from "\.\/review-bar";/);
  assert.match(shell, /readonly review: ReviewBar;/);
  assert.match(shell, /this\.review = new ReviewBar\(this\.element, actions\.review\);/);
  assert.match(shell, /this\.cleanup\.add\(\(\) => this\.review\.destroy\(\)\);/);
  assert.match(bar, /t\("review\.acceptAll"\)/);
  assert.match(bar, /t\("review\.rejectAll"\)/);
  assert.match(bar, /t\("review\.progress", \{ processed: state\.processed, total: state\.total \}\)/);
  assert.match(bar, /"chevron-left"/);
  assert.match(bar, /"chevron-right"/);
});

test("the right-click menu only offers subtree decisions", () => {
  assert.match(menu, /t\("review\.acceptSubtree"\)/);
  assert.match(menu, /t\("review\.rejectSubtree"\)/);
  assert.doesNotMatch(menu, /deleteBranch|addChild|copyBranch|openResource/);
});

test("the stylesheet carries the fluorescent diff and the two fixed surfaces", () => {
  assert.match(styles, /\.mtn-node\.is-review-side-new\.is-review-added,[\s\S]*?box-shadow: 0 0 0 2px var\(--color-green\)/);
  assert.match(styles, /\.mtn-node\.is-review-side-old\.is-review-removed,[\s\S]*?box-shadow: 0 0 0 2px var\(--color-red\)/);
  assert.match(styles, /\.mtn-node:is\(:hover, \.is-review-focus\) > \.mtn-review-actions \{[\s\S]*?display: flex;/);
  assert.match(styles, /\.mtn-review-bar \{[\s\S]*?left: 50%;[\s\S]*?transform: translateX\(-50%\);/);
  assert.match(styles, /\.mtn-review-progress \{[\s\S]*?right: 12px;/);
  // The review controls must not be hidden by the read-only toolbar rule.
  assert.doesNotMatch(styles, /\.mtn-view\.is-readonly \.mtn-review-/);
});
