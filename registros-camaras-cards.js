// src/style.css?inline
var e = class extends Error {}, t = class {
	submitted;
	outcome = "new";
	result;
	revision;
	constructor(e) {
		this.revision = e;
	}
	get uncertain() {
		return this.outcome === "uncertain";
	}
	get accepted() {
		return this.outcome === "accepted";
	}
	assertEditable() {
		if (this.uncertain) throw Error("Resultado incierto: reintenta el envío para recuperar el recibo original.");
	}
	review(e) {
		if (this.assertEditable(), this.accepted) throw Error("Comando aceptado. Inicia una nueva operación.");
		this.revision = e, this.submitted = void 0, this.outcome = "new";
	}
	async send(t, n) {
		if (this.accepted) return this.result;
		if (this.outcome === "rejected") throw Error("Actualiza la revisión y revisa los datos antes de volver a enviar.");
		this.submitted ??= {
			payload: structuredClone(t),
			expected_revision: this.revision,
			command_id: crypto.randomUUID()
		};
		let r = this.uncertain;
		this.outcome = "uncertain";
		try {
			return this.result = await n(structuredClone(this.submitted)), this.outcome = "accepted", this.result;
		} catch (t) {
			if (t instanceof e) {
				if (!r) this.outcome = "rejected";
				else throw Error(`Resultado todavía incierto. Vuelve a enviar este formulario para reintentar el comando original, sin cambiar sus datos. Último intento: ${t.message}`, { cause: t });
			}
			throw t;
		}
	}
};
// src/client.ts
async function n(e) {
	return (await e.callWS({
		type: "config_entries/get",
		domain: "registros_camaras"
	})).map((e) => ({
		id: e.entry_id,
		title: e.title,
		ready: e.state === "loaded"
	}));
}
var r = class {
	hass;
	entry;
	verifyContext;
	constructor(e, t, n = () => {}) {
		this.hass = e, this.entry = t, this.verifyContext = n;
	}
	async call(e, t = {}) {
		let n = await this.hass.callWS({
			type: "call_service",
			domain: "registros_camaras",
			service: e,
			service_data: {
				config_entry_id: this.entry,
				...t
			},
			return_response: !0
		});
		return this.verifyContext(), n.response;
	}
	async command(t, n) {
		let r = await this.call(t, n).catch((t) => {
			throw typeof t == "object" && t && "code" in t && t.code === "service_validation_error" && "message" in t && typeof t.message == "string" ? new e(t.message, { cause: t }) : t;
		});
		if (r?.commandId !== n.command_id || typeof r.commandId != "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(r.commandId) || typeof r.stream != "string" || r.stream.length === 0 || !Number.isSafeInteger(r.version) || r.version < 1 || typeof r.eventId != "string" || r.eventId.length === 0 || r.eventId.length > 1e3) throw Error("Recibo no confirmado: reintenta para recuperar el resultado original.");
		return r;
	}
	async getSnapshot() {
		let e = await this.call("get_snapshot");
		if (e.apiVersion !== 1 || e.status !== "ready") throw Error("El centro está sincronizando. Actualiza en unos segundos.");
		return e;
	}
	getLots(e = {}) {
		return this.call("get_lots", e);
	}
	getMovementOptions(e) {
		return this.call("get_movement_options", e);
	}
	async getMovementHistory(e) {
		let t = await this.call("get_movement_history", { lot_id: e });
		if (t.status !== "projected") throw Error("El historial está sincronizando.");
		return t.data;
	}
	confirmProposal(e) {
		return this.command("confirm_proposal", e);
	}
	finishManual(e) {
		return this.command("finish_manual", e);
	}
	scheduleManual(e) {
		return this.command("schedule_manual", e);
	}
	replaceManual(e) {
		return this.command("replace_manual", e);
	}
	createLot(e) {
		return this.command("create_lot", e);
	}
	createMovement(e) {
		return this.command("create_movement", e);
	}
	correctMovement(e) {
		return this.command("correct_movement", e);
	}
}, i = (e, t) => t === null ? "Entrada" : e.find((e) => e.id === t)?.name ?? "Ubicación no disponible", a = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 20 }), o = (e) => a.format(e), s = (e) => `${o(e)} ${e === 1 ? "pieza" : "piezas"}`;
function c(e) {
	let t = /^(\d{4})-(\d{2})-(\d{2})$/.exec(e);
	return t ? `${t[3]}/${t[2]}/${t[1]}` : e;
}
function l(e) {
	let t = new Date(e);
	return Number.isFinite(t.getTime()) ? `${new Intl.DateTimeFormat("es-ES", {
		timeZone: "Europe/Madrid",
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit"
	}).format(t)} (Madrid)` : "Fecha no disponible";
}
function u(e) {
	if (!e.startsWith("sensor.")) return e;
	let t = e.slice(7);
	return `${t.endsWith("_temperature") ? "Temperatura" : t.endsWith("_humidity") ? "Humedad" : "Sensor"} · ${t.replace(/_(temperature|humidity)$/, "").replace(/^camara_/, "Cámara ").replace(/^secadero_/, "Secadero ").replaceAll("_", " ")}`;
}
var d = (e) => e.sourceLocationId !== null && e.lastReceipt.commandId !== e.id;
function f(e) {
	if (!e.mixSources && e.destinations.some((e) => !e.contributions?.length || e.contributions.reduce((e, t) => e + t.quantity, 0) !== e.quantity)) throw Error("El movimiento no contiene las procedencias necesarias para corregirlo.");
}
// src/cards.ts
var p = "w-full min-w-0 border border-solid border-ha-control-border bg-ha-input px-3 py-2 text-ha-text focus:outline-2 focus:outline-ha-text disabled:opacity-50", m = "border border-solid border-ha-control-border bg-ha-button px-3 py-2 text-ha-text hover:bg-ha-hover focus:outline-2 focus:outline-ha-text disabled:opacity-50 disabled:cursor-not-allowed", h = () => {
	let e = /* @__PURE__ */ new Date();
	return (/* @__PURE__ */ new Date(e.getTime() - e.getTimezoneOffset() * 6e4)).toISOString().slice(0, 16);
}, g = (e) => {
	let t = new Date(e);
	return (/* @__PURE__ */ new Date(t.getTime() - t.getTimezoneOffset() * 6e4)).toISOString().slice(0, 16);
}, _ = (e) => e ? `${o(e.temperature.min)}–${o(e.temperature.max)} °C · ${o(e.humidity.min)}–${o(e.humidity.max)} %` : "Sin consigna";
function v(e, t = "", n = "") {
	let r = document.createElement(e);
	return r.textContent = t, r.className = n, r;
}
function y(e, t) {
	let n = v("button", e, m);
	return n.type = "button", n.onclick = () => void t(), n;
}
function b(e) {
	let t = v("details", "", "text-sm text-ha-secondary");
	t.dataset.technical = "", t.append(v("summary", "Detalles técnicos", "cursor-pointer"));
	let n = v("dl", "", "mt-2 grid gap-1 break-words");
	for (let [t, r] of e) n.append(v("dt", t), v("dd", String(r)));
	return t.append(n), t;
}
function x(e, t = "text", n = "", r = !0) {
	let i = v("label", "", "grid min-w-0 gap-1.5 text-sm");
	i.append(v("span", e));
	let a = v("input", "", p);
	return a.type = t, a.value = n, a.required = r, i.append(a), {
		wrapper: i,
		input: a
	};
}
function S(e) {
	let t = v("label", "", "grid min-w-0 gap-1.5 text-sm"), n = v("textarea", "", p);
	return n.value = e, n.rows = 2, n.maxLength = 2e3, t.append(v("span", "Notas"), n), {
		wrapper: t,
		input: n
	};
}
function C(e, t, n = "", r = !0) {
	let i = v("label", "", "grid min-w-0 gap-1.5 text-sm");
	i.append(v("span", e));
	let a = v("select", "", p);
	a.required = r;
	let o = v("option", "Selecciona…");
	o.value = "", a.append(o);
	for (let e of t) {
		let t = v("option", e.label);
		t.value = e.value, a.append(t);
	}
	return a.value = n, i.append(a), {
		wrapper: i,
		input: a
	};
}
function w() {
	let e = v("output", "", "block empty:hidden text-sm text-ha-secondary whitespace-pre-wrap");
	return e.dataset.status = "", e.setAttribute("aria-live", "polite"), e;
}
function T(e) {
	let t = v("style");
	t.textContent = "/*! tailwindcss v4.3.5 | MIT License | https://tailwindcss.com */\n@layer properties{@supports (((-webkit-hyphens:none)) and (not (margin-trim:block))) or ((-moz-orient:inline) and (not (color:rgb(from red r g b)))){*,:before,:after{--tw-pan-x:initial;--tw-pan-y:initial;--tw-pinch-zoom:initial;--tw-border-style:solid;--tw-font-weight:initial;--tw-outline-style:solid}::backdrop{--tw-pan-x:initial;--tw-pan-y:initial;--tw-pinch-zoom:initial;--tw-border-style:solid;--tw-font-weight:initial;--tw-outline-style:solid}}}@layer theme{:root,:host{--font-sans:-apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, \"Helvetica Neue\", \"Noto Sans\", Arial, sans-serif, \"Apple Color Emoji\", \"Segoe UI Emoji\", \"Segoe UI Symbol\", \"Noto Color Emoji\";--font-mono:ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, \"Liberation Mono\", \"Courier New\", monospace;--color-black:#000;--spacing:.25rem;--text-sm:.875rem;--text-sm--line-height:calc(1.25 / .875);--text-lg:1.125rem;--text-lg--line-height:calc(1.75 / 1.125);--text-xl:1.25rem;--text-xl--line-height:calc(1.75 / 1.25);--font-weight-semibold:600;--default-font-family:var(--font-sans);--default-mono-font-family:var(--font-mono)}}@layer base{*,:after,:before{box-sizing:border-box;border:0 solid;margin:0;padding:0}::backdrop{box-sizing:border-box;border:0 solid;margin:0;padding:0}::file-selector-button{box-sizing:border-box;border:0 solid;margin:0;padding:0}html,:host{-webkit-text-size-adjust:100%;tab-size:4;line-height:1.5;font-family:var(--default-font-family,-apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, \"Helvetica Neue\", \"Noto Sans\", Arial, sans-serif, \"Apple Color Emoji\", \"Segoe UI Emoji\", \"Segoe UI Symbol\", \"Noto Color Emoji\");font-feature-settings:var(--default-font-feature-settings,normal);font-variation-settings:var(--default-font-variation-settings,normal);-webkit-tap-highlight-color:transparent}hr{height:0;color:inherit;border-top-width:1px}abbr:where([title]){-webkit-text-decoration:underline dotted;text-decoration:underline dotted}h1,h2,h3,h4,h5,h6{font-size:inherit;font-weight:inherit}a{color:inherit;-webkit-text-decoration:inherit;-webkit-text-decoration:inherit;-webkit-text-decoration:inherit;-webkit-text-decoration:inherit;text-decoration:inherit}b,strong{font-weight:bolder}code,kbd,samp,pre{font-family:var(--default-mono-font-family,ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, \"Liberation Mono\", \"Courier New\", monospace);font-feature-settings:var(--default-mono-font-feature-settings,normal);font-variation-settings:var(--default-mono-font-variation-settings,normal);font-size:1em}small{font-size:80%}sub,sup{vertical-align:baseline;font-size:75%;line-height:0;position:relative}sub{bottom:-.25em}sup{top:-.5em}table{text-indent:0;border-color:inherit;border-collapse:collapse}:-moz-focusring:where(:not(iframe)){outline:auto}progress{vertical-align:baseline}summary{display:list-item}ol,ul,menu{list-style:none}img,svg,video,canvas,audio,iframe,embed,object{vertical-align:middle;display:block}img,video{max-width:100%;height:auto}button,input,select,optgroup,textarea{font:inherit;font-feature-settings:inherit;font-variation-settings:inherit;letter-spacing:inherit;color:inherit;opacity:1;background-color:#0000;border-radius:0}::file-selector-button{font:inherit;font-feature-settings:inherit;font-variation-settings:inherit;letter-spacing:inherit;color:inherit;opacity:1;background-color:#0000;border-radius:0}:where(select:is([multiple],[size])) optgroup{font-weight:bolder}:where(select:is([multiple],[size])) optgroup option{padding-inline-start:20px}::file-selector-button{margin-inline-end:4px}::placeholder{opacity:1}@supports (not ((-webkit-appearance:-apple-pay-button))) or (contain-intrinsic-size:1px){::placeholder{color:currentColor}@supports (color:color-mix(in lab, red, red)){::placeholder{color:color-mix(in oklab, currentcolor 50%, transparent)}}}textarea{resize:vertical}::-webkit-search-decoration{-webkit-appearance:none}::-webkit-date-and-time-value{min-height:1lh;text-align:inherit}::-webkit-datetime-edit{display:inline-flex}::-webkit-datetime-edit-fields-wrapper{padding:0}::-webkit-datetime-edit{padding-block:0}::-webkit-datetime-edit-year-field{padding-block:0}::-webkit-datetime-edit-month-field{padding-block:0}::-webkit-datetime-edit-day-field{padding-block:0}::-webkit-datetime-edit-hour-field{padding-block:0}::-webkit-datetime-edit-minute-field{padding-block:0}::-webkit-datetime-edit-second-field{padding-block:0}::-webkit-datetime-edit-millisecond-field{padding-block:0}::-webkit-datetime-edit-meridiem-field{padding-block:0}::-webkit-calendar-picker-indicator{line-height:1}:-moz-ui-invalid{box-shadow:none}button,input:where([type=button],[type=reset],[type=submit]){appearance:button}::file-selector-button{appearance:button}::-webkit-inner-spin-button{height:auto}::-webkit-outer-spin-button{height:auto}[hidden]:where(:not([hidden=until-found])){display:none!important}}@layer components;@layer utilities{.fixed{position:fixed}.inset-x-0{inset-inline:0}.top-\\[var\\(--rc-dialog-center\\,50dvh\\)\\]{top:var(--rc-dialog-center,50dvh)}.bottom-auto{bottom:auto}.m-0{margin:0}.mx-auto{margin-inline:auto}.mt-2{margin-top:calc(var(--spacing) * 2)}.mt-3{margin-top:calc(var(--spacing) * 3)}.block{display:block}.flex{display:flex}.grid{display:grid}.max-h-\\[var\\(--rc-card-height\\,calc\\(100dvh-6rem\\)\\)\\]{max-height:var(--rc-card-height,calc(100dvh - 6rem))}.max-h-\\[var\\(--rc-dialog-height\\,calc\\(100dvh-1\\.5rem\\)\\)\\]{max-height:var(--rc-dialog-height,calc(100dvh - 1.5rem))}.min-h-0{min-height:0}.w-\\[min\\(36rem\\,calc\\(100vw-1\\.5rem\\)\\)\\]{width:min(36rem,100vw - 1.5rem)}.w-full{width:100%}.min-w-0{min-width:0}.shrink-0{flex-shrink:0}.\\[transform\\:translateY\\(-50\\%\\)\\]{transform:translateY(-50%)}.cursor-pointer{cursor:pointer}.touch-pan-y{--tw-pan-y:pan-y;touch-action:var(--tw-pan-x, ) var(--tw-pan-y, ) var(--tw-pinch-zoom, )}.\\[scrollbar-width\\:thin\\]{scrollbar-width:thin}.\\[scrollbar-gutter\\:stable\\]{scrollbar-gutter:stable}.grid-cols-2{grid-template-columns:repeat(2,minmax(0,1fr))}.flex-col{flex-direction:column}.flex-wrap{flex-wrap:wrap}.content-start{align-content:flex-start}.items-center{align-items:center}.justify-end{justify-content:flex-end}.gap-1{gap:var(--spacing)}.gap-1\\.5{gap:calc(var(--spacing) * 1.5)}.gap-2{gap:calc(var(--spacing) * 2)}.gap-3{gap:calc(var(--spacing) * 3)}.gap-4{gap:calc(var(--spacing) * 4)}.overflow-hidden{overflow:hidden}.overflow-y-auto{overflow-y:auto}.overscroll-contain{overscroll-behavior:contain}.border{border-style:var(--tw-border-style);border-width:1px}.border-t{border-top-style:var(--tw-border-style);border-top-width:1px}.border-b{border-bottom-style:var(--tw-border-style);border-bottom-width:1px}.border-solid{--tw-border-style:solid;border-style:solid}.border-ha-border{border-color:var(--ha-card-border-color,var(--divider-color,#e0e0e0))}.border-ha-control-border{border-color:var(--secondary-text-color,#727272)}.bg-ha-button{background-color:var(--secondary-background-color,#f5f5f5)}.bg-ha-input{background-color:var(--input-fill-color,var(--secondary-background-color,#f5f5f5))}.bg-ha-surface{background-color:var(--ha-card-background,var(--card-background-color,#fff))}.p-0{padding:0}.p-3{padding:calc(var(--spacing) * 3)}.p-4{padding:calc(var(--spacing) * 4)}.px-3{padding-inline:calc(var(--spacing) * 3)}.py-2{padding-block:calc(var(--spacing) * 2)}.pt-3{padding-top:calc(var(--spacing) * 3)}.\\[padding-bottom\\:max\\(0\\.75rem\\,env\\(safe-area-inset-bottom\\)\\)\\]{padding-bottom:max(.75rem, env(safe-area-inset-bottom))}.text-lg{font-size:var(--text-lg);line-height:var(--tw-leading,var(--text-lg--line-height))}.text-sm{font-size:var(--text-sm);line-height:var(--tw-leading,var(--text-sm--line-height))}.text-xl{font-size:var(--text-xl);line-height:var(--tw-leading,var(--text-xl--line-height))}.font-semibold{--tw-font-weight:var(--font-weight-semibold);font-weight:var(--font-weight-semibold)}.break-words{overflow-wrap:break-word}.whitespace-pre-wrap{white-space:pre-wrap}.text-ha-secondary{color:var(--secondary-text-color,#727272)}.text-ha-text{color:var(--primary-text-color,#212121)}.\\[--ha-card-border-radius\\:0px\\]{--ha-card-border-radius:0px}.\\[--ha-card-border-width\\:0px\\]{--ha-card-border-width:0px}.\\[overflow-anchor\\:none\\]{overflow-anchor:none}.backdrop\\:bg-black\\/70::backdrop{background-color:#000000b3}@supports (color:color-mix(in lab, red, red)){.backdrop\\:bg-black\\/70::backdrop{background-color:color-mix(in oklab, var(--color-black) 70%, transparent)}}.open\\:flex:is([open],:popover-open,:open){display:flex}.open\\:flex-col:is([open],:popover-open,:open){flex-direction:column}.empty\\:hidden:empty{display:none}@media (hover:hover){.hover\\:bg-ha-hover:hover{background-color:var(--primary-text-color,#212121)}@supports (color:color-mix(in lab, red, red)){.hover\\:bg-ha-hover:hover{background-color:color-mix(in srgb, var(--primary-text-color,#212121) 12%, var(--ha-card-background,var(--card-background-color,#fff)))}}}.focus\\:outline-2:focus{outline-style:var(--tw-outline-style);outline-width:2px}.focus\\:outline-ha-text:focus{outline-color:var(--primary-text-color,#212121)}.disabled\\:cursor-not-allowed:disabled{cursor:not-allowed}.disabled\\:opacity-50:disabled{opacity:.5}:is(.\\[\\&\\:not\\(\\:has\\(\\:not\\(\\[hidden\\]\\)\\)\\)\\]\\:hidden:not(:has(:not([hidden]))),.\\[\\&\\:not\\(\\:has\\(button\\)\\)\\:not\\(\\:has\\(output\\:not\\(\\:empty\\)\\)\\)\\]\\:hidden:not(:has(button)):not(:has(output:not(:empty)))){display:none}}:host{min-height:0;display:block}@property --tw-pan-x{syntax:\"*\";inherits:false}@property --tw-pan-y{syntax:\"*\";inherits:false}@property --tw-pinch-zoom{syntax:\"*\";inherits:false}@property --tw-border-style{syntax:\"*\";inherits:false;initial-value:solid}@property --tw-font-weight{syntax:\"*\";inherits:false}@property --tw-outline-style{syntax:\"*\";inherits:false;initial-value:solid}", e.replaceChildren(t);
}
function E(e) {
	let t = e.closest("[data-scroll-body]");
	if (!t) return;
	let n = t.getBoundingClientRect(), r = e.getBoundingClientRect();
	r.top < n.top || r.height > n.height ? t.scrollTop += r.top - n.top - 8 : r.bottom > n.bottom && (t.scrollTop += r.bottom - n.bottom + 8);
}
function D(e, t) {
	e.style.colorScheme = t.themes ? t.themes.darkMode ? "dark" : "light" : "inherit";
}
var O = class extends HTMLElement {
	config = { type: "" };
	ha;
	body = v("div");
	heading = v("h2");
	readings = v("div");
	actions = v("div");
	panel = v("div");
	layoutObserver;
	popupHost = null;
	layoutFrame = 0;
	actionOrigin = null;
	refreshing = !1;
	activity = 0;
	viewportChanged = () => {
		cancelAnimationFrame(this.layoutFrame), this.layoutFrame = requestAnimationFrame(() => this.updateViewportLayout());
	};
	snapshot;
	busy = !1;
	timer;
	initialized = !1;
	rendered = !1;
	generation = 0;
	constructor() {
		super(), this.attachShadow({ mode: "open" }), this.shadowRoot.addEventListener("keydown", (e) => {
			(e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) && e.stopPropagation();
		}), this.shadowRoot.addEventListener("focusin", this.viewportChanged), this.shadowRoot.addEventListener("invalid", (e) => {
			e.preventDefault();
			let t = e.target, n = t.form?.querySelector(":invalid") ?? t, r = t.parentElement?.querySelector("[data-field-error]") ?? v("span", "", "text-sm text-ha-text");
			r.dataset.fieldError = "", r.id ||= `error-${crypto.randomUUID()}`, r.textContent = t.validationMessage, t.parentElement?.append(r), t.setAttribute("aria-describedby", r.id), t.setAttribute("aria-invalid", "true"), this.message("Revisa los campos marcados."), requestAnimationFrame(() => {
				n.focus({ preventScroll: !0 }), E(n);
			});
		}, !0), this.shadowRoot.addEventListener("input", (e) => {
			let t = e.target;
			t.matches("input,select,textarea") && (t.removeAttribute("aria-invalid"), t.removeAttribute("aria-describedby"), t.parentElement?.querySelector("[data-field-error]")?.remove());
		});
	}
	setConfig(e) {
		this.config = { ...e }, this.initialized = !1, this.snapshot = void 0, this.rendered = !1, this.generation++, this.mount(), this.start();
	}
	set hass(e) {
		this.ha = e, D(this, e), this.start(), this.updateMeasurements();
	}
	connectedCallback() {
		window.addEventListener("resize", this.viewportChanged), window.visualViewport?.addEventListener("resize", this.viewportChanged), window.visualViewport?.addEventListener("scroll", this.viewportChanged), this.layoutObserver ??= new ResizeObserver(this.viewportChanged), this.layoutObserver.observe(this), this.start(), this.watch(), this.viewportChanged();
	}
	disconnectedCallback() {
		clearInterval(this.timer), this.timer = void 0, window.removeEventListener("resize", this.viewportChanged), window.visualViewport?.removeEventListener("resize", this.viewportChanged), window.visualViewport?.removeEventListener("scroll", this.viewportChanged), this.layoutObserver?.disconnect(), this.popupHost?.removeEventListener("transitionend", this.viewportChanged), this.popupHost = null, cancelAnimationFrame(this.layoutFrame);
	}
	getCardSize() {
		return 5;
	}
	static getConfigElement() {
		return document.createElement("registros-camaras-editor");
	}
	mount() {
		let e = this.shadowRoot;
		T(e);
		let t = v("ha-card", "", "block min-h-0 [--ha-card-border-radius:0px] [--ha-card-border-width:0px]"), n = v("div", "", "flex min-h-0 max-h-[var(--rc-card-height,calc(100dvh-6rem))] flex-col overflow-hidden bg-ha-surface text-ha-text border border-solid border-ha-control-border");
		this.panel = n, this.heading = v("h2", this.config.title || this.defaultTitle(), "text-xl font-semibold"), this.readings = v("div", "", "empty:hidden");
		let r = v("header", "", "grid shrink-0 gap-3 border-b border-solid border-ha-border bg-ha-surface p-4 [&:not(:has(:not([hidden])))]:hidden");
		r.append(this.heading, this.readings), this.body = this.scrollBody(), this.body.setAttribute("role", "region"), this.heading.id = `card-${crypto.randomUUID()}`, this.body.setAttribute("aria-labelledby", this.heading.id), this.actions = v("div", "", "flex flex-wrap justify-end gap-2 empty:hidden"), n.append(r, this.body, this.footer(this.actions)), t.append(n), e.append(t), this.viewportChanged();
	}
	scrollBody() {
		let e = v("div", "", "grid min-h-0 content-start gap-4 overflow-y-auto overscroll-contain touch-pan-y p-4 [scrollbar-gutter:stable] [scrollbar-width:thin] [overflow-anchor:none]");
		e.dataset.scrollBody = "", e.tabIndex = 0;
		for (let t of [
			"touchstart",
			"touchmove",
			"touchend",
			"touchcancel"
		]) e.addEventListener(t, (e) => e.stopPropagation(), { passive: !0 });
		return e;
	}
	footer(e, t) {
		let n = v("footer", "", "grid shrink-0 gap-2 border-t border-solid border-ha-border bg-ha-surface p-3 [padding-bottom:max(0.75rem,env(safe-area-inset-bottom))] [&:not(:has(button)):not(:has(output:not(:empty)))]:hidden"), r = v("div", "", "flex flex-wrap items-center justify-end gap-2");
		return t && r.append(t), r.append(e), n.append(w(), r), n;
	}
	dockSubmit(e, t) {
		e.id ||= `form-${crypto.randomUUID()}`, t.setAttribute("form", e.id), (e.closest("dialog")?.querySelector("[data-dialog-actions]") ?? this.actions).replaceChildren(t);
	}
	popup() {
		let e = this;
		for (; e;) {
			if (e.classList.contains("bubble-pop-up")) return e;
			e = e.parentElement ?? e.getRootNode().host;
		}
		return null;
	}
	updateViewportLayout() {
		if (!this.isConnected) return;
		let e = window.visualViewport, t = e?.height ?? window.innerHeight, n = e?.offsetTop ?? 0, r = this.popup();
		r !== this.popupHost && (this.popupHost?.removeEventListener("transitionend", this.viewportChanged), this.popupHost = r, r?.addEventListener("transitionend", this.viewportChanged)), r && (r.style.setProperty("--rc-viewport-height", `${t}px`), r.style.setProperty("--rc-viewport-top", `${n}px`));
		let i = t - 96;
		if (r) {
			let e = getComputedStyle(r), n = r.querySelector(".bubble-pop-up-container"), a = n ? getComputedStyle(n) : null, o = (e) => Number.parseFloat(e ?? "") || 0, s = r.querySelector(".bubble-header-container"), c = o(e.maxHeight) || t - 32;
			i = Math.min(t, c) - (s?.offsetHeight ?? 0) - o(e.paddingTop) - o(e.paddingBottom) - o(e.borderTopWidth) - o(e.borderBottomWidth) - o(e.rowGap) - o(a?.paddingTop) - o(a?.paddingBottom);
		}
		this.style.setProperty("--rc-card-height", `${Math.max(120, i)}px`), this.style.setProperty("--rc-dialog-height", `${Math.max(120, t - 24)}px`), this.style.setProperty("--rc-dialog-center", `${n + t / 2}px`), this.heading.hidden = !!r, this.readings.hidden = !this.readings.childElementCount;
		let a = this.shadowRoot.activeElement;
		a?.matches("input,select,textarea") && E(a);
	}
	watch() {
		this.timer ||= setInterval(() => {
			!this.busy && this.isConnected && !document.hidden && !this.shadowRoot.querySelector("dialog[open],[data-frozen=\"true\"]") && this.refresh(!0);
		}, 6e4);
	}
	start() {
		this.isConnected && this.ha && !this.initialized && !this.busy && (this.initialized = !0, this.mount(), clearInterval(this.timer), this.timer = void 0, this.config.entry_id ? (this.run(async () => {
			this.snapshot = await this.api.getSnapshot(), await this.render(), this.rendered = !0;
		}), this.watch()) : this.message("Conexión sin configurar."));
	}
	get api() {
		if (!this.ha || !this.config.entry_id) throw Error("Conexión sin configurar.");
		let e = this.generation;
		return new r(this.ha, this.config.entry_id, () => {
			if (e !== this.generation) throw Error("La configuración ha cambiado. Actualiza la tarjeta.");
		});
	}
	freeze(e, t) {
		e.querySelectorAll("input,select,textarea,button:not([type=\"submit\"])").forEach((e) => {
			e.dataset.frozen = String(t), t && (e.disabled = !0);
		});
	}
	async afterAccepted(e) {
		try {
			await e();
		} catch (t) {
			throw this.actions.replaceChildren(y("Actualizar", () => this.run(() => this.afterAccepted(e)))), Error(`Operación aceptada. No se pudo actualizar la vista: ${t instanceof Error ? t.message : String(t)}`);
		}
	}
	message(e) {
		(e ? this.shadowRoot.querySelector("dialog[open]") ?? this.panel : this.shadowRoot).querySelectorAll("[data-status]").forEach((t) => t.textContent = e);
	}
	async run(e) {
		if (this.busy) return;
		this.busy = !0, this.activity++;
		let t = this.shadowRoot.activeElement;
		this.actionOrigin = t, this.message("Procesando…");
		let n = [...this.shadowRoot.querySelectorAll("button,input,select,textarea")].map((e) => [e, e.disabled]);
		n.forEach(([e]) => e.disabled = !0);
		try {
			await e(), this.message("");
		} catch (e) {
			this.message(e instanceof Error ? e.message : String(e?.message || e));
		} finally {
			this.busy = !1, this.actionOrigin = null, n.forEach(([e, t]) => e.disabled = e.dataset.frozen === void 0 ? t : e.dataset.frozen === "true"), t?.isConnected && !this.shadowRoot.querySelector("dialog[open]") && t.focus({ preventScroll: !0 }), this.viewportChanged(), this.initialized || this.start();
		}
	}
	async refresh(e = !1) {
		if (!(e && this.shadowRoot.querySelector("[data-frozen=\"true\"]"))) {
			if (e && this.rendered) {
				if (this.refreshing) return;
				this.refreshing = !0;
				let e = this.generation, t = this.activity;
				try {
					let n = await this.api.getSnapshot();
					!this.busy && this.isConnected && e === this.generation && t === this.activity && !this.shadowRoot.querySelector("dialog[open]") && (this.snapshot = n, this.refreshed(), this.viewportChanged());
				} catch (n) {
					!this.busy && e === this.generation && t === this.activity && !this.shadowRoot.querySelector("dialog[open]") && this.message(String(n.message ?? n));
				} finally {
					this.refreshing = !1;
				}
			} else await this.run(async () => {
				this.snapshot = await this.api.getSnapshot(), this.rendered ? this.refreshed() : (await this.render(), this.rendered = !0);
			});
		}
	}
	refreshed() {}
	updateMeasurements() {}
	restoreDialogFocus(e) {
		let t = e?.id ? this.shadowRoot.getElementById(e.id) : e?.matches("button") ? [...this.actions.querySelectorAll("button")].find((t) => t.textContent === e.textContent && !t.disabled && !t.hidden) : void 0, n = e?.isConnected && !e.matches(":disabled") ? e : t ?? this.body;
		n.isConnected && n.focus({ preventScroll: !0 });
	}
	dialog(e) {
		let t = this.shadowRoot.activeElement ?? this.actionOrigin, n = v("dialog", "", "fixed inset-x-0 bottom-auto top-[var(--rc-dialog-center,50dvh)] m-0 mx-auto w-[min(36rem,calc(100vw-1.5rem))] max-h-[var(--rc-dialog-height,calc(100dvh-1.5rem))] [transform:translateY(-50%)] overflow-hidden border border-solid border-ha-control-border bg-ha-surface p-0 text-ha-text open:flex open:flex-col backdrop:bg-black/70"), r = v("h3", e, "shrink-0 border-b border-solid border-ha-border bg-ha-surface p-4 text-xl font-semibold");
		r.id = `dialog-${crypto.randomUUID()}`, n.setAttribute("aria-labelledby", r.id), n.append(r);
		let i = v("form", "", "grid gap-4"), a = this.scrollBody();
		a.setAttribute("role", "region"), a.setAttribute("aria-labelledby", r.id), a.append(i);
		let o = v("div", "", "flex flex-wrap gap-2");
		return o.dataset.dialogActions = "", n.append(a, this.footer(o, y("Cancelar", () => n.close()))), n.addEventListener("cancel", (e) => {
			(this.busy || n.querySelector("[data-frozen=\"true\"]")) && e.preventDefault();
		}), n.onclose = () => {
			n.remove(), this.restoreDialogFocus(t);
		}, this.shadowRoot.append(n), this.viewportChanged(), {
			dialog: n,
			form: i,
			restoreFocus: () => this.restoreDialogFocus(t)
		};
	}
}, k = class extends O {
	renderedCamera = "";
	static getStubConfig() {
		return { type: "custom:registros-camera-card" };
	}
	defaultTitle() {
		return "Cámara";
	}
	camera() {
		let e = this.snapshot?.locations.find((e) => e.id === this.config.location_id && !e.archived && e.kind !== "terminal");
		return e && this.snapshot ? {
			location: e,
			chamber: this.snapshot.chambers.find((t) => t.locationId === e.id),
			revision: this.snapshot.revision,
			monitor: this.snapshot.monitor
		} : void 0;
	}
	refreshed() {
		if (this.shadowRoot.querySelector("dialog") || JSON.stringify(this.camera()) === this.renderedCamera) return;
		let e = this.body.scrollTop, t = [...this.body.querySelectorAll("details[data-section]")].filter((e) => e.open).map((e) => e.dataset.section), n = this.shadowRoot.activeElement?.textContent;
		this.render();
		for (let e of this.body.querySelectorAll("details[data-section]")) e.open = t.includes(e.dataset.section);
		this.body.scrollTop = e, n && [...this.actions.querySelectorAll("button")].find((e) => e.textContent === n)?.focus({ preventScroll: !0 });
	}
	updateMeasurements() {
		let e = new Intl.NumberFormat(this.ha?.locale?.language, {
			maximumFractionDigits: 2,
			useGrouping: !1
		});
		for (let [t, n] of [["temperature", this.config.temperature_entity], ["humidity", this.config.humidity_entity]]) {
			let r = this.shadowRoot.querySelector(`[data-measurement="${t}"]`);
			if (r) {
				let i = n ? this.ha?.states[n] : void 0, a = i?.state.trim() ?? "", o = a ? Number(a) : NaN, s = t === "temperature" ? "°C" : "%", c = i?.attributes.unit_of_measurement;
				r.textContent = Number.isFinite(o) ? c === void 0 || c === s ? `${e.format(o)} ${s}` : "—" : a && !["unknown", "unavailable"].includes(a) ? a : "—";
			}
		}
	}
	render() {
		this.body.replaceChildren(), this.actions.replaceChildren(), this.readings.replaceChildren();
		let e = this.camera();
		if (this.renderedCamera = JSON.stringify(e), this.heading.textContent = this.config.title || e?.location.name || this.defaultTitle(), !e) {
			this.body.append(v("p", "Cámara sin configurar."));
			return;
		}
		let t = e.chamber, n = v("div", "", "grid grid-cols-2 gap-3");
		for (let [e, t] of [["temperature", "Temperatura"], ["humidity", "Humedad"]]) {
			let r = v("div"), i = v("p", "", "text-lg");
			i.dataset.measurement = e, r.append(v("p", t, "text-sm text-ha-secondary"), i), n.append(r);
		}
		this.readings.append(n), this.readings.hidden = !1, this.body.append(v("p", t?.effective ? `Consigna: ${_(t.effective)}` : "Sin consigna"));
		let r = e.monitor, i = {
			idle: "al día",
			reserve: "recogiendo",
			evaluate: "evaluando",
			ack: "confirmando"
		}, a = {
			conflict: "Conflicto de planes: los lotes tienen rangos incompatibles.",
			no_plan: "Hay lotes sin un plan asignado.",
			no_phase: "El plan no tiene una fase aplicable a esta cámara y fecha."
		}[t?.status ?? "empty"];
		if (a) {
			let e = v("p", a, "text-sm text-ha-secondary");
			e.setAttribute("role", t?.status === "conflict" ? "alert" : "status"), this.body.append(e);
		}
		if (!t?.manual && t?.automatic && this.body.append(v("p", "Automática", "text-sm text-ha-secondary")), t?.manual && this.body.append(v("p", `Consigna manual hasta ${l(t.manual.endsAt)}`), v("p", `Motivo: ${t.manual.reason}`, "text-sm text-ha-secondary whitespace-pre-wrap")), t?.proposal && (this.body.append(v("p", `Pendiente: ${_(t.proposal.limits)}`, "border-t border-solid border-ha-border pt-3"), v("p", `${t.proposal.overdue ? "Revisión pendiente desde" : "Revisar antes de"} ${l(t.proposal.dueAt)}`, "text-sm text-ha-secondary")), this.actions.append(y("Revisar", () => this.confirm(e)))), t?.manual) {
			let n = v("div", "", "flex flex-wrap gap-2");
			n.append(y("Editar manual", () => this.manual(e, t.manual)), y("Finalizar manual", () => this.finishManual(e, t.manual))), this.actions.append(n);
		} else this.actions.append(y("Consigna manual", () => this.manual(e)));
		this.actions.append(y("Actualizar", () => this.refresh()));
		let c = v("details");
		c.dataset.section = "lots";
		let u = t ? t.occupants : [];
		c.append(v("summary", `Lotes (${u.length}) · ${s(u.reduce((e, t) => e + t.quantity, 0))}`, "cursor-pointer"));
		let d = v("ul", "", "mt-2 grid gap-2");
		u.length || d.append(v("li", "No hay lotes en esta cámara."));
		for (let e of u) {
			let t = v("li", "", "grid gap-1");
			t.append(v("p", `${this.snapshot.lotCodes[e.lotId] ?? "Lote sin código disponible"} · ${s(e.quantity)}`), v("p", `Edad del lote: ${o(e.age)} ${e.age === 1 ? "día" : "días"} · ${_(e.limits)}`, "text-sm text-ha-secondary")), this.snapshot.lotCodes[e.lotId] || t.append(b([["Referencia del lote", e.lotId]])), d.append(t);
		}
		c.append(d), this.body.append(c);
		let f = v("details", "", "text-sm text-ha-secondary");
		f.dataset.section = "sync", f.append(v("summary", r ? `Sincronización: ${r.error ? "recuperación pendiente" : r.revision === 0 ? "sin iniciar" : i[r.stage]}` : "Datos de la cámara", "cursor-pointer"), v("p", `Datos consultados: ${l(this.snapshot.sampledAt)}`), b([["Referencia de cámara", e.location.id], ["Revisión", e.revision]])), r && f.append(v("p", `Comprobación cada ${o(r.intervalSeconds)} segundos`), v("p", `Reportes pendientes: ${o(r.pendingReports)}`), b([["Fuente", r.sourceId]])), this.body.append(f), this.updateMeasurements();
	}
	confirm(e) {
		let n = new t(e.revision), r = e.chamber.proposal, { dialog: i, form: a, restoreFocus: o } = this.dialog("Cambio de consigna");
		a.append(v("p", e.location.name, "font-semibold"), v("p", `Actual: ${_(e.chamber.effective)}`), v("p", `Propuesta: ${_(r.limits)}`));
		let s = y("Confirmar", () => {});
		s.type = "submit", this.dockSubmit(a, s), a.onsubmit = (t) => {
			t.preventDefault(), this.run(async () => {
				try {
					await n.send({
						location_id: e.location.id,
						proposal_id: r.id
					}, ({ payload: e, ...t }) => this.api.confirmProposal({
						...t,
						...e
					}));
				} finally {
					this.freeze(i, n.uncertain);
				}
				i.close(), await this.afterAccepted(async () => {
					this.snapshot = await this.api.getSnapshot(), this.render(), o();
				});
			});
		}, i.showModal();
	}
	finishManual(e, n) {
		let r = new t(e.revision), { dialog: i, form: a, restoreFocus: o } = this.dialog("Finalizar manual");
		a.append(v("p", e.location.name, "font-semibold"), v("p", _(n.limits)), v("p", `Motivo original: ${n.reason}`));
		let s = y("Confirmar", () => {});
		s.type = "submit", this.dockSubmit(a, s), a.onsubmit = (t) => {
			t.preventDefault(), this.run(async () => {
				try {
					await r.send({
						location_id: e.location.id,
						manual_id: n.id,
						reason: "Finalizada desde Home Assistant"
					}, ({ payload: e, ...t }) => this.api.finishManual({
						...t,
						...e
					}));
				} finally {
					this.freeze(i, r.uncertain);
				}
				i.close(), await this.afterAccepted(async () => {
					this.snapshot = await this.api.getSnapshot(), this.render(), o();
				});
			});
		}, i.showModal();
	}
	manual(e, n) {
		let r = new t(e.revision), { dialog: i, form: a, restoreFocus: o } = this.dialog("Consigna manual");
		a.append(v("p", e.location.name, "font-semibold"), v("p", "Las fechas del formulario usan la hora local de este dispositivo.", "text-sm text-ha-secondary"));
		let s = h(), c = n ? g(n.endsAt) : "", l = x("Desde", "datetime-local", s), u = x("Hasta", "datetime-local", c);
		n ? a.append(v("p", "La sustitución empieza al aceptarla el servidor.")) : a.append(l.wrapper), a.append(u.wrapper);
		let d = /* @__PURE__ */ new Map();
		for (let [t, r, i] of [
			[
				"temperature",
				"min",
				"Temperatura mínima (°C)"
			],
			[
				"temperature",
				"max",
				"Temperatura máxima (°C)"
			],
			[
				"humidity",
				"min",
				"Humedad mínima (%)"
			],
			[
				"humidity",
				"max",
				"Humedad máxima (%)"
			]
		]) {
			let o = x(i, "number", String((n?.limits ?? e.chamber?.effective)?.[t][r] ?? ""));
			o.input.step = "any", t === "humidity" && (o.input.min = "0", o.input.max = "100"), d.set(`${t}.${r}`, o.input), a.append(o.wrapper);
		}
		let f = x("Motivo", "text", n?.reason ?? "");
		f.input.maxLength = 4e3, a.append(f.wrapper);
		let p = y("Guardar", () => {});
		p.type = "submit", this.dockSubmit(a, p);
		let m = () => ({
			startsAt: n ? Date.now() : Date.parse(l.input.value),
			endsAt: n && u.input.value === c ? n.endsAt : Date.parse(u.input.value)
		}), _ = () => {
			let e = m();
			l.input.setCustomValidity(Number.isSafeInteger(e.startsAt) && e.startsAt >= 0 ? "" : "Indica una fecha de inicio válida."), u.input.setCustomValidity(!Number.isSafeInteger(e.endsAt) || e.endsAt < 0 ? "Indica una fecha de fin válida." : e.endsAt <= e.startsAt ? "El fin debe ser posterior al inicio." : ""), f.input.setCustomValidity(f.input.value.trim() ? "" : "Indica un motivo.");
			for (let e of ["temperature", "humidity"]) {
				let t = d.get(`${e}.min`), n = d.get(`${e}.max`);
				n.setCustomValidity(t.value !== "" && n.value !== "" && Number(n.value) < Number(t.value) ? "El máximo debe ser igual o mayor que el mínimo." : "");
			}
		};
		a.addEventListener("input", _), a.onsubmit = (t) => {
			if (t.preventDefault(), !r.uncertain && (_(), !a.reportValidity())) return;
			let s = m(), c = {
				location_id: e.location.id,
				...n ? { manual_id: n.id } : {},
				starts_at: s.startsAt,
				ends_at: s.endsAt,
				reason: f.input.value.trim(),
				limits: {
					temperature: {
						min: Number(d.get("temperature.min").value),
						max: Number(d.get("temperature.max").value)
					},
					humidity: {
						min: Number(d.get("humidity.min").value),
						max: Number(d.get("humidity.max").value)
					}
				}
			};
			this.run(async () => {
				try {
					await r.send(c, ({ payload: e, ...t }) => "manual_id" in e ? this.api.replaceManual({
						...t,
						...e
					}) : this.api.scheduleManual({
						...t,
						...e
					}));
				} finally {
					this.freeze(i, r.uncertain);
				}
				i.close(), await this.afterAccepted(async () => {
					this.snapshot = await this.api.getSnapshot(), this.render(), o();
				});
			});
		}, i.querySelector("[data-dialog-actions]").append(y("Actualizar revisión", () => this.run(async () => {
			r.assertEditable();
			let t = await this.api.getSnapshot(), n = t.chambers.find((t) => t.locationId === e.location.id), a = t.locations.find((t) => t.id === e.location.id);
			if (JSON.stringify(n) !== JSON.stringify(e.chamber) || JSON.stringify(a) !== JSON.stringify(e.location)) throw this.snapshot = t, i.close(), this.render(), o(), Error("La cámara ha cambiado. Abre de nuevo la consigna y revisa sus valores.");
			r.review(t.revision), this.snapshot = t;
		}))), i.showModal();
	}
}, A = class extends O {
	static getStubConfig() {
		return { type: "custom:registros-lot-card" };
	}
	defaultTitle() {
		return "Nuevo lote";
	}
	render() {
		this.body.replaceChildren(), this.actions.replaceChildren();
		let e = v("form", "", "grid gap-4"), n = new t(this.snapshot.revision), r = x("Código del lote");
		r.input.maxLength = 200;
		let i = x("Cantidad (piezas)", "number");
		i.input.min = "1", i.input.step = "1", i.input.max = String(2 ** 53 - 1);
		let a = x("Fecha de inicio", "date", h().slice(0, 10)), o = y("Crear", () => {}), l = y("Actualizar revisión", () => this.run(async () => {
			n.assertEditable(), this.snapshot = await this.api.getSnapshot(), n.review(this.snapshot.revision);
		}));
		o.type = "submit", e.append(r.wrapper, i.wrapper, a.wrapper), e.onsubmit = (e) => {
			e.preventDefault();
			let t = {
				code: r.input.value.trim(),
				quantity: Number(i.input.value),
				started_on: a.input.value
			};
			this.run(async () => {
				let e = t;
				try {
					await n.send(t, ({ payload: t, ...n }) => (e = t, this.api.createLot({
						...n,
						...t
					})));
				} finally {
					this.freeze(this.shadowRoot, n.uncertain);
				}
				this.actions.replaceChildren(), this.body.replaceChildren(v("p", "Lote creado", "font-semibold"), v("p", `${e.code} · ${s(e.quantity)} · Inicio: ${c(e.started_on)}`), y("Nuevo", () => this.run(async () => {
					this.snapshot = await this.api.getSnapshot(), this.render();
				})));
			});
		}, this.body.append(e), this.dockSubmit(e, o), this.actions.append(l);
	}
}, j = class extends O {
	static getStubConfig() {
		return { type: "custom:registros-movement-card" };
	}
	defaultTitle() {
		return "Nuevo movimiento";
	}
	lots = [];
	nextBefore = null;
	sequence = 0;
	searchTimer;
	disconnectedCallback() {
		super.disconnectedCallback(), clearTimeout(this.searchTimer);
	}
	async render() {
		this.body.replaceChildren(), this.actions.replaceChildren();
		let e = x("Buscar lote", "search", "", !1), t = C("Lote", []), n = x("Fecha", "date", h().slice(0, 10)), r = v("div", "", "grid gap-4"), i = v("div", "", "grid gap-3"), a, o, s = y("Más lotes", () => this.run(() => c(!1))), c = async (n = !0) => {
			a?.assertEditable();
			let r = ++this.sequence, i = e.input.value.trim(), o = await this.api.getLots({
				search: i,
				...n || this.nextBefore === null ? {} : { before: this.nextBefore }
			});
			if (r !== this.sequence) return;
			if (i !== e.input.value.trim()) {
				clearTimeout(this.searchTimer), await c();
				return;
			}
			this.lots = n ? o.items.map((e) => e.lot) : [...this.lots, ...o.items.map((e) => e.lot)];
			let l = t.input.value, u = C("Lote", this.lots.map((e) => ({
				value: e.id,
				label: e.code
			})), l);
			t.input.replaceChildren(...Array.from(u.input.children)), t.input.value = l, this.nextBefore = o.nextBefore, s.hidden = o.nextBefore === null;
		}, l = async (e = !1) => {
			a?.assertEditable();
			let s = this.body.scrollTop, c = e && !!i.querySelector("details")?.open, u = e ? Number(i.querySelector("details")?.dataset.count ?? 10) : 10;
			if (!t.input.value || !n.input.value) {
				a = void 0, o = void 0, r.replaceChildren(), i.replaceChildren(), this.actions.replaceChildren();
				return;
			}
			let d = {
				lotId: t.input.value,
				occurredOn: n.input.value
			}, [f, p] = await Promise.all([this.api.getMovementOptions({
				lot_id: d.lotId,
				occurred_on: d.occurredOn
			}), this.api.getMovementHistory(d.lotId)]).catch((e) => {
				throw o ? (t.input.value = o.lotId, n.input.value = o.occurredOn) : this.actions.replaceChildren(y("Reintentar", () => this.run(l))), e;
			});
			o = d, r.replaceChildren(), i.replaceChildren(), this.actions.replaceChildren();
			let m = () => l(!0);
			a = this.renderMovement(r, f, n.input.value, void 0, m, m), this.renderHistory(i, p, m, u), i.querySelector("details").open = c, this.body.scrollTop = e ? s : 0;
		}, u = () => this.run(l);
		e.input.oninput = () => {
			clearTimeout(this.searchTimer), this.searchTimer = setTimeout(() => {
				this.run(async () => {
					a?.assertEditable(), a = void 0, o = void 0, r.replaceChildren(), i.replaceChildren(), this.actions.replaceChildren(), t.input.value = "", await c();
				});
			}, 300);
		}, t.input.onchange = () => void u(), n.input.onchange = () => void u(), this.body.append(e.wrapper, t.wrapper, s, n.wrapper, r, i), await c();
	}
	renderHistory(e, t, n, r = 10) {
		let a = v("details"), o = t.operations.filter((e) => !e.annulled);
		a.append(v("summary", `Movimientos (${o.length})`, "cursor-pointer"));
		let u = v("div", "", "mt-3 grid gap-3");
		o.length || u.append(v("p", "No hay movimientos vigentes registrados para este lote."));
		let f = [...o].reverse(), p = (e) => i(this.snapshot?.locations ?? [], e), m = 0, h = y("Más movimientos", () => g()), g = (e = 10) => {
			let r = this.body.scrollTop;
			for (let r of f.slice(m, m + e)) {
				let e = v("div", "", "grid gap-2 border-t border-solid border-ha-border pt-3");
				e.append(v("p", `${c(r.occurredOn)} · ${r.sourceLocationId === null ? "Entrada de lote" : "Traslado"}${d(r) ? " · Corregido" : ""}`, "text-sm text-ha-secondary"));
				for (let t of r.destinations) e.append(v("p", `${p(r.sourceLocationId)} → ${p(t.locationId)} · ${s(t.quantity)}`));
				r.notes && e.append(v("p", r.notes, "text-sm text-ha-secondary whitespace-pre-wrap")), e.append(v("p", `Registrado: ${l(r.recordedAt)}`, "text-sm text-ha-secondary")), e.append(b([
					["Referencia del movimiento", r.id],
					["Orden del movimiento", r.sequence],
					["Referencia del autor", r.actor.userId],
					["Origen del registro", r.actor.type === "integration" ? "Integración" : "Usuario"],
					["Comando", r.lastReceipt.commandId],
					["Revisión", r.lastReceipt.version],
					["Referencia de origen", r.sourceLocationId ?? "Entrada"],
					...r.destinations.map((e) => ["Referencia de destino", e.locationId])
				])), r.sourceLocationId !== null && e.append(Object.assign(y("Corregir", () => this.run(() => this.editMovement(t.lotId, r.id, n))), { id: `movement-${r.id}` })), u.append(e);
			}
			m += e, a.dataset.count = String(m), h.hidden = m >= f.length, this.body.scrollTop = r;
		};
		g(r), a.append(u, h), e.append(a);
	}
	async editMovement(e, t, n) {
		let r = await this.api.getMovementHistory(e), i = r.operations.find((e) => e.id === t && !e.annulled);
		if (!i || i.sourceLocationId === null) throw Error("Movimiento no disponible.");
		f(i);
		let { dialog: a, form: o } = this.dialog("Corregir movimiento"), s = v("div", "", "grid gap-4");
		o.replaceWith(s);
		let l = x("Fecha", "date", i.occurredOn), u = v("div", "", "grid gap-4");
		s.append(v("p", `Lote ${this.lots.find((t) => t.id === e)?.code ?? this.snapshot?.lotCodes[e] ?? "sin código disponible"} · ${c(i.occurredOn)}`, "font-semibold"), l.wrapper, u);
		let d, p, m = async () => {
			if (d?.assertEditable(), !l.input.value) {
				d = void 0, p = void 0, u.replaceChildren(), a.querySelector("[data-dialog-actions]").replaceChildren();
				return;
			}
			let o;
			try {
				o = await this.api.getMovementOptions({
					lot_id: e,
					occurred_on: l.input.value,
					correcting: t
				});
				let n = await this.api.getMovementHistory(e);
				if (JSON.stringify(n.operations) !== JSON.stringify(r.operations)) throw Error("El lote ha cambiado. Cierra y vuelve a corregir.");
			} catch (e) {
				throw p === void 0 ? a.querySelector("[data-dialog-actions]").replaceChildren(y("Reintentar", () => this.run(m))) : l.input.value = p, e;
			}
			u.replaceChildren(), a.querySelector("[data-dialog-actions]").replaceChildren(), d = this.renderMovement(u, o, l.input.value, i, async () => {
				a.close(), await n(), this.shadowRoot.getElementById(`movement-${t}`)?.focus({ preventScroll: !0 });
			}, m), p = l.input.value;
		};
		l.input.onchange = () => void this.run(m);
		try {
			await m(), a.showModal();
		} catch (e) {
			throw a.remove(), e;
		}
	}
	renderMovement(e, n, r, a, o, c) {
		let u = new t(n.expectedRevision), d = (e) => i(this.snapshot?.locations ?? [], e), f = [...new Set(n.portions.filter((e) => e.remaining > 0 && this.snapshot?.locations.some((t) => t.id === e.locationId && t.kind !== "terminal")).map((e) => e.locationId))];
		if (!f.length) return e.append(v("p", "Sin existencias.")), u;
		let p = C("Origen", f.map((e) => ({
			value: e,
			label: d(e)
		})), a?.sourceLocationId ?? ""), m = v("div", "", "grid gap-4");
		e.append(p.wrapper, m);
		let h = S(a?.notes ?? ""), g = a ? x("Motivo de la corrección") : void 0;
		g && (g.input.maxLength = 2e3, g.input.oninput = () => g.input.setCustomValidity(g.input.value.trim() ? "" : "Indica un motivo."));
		let _ = () => {
			u.assertEditable(), m.replaceChildren();
			let t = e.closest("dialog")?.querySelector("[data-dialog-actions]") ?? this.actions;
			if (t.replaceChildren(), !p.input.value) return;
			let i = n.portions.filter((e) => e.locationId === p.input.value && e.remaining > 0), d = i.reduce((e, t) => e + t.remaining, 0), f = a?.sourceLocationId === p.input.value ? a : void 0, _ = C("Tipo", [{
				value: "full",
				label: "Completo"
			}, {
				value: "split",
				label: "Parcial / reparto"
			}], a ? "split" : "full"), b = v("form", "", "grid gap-4"), S = v("div", "", "grid gap-4"), w = v("p"), T = x("Mezcla física", "checkbox", "", !1);
			T.input.checked = a?.mixSources ?? !1;
			let D = [], O = () => {
				let e = D.reduce((e, t) => e + Number(t.amount.value), 0);
				w.textContent = `Salida: ${s(e)} · Restante: ${s(d - e)}`;
			}, k = (e) => {
				let t = v("div", "", "grid min-w-0 gap-3 border border-solid border-ha-border p-3"), n = C("Destino", (this.snapshot?.locations ?? []).filter((e) => !e.archived && e.id !== p.input.value).map((e) => ({
					value: e.id,
					label: e.name
				})), e?.locationId), r = x("Cantidad", "number", e ? String(e.quantity) : _.input.value === "full" ? String(d) : "");
				r.input.min = "1", r.input.max = String(d), r.input.step = "1", r.input.readOnly = _.input.value === "full";
				let a = /* @__PURE__ */ new Map();
				if (t.append(n.wrapper, r.wrapper), _.input.value === "split" && !T.input.checked) {
					t.append(v("p", "Procedencia", "text-sm text-ha-secondary"));
					for (let n of i) {
						let r = x(`Partida ${n.sequence} · ${l(n.occurredAt)} · ${n.precision === "mixed" ? "Procedencia mezclada" : "Procedencia identificada"} · ${s(n.remaining)} disponibles`, "number", String(e?.contributions?.find((e) => e.portionId === n.id)?.quantity ?? 0));
						r.input.min = "0", r.input.max = String(n.remaining), r.input.step = "1", a.set(n.id, r.input), t.append(r.wrapper);
					}
				}
				let o = {
					node: t,
					location: n.input,
					amount: r.input,
					sources: a
				};
				D.push(o), _.input.value !== "full" && t.append(y("Quitar", () => {
					D.splice(D.indexOf(o), 1), t.remove(), O();
				})), r.input.oninput = O, S.append(t), O();
			}, A = y("Añadir destino", () => {
				let e = this.body.scrollTop;
				k(), this.body.scrollTop = e, D.at(-1)?.location.focus({ preventScroll: !0 });
				let t = D.at(-1);
				t && E(t.node);
			});
			A.hidden = !0;
			let j = () => {
				u.assertEditable(), D.length = 0, S.replaceChildren(), A.hidden = _.input.value === "full", T.wrapper.hidden = _.input.value === "full", k();
			};
			_.input.onchange = () => void this.run(async () => j()), T.input.onchange = () => void this.run(async () => j());
			let M = y(a ? "Guardar" : "Registrar", () => {});
			if (M.type = "submit", b.append(_.wrapper, T.wrapper, S, A, w), b.append(h.wrapper), g && b.append(g.wrapper), m.append(b), this.dockSubmit(b, M), t.append(y("Actualizar revisión", () => this.run(async () => {
				u.assertEditable(), await c();
			}))), f) {
				A.hidden = !1;
				for (let e of f.destinations) k(e);
			} else j();
			b.onsubmit = (i) => {
				if (i.preventDefault(), g && !u.uncertain && (g.input.setCustomValidity(g.input.value.trim() ? "" : "Indica un motivo."), !b.reportValidity())) return;
				let s = {
					lot_id: n.lotId,
					occurred_on: r,
					source_location_id: p.input.value,
					mix_sources: T.input.checked && _.input.value === "split",
					notes: h.input.value.trim(),
					...a && g ? {
						movement_id: a.id,
						reason: g.input.value.trim()
					} : {},
					destinations: D.map((e) => ({
						locationId: e.location.value,
						quantity: Number(e.amount.value),
						...e.sources.size ? { contributions: [...e.sources].filter(([, e]) => Number(e.value) > 0).map(([e, t]) => ({
							portionId: e,
							quantity: Number(t.value)
						})) } : {}
					}))
				};
				this.run(async () => {
					try {
						await u.send(s, ({ payload: e, ...t }) => "movement_id" in e ? this.api.correctMovement({
							...t,
							...e
						}) : this.api.createMovement({
							...t,
							...e
						}));
					} finally {
						this.freeze(e.closest("dialog") ?? this.shadowRoot, u.uncertain);
					}
					e.replaceChildren(v("p", "Registrado", "font-semibold")), t.replaceChildren(y("Actualizar", () => this.run(() => this.afterAccepted(o)))), await this.afterAccepted(o);
				});
			};
		};
		return p.input.onchange = () => void this.run(async () => _()), a && _(), u;
	}
}, M = class extends HTMLElement {
	config = { type: "" };
	ha;
	entries = [];
	snapshot;
	loading = !1;
	loaded = !1;
	constructor() {
		super(), this.attachShadow({ mode: "open" });
	}
	setConfig(e) {
		let t = this.config.entry_id !== e.entry_id;
		this.config = { ...e }, t && (this.loaded = !1), this.render(), this.load();
	}
	set hass(e) {
		this.ha = e, D(this, e), this.load();
	}
	async load() {
		if (!this.ha || this.loading || this.loaded) return;
		this.loading = !0;
		let e = this.config.entry_id;
		try {
			this.entries = await n(this.ha);
			let t = e ? await new r(this.ha, e).getSnapshot() : void 0;
			if (e !== this.config.entry_id) return;
			this.snapshot = t, this.loaded = !0, this.render();
		} catch (e) {
			this.render(), this.shadowRoot.append(v("p", String(e.message ?? e), "p-3 text-ha-text bg-ha-surface"));
		} finally {
			this.loading = !1, e !== this.config.entry_id && this.load();
		}
	}
	change(e, t) {
		this.config = {
			...this.config,
			[e]: t
		}, e === "entry_id" && (delete this.config.location_id, this.snapshot = void 0, this.loaded = !1, this.load()), this.dispatchEvent(new CustomEvent("config-changed", {
			detail: { config: this.config },
			bubbles: !0,
			composed: !0
		}));
	}
	render() {
		T(this.shadowRoot);
		let e = v("div", "", "grid gap-4 bg-ha-surface p-4 text-ha-text"), t = x("Título (opcional)", "text", this.config.title ?? "", !1);
		t.input.onchange = () => this.change("title", t.input.value);
		let n = C("Conexión", this.entries.map((e) => ({
			value: e.id,
			label: `${e.title}${e.ready ? "" : " · sin conexión"}`
		})), this.config.entry_id);
		if (n.input.onchange = () => this.change("entry_id", n.input.value), e.append(t.wrapper, n.wrapper), this.config.type === "custom:registros-camera-card") {
			let t = C("Cámara", (this.snapshot?.locations ?? []).filter((e) => !e.archived && e.kind !== "terminal").map((e) => ({
				value: e.id,
				label: e.name
			})), this.config.location_id);
			t.input.onchange = () => this.change("location_id", t.input.value), e.append(t.wrapper);
			for (let [t, n, r] of [[
				"temperature_entity",
				"Temperatura (opcional)",
				"temperature"
			], ["humidity_entity", "Humedad (opcional)"]]) {
				let i = C(n, Object.entries(this.ha?.states ?? {}).filter(([e, t]) => e.startsWith("sensor.") && t.attributes.device_class === (r ?? "humidity")).map(([e, t]) => ({
					value: e,
					label: u(String(t.attributes.friendly_name ?? e))
				})), this.config[t], !1);
				i.input.onchange = () => this.change(t, i.input.value), e.append(i.wrapper);
			}
		}
		this.shadowRoot.append(e);
	}
};
customElements.define("registros-camaras-editor", M), customElements.define("registros-camera-card", k), customElements.define("registros-lot-card", A), customElements.define("registros-movement-card", j);
var N = window;
N.customCards ??= [], N.customCards.push({
	type: "registros-camera-card",
	name: "Registros Cámaras · Cámara",
	description: "",
	preview: !1
}, {
	type: "registros-lot-card",
	name: "Registros Cámaras · Nuevo lote",
	description: "",
	preview: !1
}, {
	type: "registros-movement-card",
	name: "Registros Cámaras · Nuevo movimiento",
	description: "",
	preview: !1
});
