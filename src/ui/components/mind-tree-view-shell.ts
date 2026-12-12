import type { BottomStatusBarActions, BottomStatusBarLabels } from "./bottom-status-bar";
import { BottomStatusBar } from "./bottom-status-bar";
import type { CanvasShellActions, CanvasShellLabels } from "./canvas-shell";
import { CanvasShell } from "./canvas-shell";
import type { StatusMessageState } from "./models";
import type { ReviewBarActions } from "./review-bar";
import { ReviewBar } from "./review-bar";
import type { TopToolbarActions, TopToolbarLabels } from "./top-toolbar";
import { TopToolbar } from "./top-toolbar";
import { DisposableUiObject, DisposerBag } from "./ui-object";
import type { ViewMenuBarActions, ViewMenuBarLabels } from "./view-menu-bar";
import { ViewMenuBar } from "./view-menu-bar";
import { AdaptiveTooltipController } from "../adaptive-tooltip";

/** Non-modal warning/error text layered above the canvas. */
export class StatusIndicator extends DisposableUiObject {
  readonly element: HTMLElement;

  constructor(parent: HTMLElement) {
    super();
    this.element = parent.createDiv("mtn-status");
  }

  update(state: StatusMessageState): void {
    this.element.setText(state.message);
    this.element.className = state.kind === "normal" ? "mtn-status" : `mtn-status is-${state.kind}`;
  }
}

export interface MindTreeViewShellLabels {
  readonly menu: ViewMenuBarLabels;
  readonly toolbar: TopToolbarLabels;
  readonly bottom: BottomStatusBarLabels;
  readonly canvas: CanvasShellLabels;
}

export interface MindTreeViewShellActions {
  readonly menu: ViewMenuBarActions;
  readonly toolbar: TopToolbarActions;
  readonly bottom: BottomStatusBarActions;
  readonly canvas: CanvasShellActions;
  readonly review: ReviewBarActions;
}

/**
 * Composes the fixed view chrome. It deliberately knows nothing about the
 * document, plugin, vault or MindTreeView class.
 */
export class MindTreeViewShell {
  readonly element: HTMLElement;
  readonly menu: ViewMenuBar;
  readonly toolbar: TopToolbar;
  readonly status: StatusIndicator;
  readonly bottom: BottomStatusBar;
  readonly review: ReviewBar;
  readonly canvas: CanvasShell;
  private readonly cleanup = new DisposerBag();

  constructor(parent: HTMLElement, labels: MindTreeViewShellLabels, actions: MindTreeViewShellActions) {
    parent.empty();
    this.element = parent.createDiv("mtn-view");
    this.element.addClass("is-initializing-viewport");
    this.menu = new ViewMenuBar(this.element, labels.menu, actions.menu);
    this.toolbar = new TopToolbar(this.element, labels.toolbar, actions.toolbar);
    this.status = new StatusIndicator(this.element);
    this.bottom = new BottomStatusBar(this.element, labels.bottom, actions.bottom);
    this.review = new ReviewBar(this.element, actions.review);
    this.canvas = new CanvasShell(this.element, labels.canvas, actions.canvas);
    // DisposerBag releases in reverse order: children first, root last.
    this.cleanup.add(() => this.element.remove());
    this.cleanup.add(() => this.menu.destroy());
    this.cleanup.add(() => this.toolbar.destroy());
    this.cleanup.add(() => this.status.destroy());
    this.cleanup.add(() => this.bottom.destroy());
    this.cleanup.add(() => this.review.destroy());
    this.cleanup.add(() => this.canvas.destroy());
    const tooltips = new AdaptiveTooltipController(this.element);
    this.cleanup.add(() => tooltips.destroy());
  }

  destroy(): void {
    this.cleanup.dispose();
  }
}
