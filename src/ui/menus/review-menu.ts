import { Menu } from "obsidian";
import { t } from "../../i18n";

export interface ReviewMenuActions {
  readonly isCurrent: () => boolean;
  readonly acceptSubtree: () => void;
  readonly rejectSubtree: () => void;
}

/**
 * The right-click menu of a staged change. It deliberately contains only the
 * subtree decision: ordinary node commands would mutate the live document while
 * a review is open, and the pending nodes are not real tree content yet.
 */
export class ReviewMenu {
  constructor(private readonly actions: ReviewMenuActions) {}

  show(event: Pick<MouseEvent, "clientX" | "clientY">, ownerDocument?: Document): void {
    const menu = new Menu();
    const guard = (action: () => void): (() => void) => () => {
      if (this.actions.isCurrent()) action();
    };
    menu.addItem((item) => item
      .setTitle(t("review.acceptSubtree"))
      .setIcon("check-check")
      .onClick(guard(this.actions.acceptSubtree)));
    menu.addItem((item) => item
      .setTitle(t("review.rejectSubtree"))
      .setIcon("x")
      .setWarning(true)
      .onClick(guard(this.actions.rejectSubtree)));
    menu.showAtPosition({ x: event.clientX, y: event.clientY }, ownerDocument);
  }
}
