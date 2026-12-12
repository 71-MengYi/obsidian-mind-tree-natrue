import { nodeTitleMode, type TitleCommitResult } from "../../format/node-title";
import { computeNodeNumbering, numberedNodeTitle } from "../../domain/node-numbering";
import { renderRichTitleSvg } from "../../render/text-measurer";
import { setIcon } from "obsidian";
import type { BacklinkEntries, BacklinkTarget } from "../../domain/backlink";
import { createBacklinkRenderModel } from "./backlink-render-model";
import {
  getVisibleNodeMarkers,
  isCustomMarkerCategory
} from "../../domain/markers";
import { t } from "../../i18n";
import type { MindTreeDocument, MindTreeNode, NodeId, PositionedNode } from "../../types";
import type { FoldDirection } from "../fold-direction";
import {
  getNodeMarkerGeometry,
  resolveResourceOpenIcon,
  type ResourceBadgePresentation
} from "../../render/resource-badges";
import { CHAIN_BROKEN_ICON } from "../icons";
import {
  getNodeSizeClass,
  getNodeTitleEditorSize,
  NODE_HORIZONTAL_INSETS
} from "../../render/layout";
import { readableTextColor } from "../../render/color";
import { branchColorCss } from "../../render/presentation";
import type { NodeTextMeasurer } from "../../render/text-measurer";
import type { ImageNodePresentation, ImageNodeVisual } from "../../render/image-nodes";
import type { ReviewNodeVisual } from "../../domain/review";
import { createNodeVisualState, type NodeVisualState } from "./node-render-model";

export interface NodeRenderState {
  readonly readOnly?: boolean;
  /**
   * Read-only previews normally disable the open control, because a preview has
   * no vault ports. A note embed is still a live view of a real tree, so it can
   * opt in to opening the linked note while following node links, editing and
   * dragging stay disabled.
   */
  readonly resourceOpenEnabled?: boolean;
  readonly document: Readonly<MindTreeDocument>;
  readonly positions: ReadonlyArray<PositionedNode>;
  readonly width: number;
  readonly height: number;
  readonly selectedIds: ReadonlySet<NodeId>;
  readonly editingNodeId?: NodeId;
  readonly editingDraftValue?: string;
  /** A resumed draft in a background leaf must not steal keyboard focus. */
  readonly focusEditor?: boolean;
  readonly editingSelectionMode: "all" | "end";
  readonly branchColorSlots: ReadonlyMap<NodeId, number>;
  readonly foldDirections: ReadonlyMap<NodeId, FoldDirection>;
  readonly nodeWrapWidth: number;
  readonly textMeasurer: NodeTextMeasurer;
  readonly resourceBadgePresentation: ResourceBadgePresentation;
  readonly imageNodePresentation: ImageNodePresentation;
  /**
   * Notes that point at nodes of this tree, keyed by node id. Absent when the
   * tree has no persisted identity and in previews, which cannot navigate.
   */
  readonly backlinks?: BacklinkEntries;
  /**
   * Nodes whose linked resource can no longer be opened. Their trailing open
   * control keeps its slot but shows the red broken-link mark and reports the
   * failure instead of the resource icon.
   */
  readonly invalidResourceNodeIds?: ReadonlySet<NodeId>;
  /**
   * Staged MCP review overlay. Only the view that owns a pending review passes
   * it; read-only previews and ordinary trees never render red/green ghosts.
   */
  readonly review?: {
    readonly visualByNodeId: ReadonlyMap<NodeId, ReviewNodeVisual>;
    readonly focusNodeId?: NodeId;
  };
}

export interface NodeRenderActions {
  readonly finishEdit: (nodeId: NodeId, title: string) => TitleCommitResult;
  readonly updateEditDraft: (nodeId: NodeId, title: string) => void;
  readonly cancelEdit: () => void;
  readonly saveImmediately: () => void;
  readonly focusCanvas: () => void;
  readonly toggleCollapsed: (nodeId: NodeId) => void;
  readonly nodePointerDown: (event: PointerEvent, nodeId: NodeId) => void;
  readonly beginEdit: (nodeId: NodeId) => void;
  readonly showContextMenu: (event: MouseEvent, nodeId: NodeId) => void;
  readonly openResource: (nodeId: NodeId) => void;
  /** Reveal the node this node links to; the view owns selection and viewport. */
  readonly goToLinkedNode: (nodeId: NodeId) => void;
  /** Open the note that references this node at the reference's own line. */
  readonly openBacklink?: (target: BacklinkTarget) => void;
  readonly beginImageResize: (event: PointerEvent, nodeId: NodeId, image: ImageNodeVisual) => void;
  readonly editorReady?: (editor: HTMLTextAreaElement) => void;
  /** Decide exactly this staged change (the hover check/cross buttons). */
  readonly acceptReview?: (realId: NodeId) => void;
  readonly rejectReview?: (realId: NodeId) => void;
  /** Right-click a staged node: accept or reject its whole subtree. */
  readonly showReviewMenu?: (event: MouseEvent, realId: NodeId) => void;
}

/** Creates title, editor, badges, resource controls and fold controls for nodes. */
export class NodeRenderer {
  private focusEditor?: () => void;
  /** Derived from the document on every render; never persisted on the title. */
  private numberingLabels: ReadonlyMap<NodeId, string> = new Map();

  constructor(readonly element: HTMLElement) {}

  render(state: NodeRenderState, actions: NodeRenderActions): void {
    this.focusEditor = undefined;
    this.numberingLabels = computeNodeNumbering(state.document);
    this.element.empty();
    this.element.style.width = `${state.width}px`;
    this.element.style.height = `${state.height}px`;
    for (const position of state.positions) this.renderNode(position, state, actions);
    this.focusRenderedEditor();
  }

  private focusRenderedEditor(): void {
    const focus = this.focusEditor;
    this.focusEditor = undefined;
    // Stay inside the user activation so iOS can open the software keyboard.
    focus?.();
  }

  destroy(): void {
    this.focusEditor = undefined;
    this.element.empty();
  }

  private renderNode(position: PositionedNode, state: NodeRenderState, actions: NodeRenderActions): void {
    const node = state.document.nodes[position.id];
    if (!node) return;
    const reviewVisual = state.review?.visualByNodeId.get(node.id);
    const element = this.element.createDiv(`mtn-node ${getNodeSizeClass(position.depth)}`);
    element.dataset.nodeId = node.id;
    element.style.left = `${position.x}px`;
    element.style.top = `${position.y}px`;
    element.style.width = `${position.width}px`;
    element.style.height = `${position.height}px`;
    element.style.setProperty("--mtn-branch-color", branchColorCss(state.branchColorSlots.get(node.id)));
    const image = state.imageNodePresentation.resolve(node);
    const visual = createNodeVisualState(
      node,
      state.selectedIds.has(node.id),
      state.editingNodeId === node.id,
      state.resourceBadgePresentation,
      (nodeId) => Boolean(state.document.nodes[nodeId]),
      state.invalidResourceNodeIds?.has(node.id) === true
    );
    element.toggleClass("is-selected", visual.selected);
    element.toggleClass("is-editing", visual.editing);
    element.toggleClass("is-leaf", visual.leaf);
    element.toggleClass("has-resource", visual.hasResource);
    element.toggleClass("has-node-link", visual.hasNodeLink);
    element.toggleClass("is-title-sync-off", visual.titleSyncDisabled);
    element.toggleClass("has-markers", visual.markerDisplayWidth > 0);
    element.toggleClass("has-image", Boolean(image));
    if (reviewVisual) {
      element.addClass("is-review");
      element.addClass(`is-review-${reviewVisual.kind}`);
      element.addClass(`is-review-side-${reviewVisual.side}`);
      element.toggleClass("is-review-ghost", reviewVisual.side === "old");
      element.toggleClass("is-review-pending", reviewVisual.state === "pending");
      element.toggleClass("is-review-accepted", reviewVisual.state === "accepted");
      element.toggleClass("is-review-context", reviewVisual.state === "context");
      element.toggleClass("is-review-focus", reviewVisual.realId === state.review?.focusNodeId);
    }
    // The first grid track is the title-only box. It stays fixed while marker
    // and file-control tracks extend the complete node toward screen-right.
    element.style.setProperty(
      "--mtn-node-title-width",
      `${Math.max(1, position.contentWidth - NODE_HORIZONTAL_INSETS)}px`
    );
    element.style.setProperty("--mtn-node-marker-width", `${visual.markerDisplayWidth}px`);
    if (image) {
      element.style.setProperty("--mtn-node-image-width", `${image.width}px`);
      element.style.setProperty("--mtn-node-image-height", `${image.height}px`);
    }
    element.toggleClass("has-highlight", Boolean(visual.highlight));
    if (visual.highlight) {
      element.style.setProperty("--mtn-node-bg", visual.highlight);
      element.style.setProperty("--mtn-node-text", readableTextColor(visual.highlight));
    } else if (node.style?.background && element.ownerDocument.defaultView?.CSS.supports("color", node.style.background)) {
      element.style.setProperty("--mtn-node-bg", node.style.background);
    }

    if (image) this.renderImage(element, node, image, actions, state.readOnly);
    if (state.editingNodeId === node.id) this.renderEditor(element, node, position, state, actions, image);
    else this.renderTitle(element, node, position, state);
    this.renderMarkers(element, node, state.resourceBadgePresentation);
    this.renderResourceControls(element, node, visual, actions);
    this.renderFoldControl(element, node, state.foldDirections.get(node.id) ?? "right", actions);
    // Previews only draw the tree; they have no vault port to open a note with.
    // Staged review nodes are a separate mode: their old copies must not offer
    // ordinary actions, and their controls are handled below.
    if (!state.readOnly && !reviewVisual) this.renderBacklinks(element, node.id, state.backlinks, actions);

    if (state.readOnly) {
      // Keep the original geometry/appearance, but previews cannot follow a node
      // link or begin an edit/drag. Only temporary fold controls are live.
      // Following a link would move the view, so that control is always dead in
      // a preview; opening a resource only needs a host port and is therefore
      // opt-in per preview.
      for (const control of element.querySelectorAll<HTMLButtonElement>(".mtn-link-mark")) {
        control.disabled = true;
        control.tabIndex = -1;
      }
      if (state.resourceOpenEnabled !== true) {
        for (const control of element.querySelectorAll<HTMLButtonElement>(".mtn-resource-open")) {
          control.disabled = true;
          control.tabIndex = -1;
        }
      }
      return;
    }

    if (reviewVisual) {
      // Folding, links and resource opening are ordinary actions; a staged node
      // is not live tree content yet, so every one of them is inert here.
      for (const control of element.querySelectorAll<HTMLButtonElement>(
        ".mtn-fold-button, .mtn-link-mark, .mtn-resource-open"
      )) {
        control.disabled = true;
        control.tabIndex = -1;
      }
      if (reviewVisual.state === "pending" && actions.acceptReview && actions.rejectReview) {
        this.renderReviewActions(element, reviewVisual.realId, actions);
      }
      if (actions.showReviewMenu && reviewVisual.state !== "context") {
        element.addEventListener("contextmenu", (event) => {
          event.preventDefault();
          event.stopPropagation();
          actions.showReviewMenu!(event, reviewVisual.realId);
        });
      }
      return;
    }

    element.addEventListener("pointerdown", (event) => actions.nodePointerDown(event, node.id));
    element.addEventListener("dblclick", (event) => {
      event.preventDefault(); event.stopPropagation(); actions.beginEdit(node.id);
    });
    element.addEventListener("contextmenu", (event) => {
      event.preventDefault(); event.stopPropagation(); actions.showContextMenu(event, node.id);
    });
  }

  /** The hover-only check/cross pair shown to the right of a pending change. */
  private renderReviewActions(
    element: HTMLElement,
    realId: NodeId,
    actions: NodeRenderActions
  ): void {
    const holder = element.createDiv("mtn-review-actions");
    const accept = holder.createEl("button", {
      cls: "mtn-review-action is-accept",
      attr: { type: "button", "aria-label": t("review.accept") }
    });
    setIcon(accept, "check");
    const reject = holder.createEl("button", {
      cls: "mtn-review-action is-reject",
      attr: { type: "button", "aria-label": t("review.reject") }
    });
    setIcon(reject, "x");
    for (const [button, run] of [
      [accept, () => actions.acceptReview?.(realId)],
      [reject, () => actions.rejectReview?.(realId)]
    ] as const) {
      button.addEventListener("pointerdown", (event) => event.stopPropagation());
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        run();
      });
    }
  }

  /**
   * Render the exact line partition produced by the shared text measurer.
   * Allowing CSS to wrap the complete title again created a second, subtly
   * different layout calculation: a subpixel typography difference could make
   * the DOM display two lines inside a box that the tree measured as one.
   */
  private renderTitle(
    element: HTMLElement,
    node: MindTreeNode,
    position: PositionedNode,
    state: NodeRenderState
  ): void {
    const title = numberedNodeTitle(node, this.numberingLabels) || t("node.untitled");
    const measurement = state.textMeasurer.measure(title, position.depth, state.nodeWrapWidth, nodeTitleMode(node, position.depth));
    const titleElement = element.createDiv("mtn-node-title");
    if (measurement.richLines) {
      const owner = element.ownerDocument;
      const Parser = owner.defaultView?.DOMParser ?? DOMParser;
      const svg = new Parser().parseFromString(renderRichTitleSvg(measurement), "image/svg+xml").documentElement;
      titleElement.classList.add("mtn-rich-title");
      titleElement.setAttribute("aria-label", measurement.normalizedTitle);
      titleElement.appendChild(owner.importNode(svg, true));
      return;
    }
    for (const line of measurement.lines) {
      titleElement.createSpan({ cls: "mtn-node-title-line", text: line });
    }
  }

  private renderEditor(
    element: HTMLElement,
    node: MindTreeNode,
    position: PositionedNode,
    state: NodeRenderState,
    actions: NodeRenderActions,
    image?: ImageNodeVisual
  ): void {
    const input = element.createEl("textarea", {
      cls: "mtn-title-input", attr: { rows: "1", spellcheck: "false" }
    });
    input.value = state.editingDraftValue ?? node.title;
    input.addEventListener("pointerdown", (event) => event.stopPropagation());
    // Keep the committed node rectangle and every connection frozen while the
    // neutral editor alone grows toward screen-right and down.
    const initialSize = getNodeTitleEditorSize(position.depth, node.title, state.nodeWrapWidth, state.textMeasurer);
    // Like an ordinary editor, the textarea includes the node's outer padding.
    // Start it at the image/gap boundary so its inner text aligns with the
    // second grid row instead of double-counting the node's top inset.
    const captionTop = image ? image.height + 2 : 0;
    const captionHeight = image ? Math.max(0, position.height - captionTop) : position.height;
    const editorTop = captionTop + Math.max(0, (captionHeight - initialSize.height) / 2);
    const resizeEditor = (): void => {
      const size = getNodeTitleEditorSize(position.depth, input.value, state.nodeWrapWidth, state.textMeasurer);
      input.style.width = `${size.width}px`;
      input.style.height = `${size.height}px`;
      input.style.top = `${editorTop}px`;
    };
    resizeEditor();
    input.addEventListener("input", () => {
      resizeEditor();
      actions.updateEditDraft(node.id, input.value);
    });
    input.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault(); event.stopPropagation();
        if (actions.finishEdit(node.id, input.value) === "rejected") return;
        actions.focusCanvas();
        actions.saveImmediately();
        return;
      }
      if (event.key === "Escape") { event.preventDefault(); actions.cancelEdit(); }
    });
    input.addEventListener("blur", () => actions.finishEdit(node.id, input.value));
    this.focusEditor = () => {
      if (state.focusEditor === false) return;
      actions.editorReady?.(input);
      input.focus({ preventScroll: true });
      if (state.editingSelectionMode === "end") {
        const end = input.value.length;
        input.setSelectionRange(end, end);
      } else input.select();
    };
  }

  /** Render a vault-backed image without exposing its runtime URL to node data. */
  private renderImage(
    element: HTMLElement,
    node: MindTreeNode,
    image: ImageNodeVisual,
    actions: NodeRenderActions,
    readOnly = false
  ): void {
    const frame = element.createDiv("mtn-node-image-frame");
    const preview = frame.createEl("img", {
      cls: "mtn-node-image",
      attr: { src: image.source, alt: "", draggable: "false" }
    });
    preview.loading = "lazy";
    preview.decoding = "async";
    preview.addEventListener("dragstart", (event) => event.preventDefault());
    if (readOnly) return;

    const handle = frame.createEl("button", {
      cls: "mtn-image-resize-handle",
      attr: { type: "button", "aria-label": t("node.resizeImage") }
    });
    setIcon(handle, "move-diagonal-2");
    handle.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      event.stopPropagation();
      actions.beginImageResize(event, node.id, image);
    });
    handle.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
  }

  private renderFoldControl(
    element: HTMLElement,
    node: MindTreeNode,
    direction: FoldDirection,
    actions: NodeRenderActions
  ): void {
    if (node.childIds.length === 0) return;
    const fold = element.createEl("button", {
      cls: `mtn-fold-button is-fold-${direction} ${node.collapsed ? "is-expand" : "is-collapse"}`,
      attr: { type: "button", "aria-label": node.collapsed ? t("node.expandBranch") : t("node.collapseBranch") }
    });
    if (node.collapsed) fold.createSpan({ cls: "mtn-child-count", text: String(node.childIds.length) });
    else setIcon(fold, "minus");
    fold.addEventListener("pointerdown", (event) => event.stopPropagation());
    fold.addEventListener("click", (event) => {
      event.stopPropagation(); actions.toggleCollapsed(node.id);
    });
  }

  /**
   * A node that notes point at shows one circle per reference under its box.
   * The circles are the collapsed state; hovering or focusing the node expands
   * the note list. The wrapper is absolutely positioned and owns no layout
   * space, so a backlink never changes node geometry or the tree layout, and
   * circles stay visual-only while the pills are the real controls.
   */
  private renderBacklinks(
    element: HTMLElement,
    nodeId: NodeId,
    backlinks: BacklinkEntries | undefined,
    actions: NodeRenderActions
  ): void {
    const model = createBacklinkRenderModel(backlinks?.get(nodeId));
    if (!model) return;
    const wrapper = element.createDiv({
      cls: "mtn-node-backlinks",
      attr: {
        tabindex: "0",
        role: "group",
        "aria-label": t("node.backlinks", { count: model.total })
      }
    });
    const dots = wrapper.createDiv({ cls: "mtn-backlink-dots", attr: { "aria-hidden": "true" } });
    for (let index = 0; index < model.dots; index += 1) dots.createSpan({ cls: "mtn-backlink-dot" });
    if (model.overflow > 0) {
      dots.createSpan({ cls: "mtn-backlink-overflow", text: `+${model.overflow}` });
    }
    // Touch devices have no hover: a tap on the circles moves focus to the
    // wrapper, which expands the list through `:focus-within`.
    dots.addEventListener("click", (event) => {
      event.stopPropagation();
      wrapper.focus({ preventScroll: true });
    });
    const list = wrapper.createDiv("mtn-backlink-list");
    const pills = list.createDiv("mtn-backlink-pills");
    for (const target of model.pills) {
      const pill = pills.createEl("button", {
        cls: "mtn-backlink-pill",
        text: target.path,
        attr: { type: "button", title: target.path, "aria-label": target.path }
      });
      // The wrapper lives inside the node, so a pointer-down here must not
      // start a drag or a selection; only the note navigation may happen.
      pill.addEventListener("pointerdown", (event) => event.stopPropagation());
      pill.addEventListener("dblclick", (event) => event.stopPropagation());
      pill.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        actions.openBacklink?.(target);
      });
    }
  }

  private renderResourceControls(
    element: HTMLElement,
    node: MindTreeNode,
    visual: NodeVisualState,
    actions: NodeRenderActions
  ): void {
    if (!visual.hasResourceControls) return;
    const controls = element.createDiv("mtn-node-controls");
    if (visual.titleSyncDisabled) {
      const syncStatus = controls.createSpan({
        cls: "mtn-title-sync-off", attr: { role: "img", "aria-label": t("node.syncDisabled") }
      });
      setIcon(syncStatus, "unlink");
    }
    if (visual.nodeLinkTargetId) {
      // A node link is navigation, not a resource: same static gray treatment
      // and size as the open control.
      const linkButton = controls.createEl("button", {
        cls: `mtn-link-mark${visual.nodeLinkMissing ? " is-missing" : ""}`,
        attr: {
          type: "button",
          "aria-label": visual.nodeLinkMissing ? t("node.nodeLinkMissing") : t("node.goToLinkedNode")
        }
      });
      setIcon(linkButton, "link");
      linkButton.addEventListener("pointerdown", (event) => event.stopPropagation());
      linkButton.addEventListener("dblclick", (event) => event.stopPropagation());
      linkButton.addEventListener("click", (event) => {
        event.preventDefault(); event.stopPropagation(); actions.goToLinkedNode(node.id);
      });
    }
    // The open control exists only when a resource actually renders one. A node
    // link takes that slot instead of reserving a second one, so the rendered
    // box always matches the reserved control width.
    if (!visual.hasResource) return;
    // A resource that can no longer be opened keeps the same slot and button
    // semantics, but the icon switches to the red broken-link mark so the node
    // itself reports the failure before the user clicks.
    const openButton = controls.createEl("button", {
      cls: `mtn-resource-open${visual.resourceInvalid ? " is-missing" : ""}`,
      attr: {
        type: "button",
        "aria-label": visual.resourceInvalid ? t("node.resourceInvalid") : t("node.openLinkedResource")
      }
    });
    setIcon(openButton, visual.resourceInvalid ? CHAIN_BROKEN_ICON : resolveResourceOpenIcon(node));
    openButton.addEventListener("pointerdown", (event) => event.stopPropagation());
    openButton.addEventListener("dblclick", (event) => event.stopPropagation());
    openButton.addEventListener("click", (event) => {
      event.preventDefault(); event.stopPropagation(); actions.openResource(node.id);
    });
  }

  /**
   * Custom emoji and text tags are global definitions, so they are resolved
   * through the presentation profile that also measured this node. Built-in
   * icon markers keep their SVG identity and fixed square box.
   */
  private renderMarkers(
    element: HTMLElement,
    node: MindTreeNode,
    presentation: ResourceBadgePresentation
  ): void {
    const markers = getVisibleNodeMarkers(node);
    const customMarkers = presentation.resolveCustomMarkerDisplays(node);
    const resourceBadges = presentation.resolve(node)
      .filter((badge) => badge.kind === "mind-tree" || badge.kind === "excalidraw" || badge.kind === "extension");
    if (markers.length === 0 && customMarkers.length === 0 && resourceBadges.length === 0) return;
    const markerWidth = getNodeMarkerGeometry(node, presentation).width;
    const container = element.createDiv("mtn-node-markers");
    container.style.width = `${markerWidth}px`;
    for (const marker of markers) {
      if (isCustomMarkerCategory(marker.type)) continue;
      const markerElement = container.createSpan({
        cls: `mtn-node-marker is-${marker.type} is-${marker.value}`,
        attr: { role: "img", "aria-label": markerLabel(marker.type, marker.value) }
      });
      setIcon(markerElement, marker.type === "priority" ? "flag" : marker.value === "todo"
        ? "circle" : marker.value === "inprogress" ? "loader-circle"
          : marker.value === "done" ? "circle-check" : "circle-x");
    }
    for (const custom of customMarkers) {
      if (custom.kind === "emoji") {
        container.createSpan({
          cls: "mtn-node-marker is-emoji",
          text: custom.value,
          attr: { role: "img", "aria-label": t("marker.custom.emojiValue", { value: custom.value }) }
        });
        continue;
      }
      // Text tags reuse the measured file-badge treatment: a rounded label that
      // grows with its content instead of a fixed square icon box.
      container.createSpan({
        cls: "mtn-node-marker is-resource-badge is-tag",
        text: custom.value,
        attr: { role: "img", "aria-label": t("marker.custom.tagValue", { value: custom.value }) }
      });
    }
    for (const badge of resourceBadges) container.createSpan({
      cls: `mtn-node-marker is-resource-badge is-${badge.kind}`,
      text: badge.label,
      attr: { role: "img", "aria-label": badge.label }
    });
  }
}

function markerLabel(type: "progress" | "priority", value: string): string {
  if (type === "progress") {
    if (value === "todo") return t("marker.progress.todo");
    if (value === "inprogress") return t("marker.progress.inprogress");
    if (value === "done") return t("marker.progress.done");
    return t("marker.progress.cancelled");
  }
  if (value === "red") return t("marker.priority.red");
  if (value === "yellow") return t("marker.priority.yellow");
  return t("marker.priority.blue");
}

