import styles from "./style.css?inline";
import { NativeClient, entries } from "./client";
import type {
  Hass,
  Entry,
  Limits,
  Chamber,
  Location,
  Snapshot,
  Lot,
  Manual,
  MovementOptions,
  MovementHistory,
  Movement,
  Destination,
  CreateLot,
  ScheduleManual,
  ReplaceManual,
  CreateMovement,
  CorrectMovement,
  CommandReceipt,
} from "./client";
import { ReviewedCommand } from "./command";
import {
  calendarDate,
  isCorrected,
  locationName,
  pieces,
  quantity,
  requireCorrectionProvenance,
  sensorName,
  timestamp,
} from "./presentation";

type Config = {
  type: string;
  entry_id?: string;
  location_id?: string;
  title?: string;
  temperature_entity?: string;
  humidity_entity?: string;
};
type Camera = { location: Location; chamber: Chamber | undefined; revision: number };

const inputClass =
  "w-full min-w-0 border border-solid border-ha-control-border bg-ha-input px-3 py-2 text-ha-text focus:outline-2 focus:outline-ha-text disabled:opacity-50";
const buttonClass =
  "border border-solid border-ha-control-border bg-ha-button px-3 py-2 text-ha-text hover:bg-ha-hover focus:outline-2 focus:outline-ha-text disabled:opacity-50 disabled:cursor-not-allowed";
const localNow = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const localTime = (value: number) => {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
const ranges = (r: Limits | null) =>
  r
    ? `${quantity(r.temperature.min)}–${quantity(r.temperature.max)} °C · ${quantity(r.humidity.min)}–${quantity(r.humidity.max)} %`
    : "Sin consigna";

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}
function button(text: string, action: () => void | Promise<void>) {
  const node = el("button", text, buttonClass);
  node.type = "button";
  node.onclick = () => void action();
  return node;
}
function technicalDetails(values: [string, string | number][]) {
  const details = el("details", "", "text-sm text-ha-secondary");
  details.dataset.technical = "";
  details.append(el("summary", "Detalles técnicos", "cursor-pointer"));
  const list = el("dl", "", "mt-2 grid gap-1 break-words");
  for (const [label, value] of values) list.append(el("dt", label), el("dd", String(value)));
  details.append(list);
  return details;
}
function field(label: string, type = "text", value = "", required = true) {
  const wrapper = el("label", "", "grid min-w-0 gap-1.5 text-sm");
  wrapper.append(el("span", label));
  const input = el("input", "", inputClass);
  input.type = type;
  input.value = value;
  input.required = required;
  wrapper.append(input);
  return { wrapper, input };
}
function notesField(value: string) {
  const wrapper = el("label", "", "grid min-w-0 gap-1.5 text-sm");
  const input = el("textarea", "", inputClass);
  input.value = value;
  input.rows = 2;
  input.maxLength = 2000;
  wrapper.append(el("span", "Notas"), input);
  return { wrapper, input };
}
function select(
  label: string,
  items: { value: string; label: string }[],
  value = "",
  required = true,
) {
  const wrapper = el("label", "", "grid min-w-0 gap-1.5 text-sm");
  wrapper.append(el("span", label));
  const input = el("select", "", inputClass);
  input.required = required;
  const empty = el("option", "Selecciona…");
  empty.value = "";
  input.append(empty);
  for (const item of items) {
    const option = el("option", item.label);
    option.value = item.value;
    input.append(option);
  }
  input.value = value;
  wrapper.append(input);
  return { wrapper, input };
}
function status() {
  const output = el(
    "output",
    "",
    "block empty:hidden text-sm text-ha-secondary whitespace-pre-wrap",
  );
  output.dataset.status = "";
  output.setAttribute("aria-live", "polite");
  return output;
}
function styleRoot(root: ShadowRoot) {
  const style = el("style");
  style.textContent = styles;
  root.replaceChildren(style);
}

function revealField(element: HTMLElement) {
  const body = element.closest<HTMLElement>("[data-scroll-body]");
  if (!body) return;
  const bounds = body.getBoundingClientRect();
  const field = element.getBoundingClientRect();
  if (field.top < bounds.top || field.height > bounds.height)
    body.scrollTop += field.top - bounds.top - 8;
  else if (field.bottom > bounds.bottom) body.scrollTop += field.bottom - bounds.bottom + 8;
}

function syncTheme(host: HTMLElement, hass: Hass) {
  // Native date pickers, selects and checkboxes must follow HA, not the OS theme.
  host.style.colorScheme = hass.themes ? (hass.themes.darkMode ? "dark" : "light") : "inherit";
}

abstract class BaseCard extends HTMLElement {
  protected config: Config = { type: "" };
  protected ha?: Hass;
  protected body = el("div");
  protected heading = el("h2");
  protected readings = el("div");
  protected actions = el("div");
  private panel = el("div");
  private layoutObserver?: ResizeObserver;
  private popupHost: HTMLElement | null = null;
  private layoutFrame = 0;
  private actionOrigin: HTMLElement | null = null;
  private refreshing = false;
  private activity = 0;
  private readonly viewportChanged = () => {
    cancelAnimationFrame(this.layoutFrame);
    this.layoutFrame = requestAnimationFrame(() => this.updateViewportLayout());
  };
  protected snapshot?: Snapshot;
  protected busy = false;
  private timer?: ReturnType<typeof setInterval>;
  private initialized = false;
  private rendered = false;
  protected generation = 0;
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this.shadowRoot!.addEventListener("keydown", (event) => {
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLSelectElement ||
        event.target instanceof HTMLTextAreaElement
      )
        event.stopPropagation();
    });
    this.shadowRoot!.addEventListener("focusin", this.viewportChanged);
    this.shadowRoot!.addEventListener(
      "invalid",
      (event) => {
        event.preventDefault();
        const target = event.target as HTMLInputElement;
        const input = target.form?.querySelector<HTMLElement>(":invalid") ?? target;
        const error =
          target.parentElement?.querySelector<HTMLElement>("[data-field-error]") ??
          el("span", "", "text-sm text-ha-text");
        error.dataset.fieldError = "";
        error.id ||= `error-${crypto.randomUUID()}`;
        error.textContent = target.validationMessage;
        target.parentElement?.append(error);
        target.setAttribute("aria-describedby", error.id);
        target.setAttribute("aria-invalid", "true");
        this.message("Revisa los campos marcados.");
        requestAnimationFrame(() => {
          input.focus({ preventScroll: true });
          revealField(input);
        });
      },
      true,
    );
    this.shadowRoot!.addEventListener("input", (event) => {
      const target = event.target as HTMLInputElement;
      if (!target.matches("input,select,textarea")) return;
      target.removeAttribute("aria-invalid");
      target.removeAttribute("aria-describedby");
      target.parentElement?.querySelector("[data-field-error]")?.remove();
    });
  }
  setConfig(config: Config) {
    this.config = { ...config };
    this.initialized = false;
    this.snapshot = undefined;
    this.rendered = false;
    this.generation++;
    this.mount();
    this.start();
  }
  set hass(hass: Hass) {
    this.ha = hass;
    syncTheme(this, hass);
    this.start();
    this.updateMeasurements();
  }
  connectedCallback() {
    window.addEventListener("resize", this.viewportChanged);
    window.visualViewport?.addEventListener("resize", this.viewportChanged);
    window.visualViewport?.addEventListener("scroll", this.viewportChanged);
    this.layoutObserver ??= new ResizeObserver(this.viewportChanged);
    this.layoutObserver.observe(this);
    this.start();
    this.watch();
    this.viewportChanged();
  }
  disconnectedCallback() {
    clearInterval(this.timer);
    this.timer = undefined;
    window.removeEventListener("resize", this.viewportChanged);
    window.visualViewport?.removeEventListener("resize", this.viewportChanged);
    window.visualViewport?.removeEventListener("scroll", this.viewportChanged);
    this.layoutObserver?.disconnect();
    this.popupHost?.removeEventListener("transitionend", this.viewportChanged);
    this.popupHost = null;
    cancelAnimationFrame(this.layoutFrame);
  }
  getCardSize() {
    return 5;
  }
  static getConfigElement() {
    return document.createElement("registros-camaras-editor");
  }
  protected mount() {
    const root = this.shadowRoot!;
    styleRoot(root);
    const card = el(
      "ha-card" as "div",
      "",
      "block min-h-0 [--ha-card-border-radius:0px] [--ha-card-border-width:0px]",
    );
    const panel = el(
      "div",
      "",
      "flex min-h-0 max-h-[var(--rc-card-height,calc(100dvh-6rem))] flex-col overflow-hidden bg-ha-surface text-ha-text border border-solid border-ha-control-border",
    );
    this.panel = panel;
    this.heading = el("h2", this.config.title || this.defaultTitle(), "text-xl font-semibold");
    this.readings = el("div", "", "empty:hidden");
    const header = el(
      "header",
      "",
      "grid shrink-0 gap-3 border-b border-solid border-ha-border bg-ha-surface p-4 [&:not(:has(:not([hidden])))]:hidden",
    );
    header.append(this.heading, this.readings);
    this.body = this.scrollBody();
    this.body.setAttribute("role", "region");
    this.heading.id = `card-${crypto.randomUUID()}`;
    this.body.setAttribute("aria-labelledby", this.heading.id);
    this.actions = el("div", "", "flex flex-wrap justify-end gap-2 empty:hidden");
    panel.append(header, this.body, this.footer(this.actions));
    card.append(panel);
    root.append(card);
    this.viewportChanged();
  }
  private scrollBody() {
    const body = el(
      "div",
      "",
      "grid min-h-0 content-start gap-4 overflow-y-auto overscroll-contain touch-pan-y p-4 [scrollbar-gutter:stable] [scrollbar-width:thin] [overflow-anchor:none]",
    );
    body.dataset.scrollBody = "";
    body.tabIndex = 0;
    // Bubble's swipe-to-close handler also receives gestures from nested cards.
    // Keep native scrolling inside this region without cancelling its default action.
    for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"])
      body.addEventListener(type, (event) => event.stopPropagation(), { passive: true });
    return body;
  }
  private footer(actions: HTMLElement, cancel?: HTMLButtonElement) {
    const footer = el(
      "footer",
      "",
      "grid shrink-0 gap-2 border-t border-solid border-ha-border bg-ha-surface p-3 [padding-bottom:max(0.75rem,env(safe-area-inset-bottom))] [&:not(:has(button)):not(:has(output:not(:empty)))]:hidden",
    );
    const row = el("div", "", "flex flex-wrap items-center justify-end gap-2");
    if (cancel) row.append(cancel);
    row.append(actions);
    footer.append(status(), row);
    return footer;
  }
  protected dockSubmit(form: HTMLFormElement, submit: HTMLButtonElement) {
    form.id ||= `form-${crypto.randomUUID()}`;
    submit.setAttribute("form", form.id);
    const actions =
      form.closest("dialog")?.querySelector<HTMLElement>("[data-dialog-actions]") ?? this.actions;
    actions.replaceChildren(submit);
  }
  private popup() {
    // oxlint-disable-next-line typescript/no-this-alias -- Traverse this card's DOM ancestors.
    let node: HTMLElement | null = this;
    while (node) {
      if (node.classList.contains("bubble-pop-up")) return node;
      node = node.parentElement ?? ((node.getRootNode() as ShadowRoot).host as HTMLElement | null);
    }
    return null;
  }
  private updateViewportLayout() {
    if (!this.isConnected) return;
    const viewport = window.visualViewport;
    const height = viewport?.height ?? window.innerHeight;
    const top = viewport?.offsetTop ?? 0;
    const popup = this.popup();
    if (popup !== this.popupHost) {
      this.popupHost?.removeEventListener("transitionend", this.viewportChanged);
      this.popupHost = popup;
      popup?.addEventListener("transitionend", this.viewportChanged);
    }
    if (popup) {
      popup.style.setProperty("--rc-viewport-height", `${height}px`);
      popup.style.setProperty("--rc-viewport-top", `${top}px`);
    }
    let available = height - 96;
    if (popup) {
      // Measure the frame, not the card's current top: a bottom-anchored sheet
      // changes its top as content grows and must not shrink its own height limit.
      const frame = getComputedStyle(popup);
      const container = popup.querySelector<HTMLElement>(".bubble-pop-up-container");
      const content = container ? getComputedStyle(container) : null;
      const px = (value?: string) => Number.parseFloat(value ?? "") || 0;
      const header = popup.querySelector<HTMLElement>(".bubble-header-container");
      const limit = px(frame.maxHeight) || height - 32;
      available =
        Math.min(height, limit) -
        (header?.offsetHeight ?? 0) -
        px(frame.paddingTop) -
        px(frame.paddingBottom) -
        px(frame.borderTopWidth) -
        px(frame.borderBottomWidth) -
        px(frame.rowGap) -
        px(content?.paddingTop) -
        px(content?.paddingBottom);
    }
    this.style.setProperty("--rc-card-height", `${Math.max(120, available)}px`);
    this.style.setProperty("--rc-dialog-height", `${Math.max(120, height - 24)}px`);
    this.style.setProperty("--rc-dialog-center", `${top + height / 2}px`);
    // The configured Bubble header supplies the same title and close action.
    this.heading.hidden = Boolean(popup);
    this.readings.hidden = !this.readings.childElementCount;
    const focused = this.shadowRoot!.activeElement as HTMLElement | null;
    if (focused?.matches("input,select,textarea")) revealField(focused);
  }
  private watch() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (
        !this.busy &&
        this.isConnected &&
        !document.hidden &&
        !this.shadowRoot!.querySelector('dialog[open],[data-frozen="true"]')
      )
        void this.refresh(true);
    }, 60_000);
  }
  private start() {
    if (!this.isConnected || !this.ha || this.initialized || this.busy) return;
    this.initialized = true;
    this.mount();
    clearInterval(this.timer);
    this.timer = undefined;
    if (!this.config.entry_id) {
      this.message("Conexión sin configurar.");
      return;
    }
    void this.run(async () => {
      this.snapshot = await this.api.getSnapshot();
      await this.render();
      this.rendered = true;
    });
    this.watch();
  }
  protected get api() {
    if (!this.ha || !this.config.entry_id) throw new Error("Conexión sin configurar.");
    const generation = this.generation;
    return new NativeClient(this.ha, this.config.entry_id, () => {
      if (generation !== this.generation)
        throw new Error("La configuración ha cambiado. Actualiza la tarjeta.");
    });
  }
  protected freeze(scope: ParentNode, frozen: boolean) {
    scope
      .querySelectorAll<
        HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement
      >('input,select,textarea,button:not([type="submit"])')
      .forEach((node) => {
        node.dataset.frozen = String(frozen);
        if (frozen) node.disabled = true;
      });
  }
  protected async afterAccepted(refresh: () => void | Promise<void>) {
    try {
      await refresh();
    } catch (error) {
      this.actions.replaceChildren(
        button("Actualizar", () => this.run(() => this.afterAccepted(refresh))),
      );
      throw new Error(
        `Operación aceptada. No se pudo actualizar la vista: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  protected message(text: string) {
    const scope = text
      ? (this.shadowRoot!.querySelector("dialog[open]") ?? this.panel)
      : this.shadowRoot!;
    scope
      .querySelectorAll<HTMLOutputElement>("[data-status]")
      .forEach((n) => (n.textContent = text));
  }
  protected async run(work: () => Promise<void>) {
    if (this.busy) return;
    this.busy = true;
    this.activity++;
    const focused = this.shadowRoot!.activeElement as HTMLElement | null;
    this.actionOrigin = focused;
    this.message("Procesando…");
    const previous = [
      ...this.shadowRoot!.querySelectorAll<
        HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
      >("button,input,select,textarea"),
    ].map((n) => [n, n.disabled] as const);
    previous.forEach(([n]) => (n.disabled = true));
    try {
      await work();
      this.message("");
    } catch (error) {
      this.message(
        error instanceof Error
          ? error.message
          : String((error as { message?: string })?.message || error),
      );
    } finally {
      this.busy = false;
      this.actionOrigin = null;
      previous.forEach(
        ([n, disabled]) =>
          (n.disabled = n.dataset.frozen === undefined ? disabled : n.dataset.frozen === "true"),
      );
      if (focused?.isConnected && !this.shadowRoot!.querySelector("dialog[open]"))
        focused.focus({ preventScroll: true });
      this.viewportChanged();
      if (!this.initialized) this.start();
    }
  }
  protected async refresh(quiet = false) {
    if (quiet && this.shadowRoot!.querySelector('[data-frozen="true"]')) return;
    if (quiet && this.rendered) {
      if (this.refreshing) return;
      this.refreshing = true;
      const generation = this.generation;
      const activity = this.activity;
      try {
        const snapshot = await this.api.getSnapshot();
        if (
          !this.busy &&
          this.isConnected &&
          generation === this.generation &&
          activity === this.activity &&
          !this.shadowRoot!.querySelector("dialog[open]")
        ) {
          this.snapshot = snapshot;
          this.refreshed();
          this.viewportChanged();
        }
      } catch (error) {
        if (
          !this.busy &&
          generation === this.generation &&
          activity === this.activity &&
          !this.shadowRoot!.querySelector("dialog[open]")
        )
          this.message(String((error as Error).message ?? error));
      } finally {
        this.refreshing = false;
      }
      return;
    }
    await this.run(async () => {
      this.snapshot = await this.api.getSnapshot();
      if (!this.rendered) {
        await this.render();
        this.rendered = true;
      } else this.refreshed();
    });
  }
  protected refreshed() {}
  protected updateMeasurements() {}
  protected abstract defaultTitle(): string;
  protected abstract render(): void | Promise<void>;
  private restoreDialogFocus(origin: HTMLElement | null) {
    const replacement = origin?.id
      ? this.shadowRoot!.getElementById(origin.id)
      : origin?.matches("button")
        ? [...this.actions.querySelectorAll("button")].find(
            (node) => node.textContent === origin.textContent && !node.disabled && !node.hidden,
          )
        : undefined;
    const target =
      origin?.isConnected && !origin.matches(":disabled") ? origin : (replacement ?? this.body);
    if (target.isConnected) target.focus({ preventScroll: true });
  }
  protected dialog(title: string) {
    const origin = (this.shadowRoot!.activeElement as HTMLElement | null) ?? this.actionOrigin;
    const dialog = el(
      "dialog",
      "",
      "fixed inset-x-0 bottom-auto top-[var(--rc-dialog-center,50dvh)] m-0 mx-auto w-[min(36rem,calc(100vw-1.5rem))] max-h-[var(--rc-dialog-height,calc(100dvh-1.5rem))] [transform:translateY(-50%)] overflow-hidden border border-solid border-ha-control-border bg-ha-surface p-0 text-ha-text open:flex open:flex-col backdrop:bg-black/70",
    );
    const heading = el(
      "h3",
      title,
      "shrink-0 border-b border-solid border-ha-border bg-ha-surface p-4 text-xl font-semibold",
    );
    heading.id = `dialog-${crypto.randomUUID()}`;
    dialog.setAttribute("aria-labelledby", heading.id);
    dialog.append(heading);
    const form = el("form", "", "grid gap-4");
    const body = this.scrollBody();
    body.setAttribute("role", "region");
    body.setAttribute("aria-labelledby", heading.id);
    body.append(form);
    const actions = el("div", "", "flex flex-wrap gap-2");
    actions.dataset.dialogActions = "";
    dialog.append(
      body,
      this.footer(
        actions,
        button("Cancelar", () => dialog.close()),
      ),
    );
    dialog.addEventListener("cancel", (event) => {
      if (this.busy || dialog.querySelector('[data-frozen="true"]')) event.preventDefault();
    });
    dialog.onclose = () => {
      dialog.remove();
      this.restoreDialogFocus(origin);
    };
    this.shadowRoot!.append(dialog);
    this.viewportChanged();
    return { dialog, form, restoreFocus: () => this.restoreDialogFocus(origin) };
  }
}

class CameraCard extends BaseCard {
  private renderedCamera = "";
  static getStubConfig() {
    return { type: "custom:registros-camera-card" };
  }
  protected defaultTitle() {
    return "Cámara";
  }
  private camera() {
    const location = this.snapshot?.locations.find(
      (l) => l.id === this.config.location_id && !l.archived && l.kind !== "terminal",
    );
    return location && this.snapshot
      ? {
          location,
          chamber: this.snapshot.chambers.find((c) => c.locationId === location.id),
          revision: this.snapshot.revision,
          monitor: this.snapshot.monitor,
        }
      : undefined;
  }
  protected refreshed() {
    if (
      this.shadowRoot!.querySelector("dialog") ||
      JSON.stringify(this.camera()) === this.renderedCamera
    )
      return;
    const scroll = this.body.scrollTop;
    const expanded = [...this.body.querySelectorAll<HTMLDetailsElement>("details[data-section]")]
      .filter((details) => details.open)
      .map((details) => details.dataset.section);
    const focused = (this.shadowRoot!.activeElement as HTMLElement | null)?.textContent;
    this.render();
    for (const details of this.body.querySelectorAll<HTMLDetailsElement>("details[data-section]"))
      details.open = expanded.includes(details.dataset.section);
    this.body.scrollTop = scroll;
    if (focused)
      [...this.actions.querySelectorAll("button")]
        .find((b) => b.textContent === focused)
        ?.focus({ preventScroll: true });
  }
  protected updateMeasurements() {
    const format = new Intl.NumberFormat(this.ha?.locale?.language, {
      maximumFractionDigits: 2,
      useGrouping: false,
    });
    for (const [key, id] of [
      ["temperature", this.config.temperature_entity],
      ["humidity", this.config.humidity_entity],
    ]) {
      const node = this.shadowRoot!.querySelector(`[data-measurement="${key}"]`);
      if (node) {
        const state = id ? this.ha?.states[id] : undefined;
        const value = state?.state.trim() ?? "";
        const number = value ? Number(value) : NaN;
        const unit = key === "temperature" ? "°C" : "%";
        const sourceUnit = state?.attributes.unit_of_measurement;
        node.textContent = Number.isFinite(number)
          ? sourceUnit === undefined || sourceUnit === unit
            ? `${format.format(number)} ${unit}`
            : "—"
          : value && !["unknown", "unavailable"].includes(value)
            ? value
            : "—";
      }
    }
  }
  protected render() {
    this.body.replaceChildren();
    this.actions.replaceChildren();
    this.readings.replaceChildren();
    const camera = this.camera();
    this.renderedCamera = JSON.stringify(camera);
    this.heading.textContent = this.config.title || camera?.location.name || this.defaultTitle();
    if (!camera) {
      this.body.append(el("p", "Cámara sin configurar."));
      return;
    }
    const chamber = camera.chamber;
    const readings = el("div", "", "grid grid-cols-2 gap-3");
    for (const [key, label] of [
      ["temperature", "Temperatura"],
      ["humidity", "Humedad"],
    ]) {
      const block = el("div");
      const value = el("p", "", "text-lg");
      value.dataset.measurement = key;
      block.append(el("p", label, "text-sm text-ha-secondary"), value);
      readings.append(block);
    }
    this.readings.append(readings);
    this.readings.hidden = false;
    this.body.append(
      el("p", chamber?.effective ? `Consigna: ${ranges(chamber.effective)}` : "Sin consigna"),
    );
    const monitor = camera.monitor;
    const stages = {
      idle: "al día",
      reserve: "recogiendo",
      evaluate: "evaluando",
      ack: "confirmando",
    };
    const reasons: Record<string, string> = {
      conflict: "Conflicto de planes: los lotes tienen rangos incompatibles.",
      no_plan: "Hay lotes sin un plan asignado.",
      no_phase: "El plan no tiene una fase aplicable a esta cámara y fecha.",
    };
    const reason = reasons[chamber?.status ?? "empty"];
    if (reason) {
      const message = el("p", reason, "text-sm text-ha-secondary");
      message.setAttribute("role", chamber?.status === "conflict" ? "alert" : "status");
      this.body.append(message);
    }
    if (!chamber?.manual && chamber?.automatic)
      this.body.append(el("p", "Automática", "text-sm text-ha-secondary"));
    if (chamber?.manual)
      this.body.append(
        el("p", `Consigna manual hasta ${timestamp(chamber.manual.endsAt)}`),
        el(
          "p",
          `Motivo: ${chamber.manual.reason}`,
          "text-sm text-ha-secondary whitespace-pre-wrap",
        ),
      );
    if (chamber?.proposal) {
      this.body.append(
        el(
          "p",
          `Pendiente: ${ranges(chamber.proposal.limits)}`,
          "border-t border-solid border-ha-border pt-3",
        ),
        el(
          "p",
          `${chamber.proposal.overdue ? "Revisión pendiente desde" : "Revisar antes de"} ${timestamp(chamber.proposal.dueAt)}`,
          "text-sm text-ha-secondary",
        ),
      );
      this.actions.append(button("Revisar", () => this.confirm(camera)));
    }
    if (chamber?.manual) {
      const actions = el("div", "", "flex flex-wrap gap-2");
      actions.append(
        button("Editar manual", () => this.manual(camera, chamber.manual!)),
        button("Finalizar manual", () => this.finishManual(camera, chamber.manual!)),
      );
      this.actions.append(actions);
    } else this.actions.append(button("Consigna manual", () => this.manual(camera)));
    this.actions.append(button("Actualizar", () => this.refresh()));
    const lots = el("details");
    lots.dataset.section = "lots";
    const occupants = chamber ? chamber.occupants : [];
    lots.append(
      el(
        "summary",
        `Lotes (${occupants.length}) · ${pieces(occupants.reduce((total, lot) => total + lot.quantity, 0))}`,
        "cursor-pointer",
      ),
    );
    const list = el("ul", "", "mt-2 grid gap-2");
    if (!occupants.length) list.append(el("li", "No hay lotes en esta cámara."));
    for (const lot of occupants) {
      const item = el("li", "", "grid gap-1");
      item.append(
        el(
          "p",
          `${this.snapshot!.lotCodes[lot.lotId] ?? "Lote sin código disponible"} · ${pieces(lot.quantity)}`,
        ),
        el(
          "p",
          `Edad del lote: ${quantity(lot.age)} ${lot.age === 1 ? "día" : "días"} · ${ranges(lot.limits)}`,
          "text-sm text-ha-secondary",
        ),
      );
      if (!this.snapshot!.lotCodes[lot.lotId])
        item.append(technicalDetails([["Referencia del lote", lot.lotId]]));
      list.append(item);
    }
    lots.append(list);
    this.body.append(lots);
    const sync = el("details", "", "text-sm text-ha-secondary");
    sync.dataset.section = "sync";
    sync.append(
      el(
        "summary",
        monitor
          ? `Sincronización: ${monitor.error ? "recuperación pendiente" : monitor.revision === 0 ? "sin iniciar" : stages[monitor.stage]}`
          : "Datos de la cámara",
        "cursor-pointer",
      ),
      el("p", `Datos consultados: ${timestamp(this.snapshot!.sampledAt)}`),
      technicalDetails([
        ["Referencia de cámara", camera.location.id],
        ["Revisión", camera.revision],
      ]),
    );
    if (monitor)
      sync.append(
        el("p", `Comprobación cada ${quantity(monitor.intervalSeconds)} segundos`),
        el("p", `Reportes pendientes: ${quantity(monitor.pendingReports)}`),
        technicalDetails([["Fuente", monitor.sourceId]]),
      );
    this.body.append(sync);
    this.updateMeasurements();
  }
  private confirm(camera: Camera) {
    const command = new ReviewedCommand<{ location_id: string; proposal_id: string }>(
      camera.revision,
    );
    const pending = camera.chamber!.proposal!;
    const { dialog, form, restoreFocus } = this.dialog("Cambio de consigna");
    form.append(
      el("p", camera.location.name, "font-semibold"),
      el("p", `Actual: ${ranges(camera.chamber!.effective)}`),
      el("p", `Propuesta: ${ranges(pending.limits)}`),
    );
    const submit = button("Confirmar", () => {});
    submit.type = "submit";
    this.dockSubmit(form, submit);
    form.onsubmit = (event) => {
      event.preventDefault();
      void this.run(async () => {
        try {
          await command.send(
            { location_id: camera.location.id, proposal_id: pending.id },
            ({ payload, ...envelope }) => this.api.confirmProposal({ ...envelope, ...payload }),
          );
        } finally {
          this.freeze(dialog, command.uncertain);
        }
        dialog.close();
        await this.afterAccepted(async () => {
          this.snapshot = await this.api.getSnapshot();
          this.render();
          restoreFocus();
        });
      });
    };
    dialog.showModal();
  }
  private finishManual(camera: Camera, manual: Manual) {
    const command = new ReviewedCommand<{ location_id: string; manual_id: string; reason: string }>(
      camera.revision,
    );
    const { dialog, form, restoreFocus } = this.dialog("Finalizar manual");
    form.append(
      el("p", camera.location.name, "font-semibold"),
      el("p", ranges(manual.limits)),
      el("p", `Motivo original: ${manual.reason}`),
    );
    const submit = button("Confirmar", () => {});
    submit.type = "submit";
    this.dockSubmit(form, submit);
    form.onsubmit = (event) => {
      event.preventDefault();
      void this.run(async () => {
        try {
          await command.send(
            {
              location_id: camera.location.id,
              manual_id: manual.id,
              reason: "Finalizada desde Home Assistant",
            },
            ({ payload, ...envelope }) => this.api.finishManual({ ...envelope, ...payload }),
          );
        } finally {
          this.freeze(dialog, command.uncertain);
        }
        dialog.close();
        await this.afterAccepted(async () => {
          this.snapshot = await this.api.getSnapshot();
          this.render();
          restoreFocus();
        });
      });
    };
    dialog.showModal();
  }
  private manual(camera: Camera, existing?: Manual) {
    const command = new ReviewedCommand<ScheduleManual | ReplaceManual>(camera.revision);
    const { dialog, form, restoreFocus } = this.dialog("Consigna manual");
    form.append(
      el("p", camera.location.name, "font-semibold"),
      el(
        "p",
        "Las fechas del formulario usan la hora local de este dispositivo.",
        "text-sm text-ha-secondary",
      ),
    );
    const startValue = localNow();
    const endValue = existing ? localTime(existing.endsAt) : "";
    const start = field("Desde", "datetime-local", startValue);
    const end = field("Hasta", "datetime-local", endValue);
    if (existing) form.append(el("p", "La sustitución empieza al aceptarla el servidor."));
    else form.append(start.wrapper);
    form.append(end.wrapper);
    const values = new Map<string, HTMLInputElement>();
    for (const [metric, bound, label] of [
      ["temperature", "min", "Temperatura mínima (°C)"],
      ["temperature", "max", "Temperatura máxima (°C)"],
      ["humidity", "min", "Humedad mínima (%)"],
      ["humidity", "max", "Humedad máxima (%)"],
    ] as const) {
      const item = field(
        label,
        "number",
        String((existing?.limits ?? camera.chamber?.effective)?.[metric][bound] ?? ""),
      );
      item.input.step = "any";
      if (metric === "humidity") {
        item.input.min = "0";
        item.input.max = "100";
      }
      values.set(`${metric}.${bound}`, item.input);
      form.append(item.wrapper);
    }
    const reason = field("Motivo", "text", existing?.reason ?? "");
    reason.input.maxLength = 4000;
    form.append(reason.wrapper);
    const submit = button("Guardar", () => {});
    submit.type = "submit";
    this.dockSubmit(form, submit);
    const intervalInstants = () => ({
      startsAt: existing ? Date.now() : Date.parse(start.input.value),
      endsAt:
        existing && end.input.value === endValue ? existing.endsAt : Date.parse(end.input.value),
    });
    const validate = () => {
      const interval = intervalInstants();
      start.input.setCustomValidity(
        Number.isSafeInteger(interval.startsAt) && interval.startsAt >= 0
          ? ""
          : "Indica una fecha de inicio válida.",
      );
      end.input.setCustomValidity(
        !Number.isSafeInteger(interval.endsAt) || interval.endsAt < 0
          ? "Indica una fecha de fin válida."
          : interval.endsAt <= interval.startsAt
            ? "El fin debe ser posterior al inicio."
            : "",
      );
      reason.input.setCustomValidity(reason.input.value.trim() ? "" : "Indica un motivo.");
      for (const prefix of ["temperature", "humidity"]) {
        const min = values.get(`${prefix}.min`)!;
        const max = values.get(`${prefix}.max`)!;
        max.setCustomValidity(
          min.value !== "" && max.value !== "" && Number(max.value) < Number(min.value)
            ? "El máximo debe ser igual o mayor que el mínimo."
            : "",
        );
      }
    };
    form.addEventListener("input", validate);
    form.onsubmit = (event) => {
      event.preventDefault();
      if (!command.uncertain) {
        validate();
        if (!form.reportValidity()) return;
      }
      const interval = intervalInstants();
      const payload: ScheduleManual | ReplaceManual = {
        location_id: camera.location.id,
        ...(existing ? { manual_id: existing.id } : {}),
        starts_at: interval.startsAt,
        ends_at: interval.endsAt,
        reason: reason.input.value.trim(),
        limits: {
          temperature: {
            min: Number(values.get("temperature.min")!.value),
            max: Number(values.get("temperature.max")!.value),
          },
          humidity: {
            min: Number(values.get("humidity.min")!.value),
            max: Number(values.get("humidity.max")!.value),
          },
        },
      };
      void this.run(async () => {
        try {
          await command.send(payload, ({ payload, ...envelope }) =>
            "manual_id" in payload
              ? this.api.replaceManual({ ...envelope, ...payload })
              : this.api.scheduleManual({ ...envelope, ...payload }),
          );
        } finally {
          this.freeze(dialog, command.uncertain);
        }
        dialog.close();
        await this.afterAccepted(async () => {
          this.snapshot = await this.api.getSnapshot();
          this.render();
          restoreFocus();
        });
      });
    };
    dialog.querySelector("[data-dialog-actions]")!.append(
      button("Actualizar revisión", () =>
        this.run(async () => {
          command.assertEditable();
          const snapshot = await this.api.getSnapshot();
          const chamber = snapshot.chambers.find((c) => c.locationId === camera.location.id);
          const location = snapshot.locations.find((l) => l.id === camera.location.id);
          if (
            JSON.stringify(chamber) !== JSON.stringify(camera.chamber) ||
            JSON.stringify(location) !== JSON.stringify(camera.location)
          ) {
            this.snapshot = snapshot;
            dialog.close();
            this.render();
            restoreFocus();
            throw new Error(
              "La cámara ha cambiado. Abre de nuevo la consigna y revisa sus valores.",
            );
          }
          command.review(snapshot.revision);
          this.snapshot = snapshot;
        }),
      ),
    );
    dialog.showModal();
  }
}

class LotCard extends BaseCard {
  static getStubConfig() {
    return { type: "custom:registros-lot-card" };
  }
  protected defaultTitle() {
    return "Nuevo lote";
  }
  protected render() {
    this.body.replaceChildren();
    this.actions.replaceChildren();
    const form = el("form", "", "grid gap-4");
    const command = new ReviewedCommand<CreateLot, CommandReceipt>(this.snapshot!.revision);
    const code = field("Código del lote");
    code.input.maxLength = 200;
    const quantity = field("Cantidad (piezas)", "number");
    quantity.input.min = "1";
    quantity.input.step = "1";
    quantity.input.max = String(Number.MAX_SAFE_INTEGER);
    const start = field("Fecha de inicio", "date", localNow().slice(0, 10));
    const submit = button("Crear", () => {});
    const review = button("Actualizar revisión", () =>
      this.run(async () => {
        command.assertEditable();
        this.snapshot = await this.api.getSnapshot();
        command.review(this.snapshot.revision);
      }),
    );
    submit.type = "submit";
    form.append(code.wrapper, quantity.wrapper, start.wrapper);
    form.onsubmit = (event) => {
      event.preventDefault();
      const payload = {
        code: code.input.value.trim(),
        quantity: Number(quantity.input.value),
        started_on: start.input.value,
      };
      void this.run(async () => {
        let registered = payload;
        try {
          await command.send(payload, ({ payload, ...envelope }) => {
            registered = payload;
            return this.api.createLot({ ...envelope, ...payload });
          });
        } finally {
          this.freeze(this.shadowRoot!, command.uncertain);
        }
        this.actions.replaceChildren();
        this.body.replaceChildren(
          el("p", "Lote creado", "font-semibold"),
          el(
            "p",
            `${registered.code} · ${pieces(registered.quantity)} · Inicio: ${calendarDate(registered.started_on)}`,
          ),
          button("Nuevo", () =>
            this.run(async () => {
              this.snapshot = await this.api.getSnapshot();
              this.render();
            }),
          ),
        );
      });
    };
    this.body.append(form);
    this.dockSubmit(form, submit);
    this.actions.append(review);
  }
}

class MovementCard extends BaseCard {
  static getStubConfig() {
    return { type: "custom:registros-movement-card" };
  }
  protected defaultTitle() {
    return "Nuevo movimiento";
  }
  private lots: Lot[] = [];
  private nextBefore: number | null = null;
  private sequence = 0;
  private searchTimer?: ReturnType<typeof setTimeout>;
  disconnectedCallback() {
    super.disconnectedCallback();
    clearTimeout(this.searchTimer);
  }
  protected async render() {
    this.body.replaceChildren();
    this.actions.replaceChildren();
    const search = field("Buscar lote", "search", "", false);
    const lot = select("Lote", []);
    const date = field("Fecha", "date", localNow().slice(0, 10));
    const rest = el("div", "", "grid gap-4");
    const history = el("div", "", "grid gap-3");
    let command: ReviewedCommand<CreateMovement | CorrectMovement, CommandReceipt> | undefined;
    let reviewedSelection: { lotId: string; occurredOn: string } | undefined;
    const more = button("Más lotes", () => this.run(() => loadLots(false)));
    const loadLots = async (reset = true) => {
      command?.assertEditable();
      const sequence = ++this.sequence;
      const query = search.input.value.trim();
      const result = await this.api.getLots({
        search: query,
        ...(reset || this.nextBefore === null ? {} : { before: this.nextBefore }),
      });
      if (sequence !== this.sequence) return;
      // Initial render mounts these controls inside an already-running task.
      // A debounce may fire while it is busy: reconcile the latest query before
      // publishing results, rather than dropping that input or showing stale lots.
      if (query !== search.input.value.trim()) {
        clearTimeout(this.searchTimer);
        await loadLots();
        return;
      }
      this.lots = reset
        ? result.items.map((item) => item.lot)
        : [...this.lots, ...result.items.map((item) => item.lot)];
      const selected = lot.input.value;
      const options = select(
        "Lote",
        this.lots.map((l) => ({ value: l.id, label: l.code })),
        selected,
      );
      lot.input.replaceChildren(...Array.from(options.input.children));
      lot.input.value = selected;
      this.nextBefore = result.nextBefore;
      more.hidden = result.nextBefore === null;
    };
    const loadSelected = async (preserve = false) => {
      command?.assertEditable();
      const scroll = this.body.scrollTop;
      const expanded = preserve && Boolean(history.querySelector("details")?.open);
      const count = preserve ? Number(history.querySelector("details")?.dataset.count ?? 10) : 10;
      if (!lot.input.value || !date.input.value) {
        command = undefined;
        reviewedSelection = undefined;
        rest.replaceChildren();
        history.replaceChildren();
        this.actions.replaceChildren();
        return;
      }
      const selection = { lotId: lot.input.value, occurredOn: date.input.value };
      const [options, movements] = await Promise.all([
        this.api.getMovementOptions({
          lot_id: selection.lotId,
          occurred_on: selection.occurredOn,
        }),
        this.api.getMovementHistory(selection.lotId),
      ]).catch((error: unknown) => {
        // Keep the visible date/lot paired with the draft whose stock was reviewed.
        if (reviewedSelection) {
          lot.input.value = reviewedSelection.lotId;
          date.input.value = reviewedSelection.occurredOn;
        } else {
          this.actions.replaceChildren(button("Reintentar", () => this.run(loadSelected)));
        }
        throw error;
      });
      reviewedSelection = selection;
      rest.replaceChildren();
      history.replaceChildren();
      this.actions.replaceChildren();
      const reload = () => loadSelected(true);
      command = this.renderMovement(rest, options, date.input.value, undefined, reload, reload);
      this.renderHistory(history, movements, reload, count);
      history.querySelector("details")!.open = expanded;
      this.body.scrollTop = preserve ? scroll : 0;
    };
    const loadOptions = () => this.run(loadSelected);
    search.input.oninput = () => {
      clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => {
        void this.run(async () => {
          command?.assertEditable();
          command = undefined;
          reviewedSelection = undefined;
          rest.replaceChildren();
          history.replaceChildren();
          this.actions.replaceChildren();
          lot.input.value = "";
          await loadLots();
        });
      }, 300);
    };
    lot.input.onchange = () => void loadOptions();
    date.input.onchange = () => void loadOptions();
    this.body.append(search.wrapper, lot.wrapper, more, date.wrapper, rest, history);
    await loadLots();
  }
  private renderHistory(
    container: HTMLElement,
    history: MovementHistory,
    reload: () => Promise<void>,
    visible = 10,
  ) {
    const details = el("details");
    const movements = history.operations.filter((movement) => !movement.annulled);
    details.append(el("summary", `Movimientos (${movements.length})`, "cursor-pointer"));
    const list = el("div", "", "mt-3 grid gap-3");
    if (!movements.length)
      list.append(el("p", "No hay movimientos vigentes registrados para este lote."));
    const ordered = [...movements].reverse();
    const name = (id: string | null) => locationName(this.snapshot?.locations ?? [], id);
    let count = 0;
    const more = button("Más movimientos", () => append());
    const append = (size = 10) => {
      const scroll = this.body.scrollTop;
      for (const movement of ordered.slice(count, count + size)) {
        const row = el("div", "", "grid gap-2 border-t border-solid border-ha-border pt-3");
        row.append(
          el(
            "p",
            `${calendarDate(movement.occurredOn)} · ${movement.sourceLocationId === null ? "Entrada de lote" : "Traslado"}${isCorrected(movement) ? " · Corregido" : ""}`,
            "text-sm text-ha-secondary",
          ),
        );
        for (const destination of movement.destinations)
          row.append(
            el(
              "p",
              `${name(movement.sourceLocationId)} → ${name(destination.locationId)} · ${pieces(destination.quantity)}`,
            ),
          );
        if (movement.notes)
          row.append(el("p", movement.notes, "text-sm text-ha-secondary whitespace-pre-wrap"));
        row.append(
          el("p", `Registrado: ${timestamp(movement.recordedAt)}`, "text-sm text-ha-secondary"),
        );
        row.append(
          technicalDetails([
            ["Referencia del movimiento", movement.id],
            ["Orden del movimiento", movement.sequence],
            ["Referencia del autor", movement.actor.userId],
            [
              "Origen del registro",
              movement.actor.type === "integration" ? "Integración" : "Usuario",
            ],
            ["Comando", movement.lastReceipt.commandId],
            ["Revisión", movement.lastReceipt.version],
            ["Referencia de origen", movement.sourceLocationId ?? "Entrada"],
            ...movement.destinations.map((destination): [string, string] => [
              "Referencia de destino",
              destination.locationId,
            ]),
          ]),
        );
        if (movement.sourceLocationId !== null)
          row.append(
            Object.assign(
              button("Corregir", () =>
                this.run(() => this.editMovement(history.lotId, movement.id, reload)),
              ),
              { id: `movement-${movement.id}` },
            ),
          );
        list.append(row);
      }
      count += size;
      details.dataset.count = String(count);
      more.hidden = count >= ordered.length;
      this.body.scrollTop = scroll;
    };
    append(visible);
    details.append(list, more);
    container.append(details);
  }
  private async editMovement(lotId: string, movementId: string, reload: () => Promise<void>) {
    const history = await this.api.getMovementHistory(lotId);
    const movement = history.operations.find((m) => m.id === movementId && !m.annulled);
    if (!movement || movement.sourceLocationId === null)
      throw new Error("Movimiento no disponible.");
    requireCorrectionProvenance(movement);
    const { dialog, form } = this.dialog("Corregir movimiento");
    // The movement editor owns its form; avoid nesting forms in the dialog.
    const content = el("div", "", "grid gap-4");
    form.replaceWith(content);
    const date = field("Fecha", "date", movement.occurredOn);
    const fields = el("div", "", "grid gap-4");
    content.append(
      el(
        "p",
        `Lote ${this.lots.find((lot) => lot.id === lotId)?.code ?? this.snapshot?.lotCodes[lotId] ?? "sin código disponible"} · ${calendarDate(movement.occurredOn)}`,
        "font-semibold",
      ),
      date.wrapper,
      fields,
    );
    let command: ReviewedCommand<CreateMovement | CorrectMovement, CommandReceipt> | undefined;
    let reviewedDate: string | undefined;
    const load = async () => {
      command?.assertEditable();
      if (!date.input.value) {
        command = undefined;
        reviewedDate = undefined;
        fields.replaceChildren();
        dialog.querySelector("[data-dialog-actions]")!.replaceChildren();
        return;
      }
      let options: MovementOptions;
      try {
        options = await this.api.getMovementOptions({
          lot_id: lotId,
          occurred_on: date.input.value,
          correcting: movementId,
        });
        // Never combine a fresh stock revision with an older edit draft.
        const fresh = await this.api.getMovementHistory(lotId);
        if (JSON.stringify(fresh.operations) !== JSON.stringify(history.operations))
          throw new Error("El lote ha cambiado. Cierra y vuelve a corregir.");
      } catch (error) {
        if (reviewedDate !== undefined) date.input.value = reviewedDate;
        else
          dialog
            .querySelector("[data-dialog-actions]")!
            .replaceChildren(button("Reintentar", () => this.run(load)));
        throw error;
      }
      fields.replaceChildren();
      dialog.querySelector("[data-dialog-actions]")!.replaceChildren();
      command = this.renderMovement(
        fields,
        options,
        date.input.value,
        movement,
        async () => {
          dialog.close();
          await reload();
          this.shadowRoot!.getElementById(`movement-${movementId}`)?.focus({ preventScroll: true });
        },
        load,
      );
      reviewedDate = date.input.value;
    };
    date.input.onchange = () => void this.run(load);
    try {
      await load();
      dialog.showModal();
    } catch (error) {
      dialog.remove();
      throw error;
    }
  }
  private renderMovement(
    container: HTMLElement,
    options: MovementOptions,
    occurredOn: string,
    editing: Movement | undefined,
    saved: () => Promise<void>,
    review: () => Promise<void>,
  ) {
    const command = new ReviewedCommand<CreateMovement | CorrectMovement, CommandReceipt>(
      options.expectedRevision,
    );
    const name = (id: string) => locationName(this.snapshot?.locations ?? [], id);
    const sourceIds = [
      ...new Set(
        options.portions
          .filter(
            (p) =>
              p.remaining > 0 &&
              this.snapshot?.locations.some(
                (location) => location.id === p.locationId && location.kind !== "terminal",
              ),
          )
          .map((p) => p.locationId),
      ),
    ];
    if (!sourceIds.length) {
      container.append(el("p", "Sin existencias."));
      return command;
    }
    const source = select(
      "Origen",
      sourceIds.map((id) => ({ value: id, label: name(id) })),
      editing?.sourceLocationId ?? "",
    );
    const content = el("div", "", "grid gap-4");
    container.append(source.wrapper, content);
    const notes = notesField(editing?.notes ?? "");
    const reason = editing ? field("Motivo de la corrección") : undefined;
    if (reason) {
      reason.input.maxLength = 2000;
      reason.input.oninput = () =>
        reason.input.setCustomValidity(reason.input.value.trim() ? "" : "Indica un motivo.");
    }
    const renderSource = () => {
      command.assertEditable();
      content.replaceChildren();
      const actions =
        container.closest("dialog")?.querySelector<HTMLElement>("[data-dialog-actions]") ??
        this.actions;
      actions.replaceChildren();
      if (!source.input.value) return;
      const portions = options.portions.filter(
        (p) => p.locationId === source.input.value && p.remaining > 0,
      );
      const available = portions.reduce((sum, p) => sum + p.remaining, 0);
      const seed = editing?.sourceLocationId === source.input.value ? editing : undefined;
      const mode = select(
        "Tipo",
        [
          { value: "full", label: "Completo" },
          { value: "split", label: "Parcial / reparto" },
        ],
        editing ? "split" : "full",
      );
      const form = el("form", "", "grid gap-4");
      const rows = el("div", "", "grid gap-4");
      const summary = el("p");
      const mixing = field("Mezcla física", "checkbox", "", false);
      mixing.input.checked = editing?.mixSources ?? false;
      const destinations: {
        node: HTMLElement;
        location: HTMLSelectElement;
        amount: HTMLInputElement;
        sources: Map<string, HTMLInputElement>;
      }[] = [];
      const updateSummary = () => {
        const total = destinations.reduce((sum, d) => sum + Number(d.amount.value), 0);
        summary.textContent = `Salida: ${pieces(total)} · Restante: ${pieces(available - total)}`;
      };
      const add = (initial?: Destination) => {
        const node = el("div", "", "grid min-w-0 gap-3 border border-solid border-ha-border p-3");
        const target = select(
          "Destino",
          (this.snapshot?.locations ?? [])
            .filter((l) => !l.archived && l.id !== source.input.value)
            .map((l) => ({ value: l.id, label: l.name })),
          initial?.locationId,
        );
        const amount = field(
          "Cantidad",
          "number",
          initial ? String(initial.quantity) : mode.input.value === "full" ? String(available) : "",
        );
        amount.input.min = "1";
        amount.input.max = String(available);
        amount.input.step = "1";
        amount.input.readOnly = mode.input.value === "full";
        const sources = new Map<string, HTMLInputElement>();
        node.append(target.wrapper, amount.wrapper);
        if (mode.input.value === "split" && !mixing.input.checked) {
          node.append(el("p", "Procedencia", "text-sm text-ha-secondary"));
          for (const portion of portions) {
            const f = field(
              `Partida ${portion.sequence} · ${timestamp(portion.occurredAt)} · ${portion.precision === "mixed" ? "Procedencia mezclada" : "Procedencia identificada"} · ${pieces(portion.remaining)} disponibles`,
              "number",
              String(
                initial?.contributions?.find((p) => p.portionId === portion.id)?.quantity ?? 0,
              ),
            );
            f.input.min = "0";
            f.input.max = String(portion.remaining);
            f.input.step = "1";
            sources.set(portion.id, f.input);
            node.append(f.wrapper);
          }
        }
        const row = { node, location: target.input, amount: amount.input, sources };
        destinations.push(row);
        if (mode.input.value !== "full")
          node.append(
            button("Quitar", () => {
              destinations.splice(destinations.indexOf(row), 1);
              node.remove();
              updateSummary();
            }),
          );
        amount.input.oninput = updateSummary;
        rows.append(node);
        updateSummary();
      };
      const addButton = button("Añadir destino", () => {
        const scroll = this.body.scrollTop;
        add();
        this.body.scrollTop = scroll;
        destinations.at(-1)?.location.focus({ preventScroll: true });
        const destination = destinations.at(-1);
        if (destination) revealField(destination.node);
      });
      addButton.hidden = true;
      const reset = () => {
        command.assertEditable();
        destinations.length = 0;
        rows.replaceChildren();
        addButton.hidden = mode.input.value === "full";
        mixing.wrapper.hidden = mode.input.value === "full";
        add();
      };
      mode.input.onchange = () => void this.run(async () => reset());
      mixing.input.onchange = () => void this.run(async () => reset());
      const submit = button(editing ? "Guardar" : "Registrar", () => {});
      submit.type = "submit";
      form.append(mode.wrapper, mixing.wrapper, rows, addButton, summary);
      form.append(notes.wrapper);
      if (reason) form.append(reason.wrapper);
      content.append(form);
      this.dockSubmit(form, submit);
      actions.append(
        button("Actualizar revisión", () =>
          this.run(async () => {
            command.assertEditable();
            await review();
          }),
        ),
      );
      if (seed) {
        addButton.hidden = false;
        for (const destination of seed.destinations) add(destination);
      } else reset();
      form.onsubmit = (event) => {
        event.preventDefault();
        if (reason && !command.uncertain) {
          reason.input.setCustomValidity(reason.input.value.trim() ? "" : "Indica un motivo.");
          if (!form.reportValidity()) return;
        }
        const payload: CreateMovement | CorrectMovement = {
          lot_id: options.lotId,
          occurred_on: occurredOn,
          source_location_id: source.input.value,
          mix_sources: mixing.input.checked && mode.input.value === "split",
          notes: notes.input.value.trim(),
          ...(editing && reason
            ? { movement_id: editing.id, reason: reason.input.value.trim() }
            : {}),
          destinations: destinations.map((d) => ({
            locationId: d.location.value,
            quantity: Number(d.amount.value),
            ...(d.sources.size
              ? {
                  contributions: [...d.sources]
                    .filter(([, input]) => Number(input.value) > 0)
                    .map(([portionId, input]) => ({ portionId, quantity: Number(input.value) })),
                }
              : {}),
          })),
        };
        void this.run(async () => {
          try {
            await command.send(payload, ({ payload, ...envelope }) =>
              "movement_id" in payload
                ? this.api.correctMovement({ ...envelope, ...payload })
                : this.api.createMovement({ ...envelope, ...payload }),
            );
          } finally {
            this.freeze(container.closest("dialog") ?? this.shadowRoot!, command.uncertain);
          }
          // Once acknowledged, only retry the read, never another write.
          container.replaceChildren(el("p", "Registrado", "font-semibold"));
          actions.replaceChildren(
            button("Actualizar", () => this.run(() => this.afterAccepted(saved))),
          );
          await this.afterAccepted(saved);
        });
      };
    };
    source.input.onchange = () => void this.run(async () => renderSource());
    if (editing) renderSource();
    return command;
  }
}

class CardEditor extends HTMLElement {
  private config: Config = { type: "" };
  private ha?: Hass;
  private entries: Entry[] = [];
  private snapshot?: Snapshot;
  private loading = false;
  private loaded = false;
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
  }
  setConfig(config: Config) {
    const changed = this.config.entry_id !== config.entry_id;
    this.config = { ...config };
    if (changed) this.loaded = false;
    this.render();
    void this.load();
  }
  set hass(hass: Hass) {
    this.ha = hass;
    syncTheme(this, hass);
    void this.load();
  }
  private async load() {
    if (!this.ha || this.loading || this.loaded) return;
    this.loading = true;
    const entryId = this.config.entry_id;
    try {
      this.entries = await entries(this.ha);
      const snapshot = entryId ? await new NativeClient(this.ha, entryId).getSnapshot() : undefined;
      if (entryId !== this.config.entry_id) return;
      this.snapshot = snapshot;
      this.loaded = true;
      this.render();
    } catch (error) {
      this.render();
      this.shadowRoot!.append(
        el(
          "p",
          String((error as { message?: string }).message ?? error),
          "p-3 text-ha-text bg-ha-surface",
        ),
      );
    } finally {
      this.loading = false;
      if (entryId !== this.config.entry_id) void this.load();
    }
  }
  private change(key: keyof Config, value: string) {
    this.config = { ...this.config, [key]: value };
    if (key === "entry_id") {
      delete this.config.location_id;
      this.snapshot = undefined;
      this.loaded = false;
      void this.load();
    }
    this.dispatchEvent(
      new CustomEvent("config-changed", {
        detail: { config: this.config },
        bubbles: true,
        composed: true,
      }),
    );
  }
  private render() {
    styleRoot(this.shadowRoot!);
    const form = el("div", "", "grid gap-4 bg-ha-surface p-4 text-ha-text");
    const title = field("Título (opcional)", "text", this.config.title ?? "", false);
    title.input.onchange = () => this.change("title", title.input.value);
    const entry = select(
      "Conexión",
      this.entries.map((e) => ({
        value: e.id,
        label: `${e.title}${e.ready ? "" : " · sin conexión"}`,
      })),
      this.config.entry_id,
    );
    entry.input.onchange = () => this.change("entry_id", entry.input.value);
    form.append(title.wrapper, entry.wrapper);
    if (this.config.type === "custom:registros-camera-card") {
      const camera = select(
        "Cámara",
        (this.snapshot?.locations ?? [])
          .filter((l) => !l.archived && l.kind !== "terminal")
          .map((l) => ({ value: l.id, label: l.name })),
        this.config.location_id,
      );
      camera.input.onchange = () => this.change("location_id", camera.input.value);
      form.append(camera.wrapper);
      for (const [key, label, deviceClass] of [
        ["temperature_entity", "Temperatura (opcional)", "temperature"],
        ["humidity_entity", "Humedad (opcional)"],
      ] as const) {
        const items = Object.entries(this.ha?.states ?? {})
          .filter(
            ([id, state]) =>
              id.startsWith("sensor.") &&
              state.attributes.device_class === (deviceClass ?? "humidity"),
          )
          .map(([id, state]) => ({
            value: id,
            label: sensorName(String(state.attributes.friendly_name ?? id)),
          }));
        const sensor = select(label, items, this.config[key], false);
        sensor.input.onchange = () => this.change(key, sensor.input.value);
        form.append(sensor.wrapper);
      }
    }
    this.shadowRoot!.append(form);
  }
}

customElements.define("registros-camaras-editor", CardEditor);
customElements.define("registros-camera-card", CameraCard);
customElements.define("registros-lot-card", LotCard);
customElements.define("registros-movement-card", MovementCard);
const registry = window as unknown as {
  customCards: { type: string; name: string; description: string; preview: boolean }[];
};
registry.customCards ??= [];
registry.customCards.push(
  {
    type: "registros-camera-card",
    name: "Registros Cámaras · Cámara",
    description: "",
    preview: false,
  },
  {
    type: "registros-lot-card",
    name: "Registros Cámaras · Nuevo lote",
    description: "",
    preview: false,
  },
  {
    type: "registros-movement-card",
    name: "Registros Cámaras · Nuevo movimiento",
    description: "",
    preview: false,
  },
);
