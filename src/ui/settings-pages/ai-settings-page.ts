import { Setting } from "obsidian";
import { t } from "../../i18n";
import { hostClearTimeout, hostSetTimeout, type HostTimerHandle } from "../../host-timers";
import {
  buildMcpPageModel,
  describeMcpStatus,
  describePortFallbacks,
  MAX_MCP_PORT,
  MIN_MCP_PORT,
  parseMcpPortInput,
  type McpPageModel,
  type McpServerModel,
  type McpSettingsStatus
} from "../../services/mcp/settings-page-model";
import { AiProvidersSection } from "./ai-providers-section";
import type { SettingsPageObject, SettingsPagePort } from "./ports";

/**
 * The slice of Obsidian's toggle component this page keeps a reference to.
 *
 * Refresh writes the model back onto the switch, and a structural type keeps
 * the page from needing any Obsidian type import beyond `Setting`.
 */
interface ToggleLike {
  setValue(value: boolean): unknown;
  setDisabled(value: boolean): unknown;
}

/** The server's mutable elements, replaced from a single resolved snapshot. */
interface ServerControls {
  input?: HTMLInputElement;
  readonly status: HTMLElement;
  readonly error: HTMLElement;
}

/** How long the "copied" confirmation stays on screen before it clears itself. */
const COPY_FEEDBACK_MS = 4_000;

/**
 * "AI" tab: the local MCP server an external client connects to.
 *
 * One server carrying every tool. An MCP client attaches its tool-approval
 * policy to a *server*, so reading and editing share one client-side policy;
 * the plugin deliberately offers no per-tool permission switch.
 *
 * The page is deliberately thin. Every rule a user can observe — which control
 * is disabled, what each status sentence says, the client JSON, whether the
 * config block exists, and whether typed port text is a valid port — is decided
 * by `buildMcpPageModel` / `describeMcpStatus` / `parseMcpPortInput`, so those
 * rules stay testable without a DOM. This file only moves values between one
 * resolved snapshot and the elements, and asks the port for named transitions.
 *
 * Everything is rendered even on a platform without MCP support: an absent
 * feature is invisible, while a disabled one explains itself.
 */
export class AiSettingsPage implements SettingsPageObject {
  readonly element: HTMLElement;

  private enableToggle?: ToggleLike;
  private readonly server: ServerControls;
  private readonly configSection: HTMLElement;
  private readonly copyFeedback: HTMLElement;
  private readonly notice: HTMLElement;
  private readonly providers: AiProvidersSection;
  private copyFeedbackTimer?: HostTimerHandle;

  constructor(parent: HTMLElement, private readonly port: SettingsPagePort) {
    this.element = parent;
    parent.createEl("h3", { text: t("settings.tabs.ai") });

    const model = this.readModel();
    parent.createEl("h4", { text: model.heading });
    parent.createEl("p", { cls: "setting-item-description", text: model.description });

    new Setting(parent)
      .setName(t("settings.ai.mcp.enable"))
      .setDesc(t("settings.ai.mcp.enable.desc"))
      .addToggle((toggle) => {
        this.enableToggle = toggle;
        toggle.onChange((value) => {
          // The master switch's listener is also the server's only switch, so
          // its status line is where a rejected start explains itself.
          void this.transition(() => this.port.mcp.setEnabled(value));
        });
      });

    this.server = this.createServerBlock(parent, model.server);

    this.configSection = parent.createDiv({ cls: "mtn-settings-ai-config" });
    this.configSection.createEl("h4", { text: t("settings.ai.mcp.config.heading") });
    // Copy feedback sits directly under the heading, above the button it reports on.
    this.copyFeedback = this.configSection.createDiv({
      cls: "mtn-settings-ai-copy-feedback",
      attr: { role: "status", "aria-live": "polite" }
    });
    /*
     * No readonly textarea. The JSON used to be rendered so a failed automatic
     * copy had a manual path, but in Obsidian's settings control column the field
     * was squeezed to a sliver and the button beside it is what people actually
     * use. The clipboard write itself now falls back (`copyText`), so dropping the
     * field removes a broken affordance without removing a way to copy.
     */
    new Setting(this.configSection)
      .setDesc(t("settings.ai.mcp.config.desc", { clients: t("settings.ai.mcp.config.clients") }))
      .addButton((button) => {
        button.setButtonText(t("settings.ai.mcp.config.copy"));
        button.buttonEl.addClass("mtn-settings-ai-copy");
        button.onClick(() => {
          void this.copyConfig();
        });
      });

    // The token is the credential itself, so the warning follows the field it is
    // about instead of sitting above it — and it hides with the block, because a
    // platform that hands out no token has nothing to warn about.
    this.configSection.createEl("p", {
      cls: "setting-item-description mtn-settings-ai-secret-warning",
      text: t("settings.ai.mcp.config.secretWarning")
    });

    this.notice = parent.createDiv({
      cls: "mtn-settings-ai-notice",
      // The same resolved sentence the status line uses for an unsupported
      // platform, repeated as a standing notice at the end of the section.
      text: describeMcpStatus({ kind: "unsupported" })
    });

    // The provider settings follow the MCP section: one tab for every external
    // integration. The section owns its own heading, cards and modals, and reads
    // its data from the AI port; this page only supplies the container and App.
    this.providers = new AiProvidersSection(parent, port.ai, port.app);

    this.applyModel(model);
  }

  /**
   * The copy confirmation timer and the provider section are this page's only
   * owned state: every other listener sits on an element inside the settings
   * panel, which the host drops wholesale when the tab is hidden.
   */
  destroy(): void {
    this.providers.destroy();
    if (this.copyFeedbackTimer === undefined) return;
    hostClearTimeout(this.copyFeedbackTimer);
    this.copyFeedbackTimer = undefined;
  }

  private readModel(): McpPageModel {
    return buildMcpPageModel(this.port.mcp.state());
  }

  /** The server's block: heading, scope, port and status. */
  private createServerBlock(parent: HTMLElement, server: McpServerModel): ServerControls {
    const block = parent.createDiv({ cls: "mtn-settings-ai-server" });
    block.setAttribute("data-server", "local");
    // An `h4`, like every other section heading on this page: Obsidian's
    // `.vertical-tab-content h4` rule supplies the horizontal padding that
    // setting-group headings use, which `h5` never receives. A sub-heading that
    // skips it sits left of "MCP server" and "Client configuration".
    block.createEl("h4", { cls: "mtn-settings-ai-server-heading", text: server.heading });
    block.createEl("p", {
      cls: "setting-item-description mtn-settings-ai-server-scope",
      text: server.scope
    });

    const holder: { input?: HTMLInputElement } = {};
    new Setting(block)
      .setName(t("settings.ai.mcp.port"))
      .setDesc(t("settings.ai.mcp.port.desc", {
        min: MIN_MCP_PORT,
        max: MAX_MCP_PORT,
        fallbacks: describePortFallbacks()
      }))
      .addText((text) => {
        const input = text.inputEl;
        holder.input = input;
        input.addClass("mtn-settings-ai-port-input");
        // A number input would drop the rejected characters before the page can
        // report them, so the field stays textual and only the keyboard hints.
        input.setAttribute("inputmode", "numeric");
        input.setAttribute("aria-label", t("settings.ai.mcp.port"));
        // Committed on blur or Enter, never per keystroke: validating every
        // character would reject "1" while the user is still typing "10273" and
        // pull the field back to the stored port mid-word.
        input.addEventListener("blur", () => {
          void this.commitPort(input.value);
        });
        input.addEventListener("keydown", (event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          void this.commitPort(input.value);
        });
      });

    // The rejection sits with the field it is about; the status reports the
    // listener behind that field.
    const error = block.createDiv({
      cls: "mtn-settings-ai-port-error",
      attr: { "data-server": "local", role: "status", "aria-live": "polite" }
    });
    error.hidden = true;
    const status = block.createDiv({
      cls: "mtn-settings-ai-status",
      attr: { "data-server": "local", role: "status", "aria-live": "polite" }
    });
    return holder.input === undefined ? { error, status } : { input: holder.input, error, status };
  }

  /** Write one resolved snapshot onto the elements; nothing is decided here. */
  private applyModel(model: McpPageModel): void {
    this.enableToggle?.setValue(model.enable.value);
    this.enableToggle?.setDisabled(model.enable.disabled);
    this.applyPort(model.server.port);
    this.setStatus(model.server.status.text, model.server.status.kind);
    // A state the host cannot serve has no token to hand out, so the whole
    // client-config block is withdrawn rather than shown with a dead button.
    this.configSection.hidden = !model.config.visible;
    this.notice.hidden = model.supported;
    // A platform that cannot serve MCP explains itself in the error colour: the
    // rest of the AI tab (model providers) still works on mobile, so the
    // section must not look merely empty.
    this.notice.classList.toggle("is-error", !model.supported);
  }

  private applyPort(port: McpServerModel["port"]): void {
    const input = this.server.input;
    if (!input) return;
    input.value = String(port.value);
    input.disabled = port.disabled;
  }

  private setStatus(text: string, kind: McpSettingsStatus["kind"]): void {
    const status = this.server.status;
    status.setText(text);
    status.dataset["status"] = kind;
  }

  /**
   * Run one named transition and re-read the port's resolved state afterwards.
   *
   * A rejected transition still has to explain why the switch stayed where it
   * was, so its message replaces the server status until the next refresh.
   */
  private async transition(run: () => Promise<void>): Promise<void> {
    let failure: string | undefined;
    try {
      await run();
    } catch (error) {
      failure = describeError(error);
    }
    this.applyModel(this.readModel());
    if (failure !== undefined) {
      this.setStatus(describeMcpStatus({ kind: "failed", message: failure }), "failed");
    }
  }

  private async commitPort(raw: string): Promise<void> {
    if (parseMcpPortInput(raw) === undefined) {
      this.rejectPort();
      return;
    }
    let applied: boolean;
    try {
      applied = await this.port.mcp.applyPortInput(raw);
    } catch (error) {
      this.setStatus(describeMcpStatus({ kind: "failed", message: describeError(error) }), "failed");
      this.restorePortValue();
      return;
    }
    if (!applied) {
      // The host may still refuse text this page parsed, so its answer decides.
      this.rejectPort();
      return;
    }
    this.hidePortError();
    this.applyModel(this.readModel());
  }

  private rejectPort(): void {
    const error = this.server.error;
    error.setText(t("settings.ai.mcp.port.invalid", { min: MIN_MCP_PORT, max: MAX_MCP_PORT }));
    error.hidden = false;
    this.restorePortValue();
  }

  /** Rejected text must not look stored: show what the port still holds. */
  private restorePortValue(): void {
    const input = this.server.input;
    if (input) input.value = String(this.port.mcp.state().server.port);
  }

  private hidePortError(): void {
    const error = this.server.error;
    error.setText("");
    error.hidden = true;
  }

  private async copyConfig(): Promise<void> {
    let copied = false;
    const text = this.readModel().config.text;
    try {
      copied = await this.port.mcp.copyText(text);
    } catch {
      copied = false;
    }
    if (!copied) {
      // With no field to fall back on, the message has to stand alone: it names
      // the likely cause instead of pointing at text that is no longer there.
      this.setCopyFeedback(t("settings.ai.mcp.config.copyFailed"));
      return;
    }
    this.setCopyFeedback(t("settings.ai.mcp.config.copied"));
  }

  private setCopyFeedback(text: string): void {
    this.copyFeedback.setText(text);
    if (this.copyFeedbackTimer !== undefined) hostClearTimeout(this.copyFeedbackTimer);
    this.copyFeedbackTimer = hostSetTimeout(() => {
      this.copyFeedback.setText("");
      this.copyFeedbackTimer = undefined;
    }, COPY_FEEDBACK_MS);
  }
}

/**
 * Error objects format differently across hosts; the message is what matters.
 *
 * Deliberately not `error instanceof Error`: `instanceof` is realm-local, so a
 * failure raised by another realm (a plugin host, an iframe, or the `vm` realm a
 * test evaluates this module in) would not match and would fall back to
 * `String(error)`, leaking an "Error:" prefix into the user's status line. A
 * duck-typed `message` string is both sufficient and realm-independent.
 */
function describeError(error: unknown): string {
  if (error !== null && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.length > 0) return message;
  }
  return String(error);
}
