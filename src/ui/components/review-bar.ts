import { setIcon } from "obsidian";
import { t } from "../../i18n";
import { DisposableUiObject } from "./ui-object";

/**
 * Bottom-centre accept/reject controls plus the bottom-right review cursor.
 *
 * The view owns the document and the decisions; this component only renders the
 * two fixed actions and the processed/total counter. It is hidden unless a
 * staged review is open, so ordinary trees keep the previous bottom chrome.
 */
export interface ReviewBarState {
  readonly visible: boolean;
  readonly processed: number;
  readonly total: number;
  readonly pending: number;
  readonly canPrevious: boolean;
  readonly canNext: boolean;
}

export interface ReviewBarActions {
  readonly acceptAll: () => void;
  readonly rejectAll: () => void;
  readonly previous: () => void;
  readonly next: () => void;
}

export class ReviewBar extends DisposableUiObject {
  readonly element: HTMLElement;
  readonly progress: HTMLElement;
  private readonly acceptAllButton: HTMLButtonElement;
  private readonly rejectAllButton: HTMLButtonElement;
  private readonly previousButton: HTMLButtonElement;
  private readonly nextButton: HTMLButtonElement;
  private readonly counter: HTMLElement;

  constructor(parent: HTMLElement, actions: ReviewBarActions) {
    super();
    this.element = parent.createDiv("mtn-review-bar");
    this.acceptAllButton = this.createTextButton(
      this.element, "mtn-review-button is-accept", "check", t("review.acceptAll"), actions.acceptAll
    );
    this.rejectAllButton = this.createTextButton(
      this.element, "mtn-review-button is-reject", "x", t("review.rejectAll"), actions.rejectAll
    );

    this.progress = parent.createDiv("mtn-review-progress");
    this.previousButton = this.createIconButton(
      this.progress, "mtn-review-step", "chevron-left", t("review.previous"), actions.previous
    );
    this.counter = this.progress.createSpan("mtn-review-count");
    this.nextButton = this.createIconButton(
      this.progress, "mtn-review-step", "chevron-right", t("review.next"), actions.next
    );
    this.own(() => this.element.remove());
    this.own(() => this.progress.remove());
    this.update({ visible: false, processed: 0, total: 0, pending: 0, canPrevious: false, canNext: false });
  }

  update(state: ReviewBarState): void {
    this.element.hidden = !state.visible;
    this.progress.hidden = !state.visible;
    this.acceptAllButton.disabled = state.pending === 0;
    this.rejectAllButton.disabled = state.pending === 0;
    this.previousButton.disabled = !state.canPrevious;
    this.nextButton.disabled = !state.canNext;
    this.counter.setText(t("review.progress", { processed: state.processed, total: state.total }));
  }

  private createTextButton(
    parent: HTMLElement,
    className: string,
    icon: string,
    label: string,
    action: () => void
  ): HTMLButtonElement {
    const button = parent.createEl("button", {
      cls: `mtn-review-action-button ${className}`,
      attr: { type: "button", "aria-label": label }
    });
    const glyph = button.createSpan("mtn-review-button-icon");
    setIcon(glyph, icon);
    button.createSpan({ cls: "mtn-review-button-label", text: label });
    this.listen(button, "click", action as EventListener);
    return button;
  }

  private createIconButton(
    parent: HTMLElement,
    className: string,
    icon: string,
    label: string,
    action: () => void
  ): HTMLButtonElement {
    const button = parent.createEl("button", {
      cls: `clickable-icon ${className}`,
      attr: { type: "button", "aria-label": label }
    });
    setIcon(button, icon);
    this.listen(button, "click", action as EventListener);
    return button;
  }
}
