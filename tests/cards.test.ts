import { after, test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { setImmediate, setTimeout } from "node:timers/promises";
import { Window } from "happy-dom";
import type { Hass, Snapshot } from "../src/client.ts";
import {
  connection,
  createdLot,
  ids,
  limits,
  movement,
  options,
  planReceipt,
  receipt,
  snapshot,
} from "./fixtures.ts";

// Render the source in a Node DOM. Actual HA/Bubble/browser verification is separate.
const dom = new Window();
Object.assign(globalThis, {
  window: dom,
  document: dom.document,
  customElements: dom.customElements,
  HTMLElement: dom.HTMLElement,
  HTMLInputElement: dom.HTMLInputElement,
  HTMLSelectElement: dom.HTMLSelectElement,
  HTMLTextAreaElement: dom.HTMLTextAreaElement,
  ResizeObserver: dom.ResizeObserver,
  Event: dom.Event,
  CustomEvent: dom.CustomEvent,
  requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
  cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
  getComputedStyle: dom.getComputedStyle.bind(dom),
});
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith(".css?inline"))
      return { url: 'data:text/javascript,export default ""', shortCircuit: true };
    return nextResolve(
      /^\.\/(client|command|presentation)$/.test(specifier) ? `${specifier}.ts` : specifier,
      context,
    );
  },
});
await import("../src/cards.ts");
after(async () => {
  hooks.deregister();
  await dom.happyDOM.close();
});

type Card = HTMLElement & {
  setConfig(config: {
    type: string;
    entry_id: string;
    location_id?: string;
    temperature_entity?: string;
    humidity_entity?: string;
  }): void;
  ha: Hass;
  hass: Hass;
  snapshot: Snapshot;
  render(): void | Promise<void>;
  refresh(quiet?: boolean): Promise<void>;
};
const makeCard = async (kind: string, hass: Hass, data = snapshot, location = "camera") => {
  const card = document.createElement(`registros-${kind}-card`) as Card;
  card.setConfig({
    type: `custom:registros-${kind}-card`,
    entry_id: "entry",
    location_id: location,
    temperature_entity: "sensor.temperature",
    humidity_entity: "sensor.humidity",
  });
  card.ha = hass;
  card.snapshot = structuredClone(data);
  await card.render();
  return card;
};
const connectCard = async (kind: string, hass: Hass) => {
  const card = document.createElement(`registros-${kind}-card`) as Card;
  card.setConfig({
    type: `custom:registros-${kind}-card`,
    entry_id: "entry",
    location_id: "camera",
  });
  card.hass = hass;
  document.body.append(card);
  await setImmediate();
  return card;
};
const field = (root: ParentNode, name: string) => {
  const label = [...root.querySelectorAll("label")].find(
    (label) => label.querySelector("span")?.textContent === name,
  );
  const input = label?.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
    "input,select,textarea",
  );
  assert.ok(input, `Missing field: ${name}`);
  return input;
};
const button = (root: ParentNode, name: string) => {
  const node = [...root.querySelectorAll("button")].find((button) => button.textContent === name);
  assert.ok(node, `Missing button: ${name}`);
  return node;
};
const change = async (
  input: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  value: string,
) => {
  input.value = value;
  input.dispatchEvent(new Event("change"));
  await setImmediate();
};
const submit = async (root: ParentNode) => {
  const form = root.querySelector("form");
  assert.ok(form);
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  await setImmediate();
};
const history = {
  lotId: ids.lot,
  asOf: snapshot.sampledAt,
  operations: [movement],
  receipt: receipt(),
};
const reads = (message: Record<string, unknown>) => {
  switch (message.service) {
    case "get_snapshot":
      return { response: snapshot };
    case "get_lots":
      return {
        response: {
          asOf: snapshot.sampledAt,
          items: [
            { lot: createdLot, positions: [{ location: snapshot.locations[0], quantity: 10 }] },
          ],
          nextBefore: null,
        },
      };
    case "get_movement_options":
      return { response: options };
    case "get_movement_history":
      return { response: { status: "projected", data: history } };
    default:
      assert.fail(`Unexpected service: ${message.service}`);
  }
};

test("movement UI freezes the entire draft, uses options revision and only retries reads after acceptance", async () => {
  let attempts = 0;
  let failRefresh = false;
  const { hass, sent } = connection((message) => {
    if (message.service === "create_movement") {
      attempts++;
      if (attempts === 1) throw new Error("Connection failed");
      if (attempts === 2)
        throw { code: "service_validation_error", message: "Revision changed; refresh and review" };
      failRefresh = true;
      return { response: receipt((message.service_data as { command_id: string }).command_id, 14) };
    }
    if (message.service === "get_movement_options" && failRefresh)
      throw new Error("Snapshot unavailable");
    return reads(message);
  });
  const card = await makeCard("movement", hass);
  const root = card.shadowRoot!;
  await change(field(root, "Lote"), ids.lot);
  await change(field(root, "Origen"), "camera");
  field(root, "Destino").value = "storage";
  field(root, "Notas").value = "Notas revisadas";
  assert.equal(root.textContent!.includes("Motivo de la corrección"), false);
  assert.deepEqual(
    [...field(root, "Destino").querySelectorAll("option")].map((option) => option.value),
    ["", "storage", "exit"],
  );
  await submit(root);
  assert.match(root.textContent!, /Connection failed/);
  for (const name of ["Lote", "Fecha", "Origen", "Tipo", "Notas"])
    assert.equal(field(root, name).disabled, true);
  assert.equal(button(root, "Registrar").disabled, false);
  const queries = sent.filter((message) => message.service === "get_movement_options").length;
  const calls = sent.length;
  await card.refresh(true);
  assert.equal(sent.length, calls);
  await change(field(root, "Fecha"), "2026-11-28");
  await change(field(root, "Origen"), "storage");
  await change(field(root, "Tipo"), "split");
  field(root, "Notas").value = "Intento de editar tras perder conexión";
  assert.equal(
    sent.filter((message) => message.service === "get_movement_options").length,
    queries,
  );
  await submit(root);
  assert.match(root.textContent!, /Resultado todavía incierto.*comando original/);
  assert.equal(button(root, "Actualizar revisión").disabled, true);
  assert.equal(button(root, "Registrar").disabled, false);
  await submit(root);
  const writes = sent.filter((message) => message.service === "create_movement");
  assert.deepEqual(writes[1], writes[0]);
  assert.deepEqual(writes[2], writes[0]);
  assert.equal(
    (writes[0]!.service_data as { expected_revision: number }).expected_revision,
    options.expectedRevision,
  );
  assert.match(root.textContent!, /Operación aceptada.*Snapshot unavailable/);
  assert.equal(root.querySelector("form"), null);
  assert.equal(field(root, "Fecha").disabled, false);
  failRefresh = false;
  button(root, "Actualizar").click();
  await setImmediate();
  assert.equal(attempts, 3);
  assert.ok(field(root, "Origen"));
});

test("correction UI seeds current notes and allocations, and freezes reason and date on uncertainty", async () => {
  let attempts = 0;
  let failRefresh = false;
  const { hass, sent } = connection((message) => {
    if (message.service === "correct_movement") {
      attempts++;
      if (attempts === 1) throw new Error("Connection failed");
      failRefresh = true;
      return { response: receipt((message.service_data as { command_id: string }).command_id, 14) };
    }
    if (message.service === "get_movement_options" && failRefresh)
      throw new Error("Snapshot unavailable");
    return reads(message);
  });
  const card = await makeCard("movement", hass);
  const root = card.shadowRoot!;
  await change(field(root, "Lote"), ids.lot);
  assert.match(root.textContent!, /Traslado con control de temperatura/);
  button(root, "Corregir").click();
  await setImmediate();
  const dialog = root.querySelector("dialog")!;
  assert.equal(field(dialog, "Notas").value, movement.notes);
  field(dialog, "Motivo de la corrección").value = "  Recuento  ";
  await submit(dialog);
  assert.equal(button(dialog, "Cancelar").disabled, true);
  const queryCount = sent.filter((message) => message.service === "get_movement_options").length;
  await change(field(dialog, "Fecha"), "2026-11-28");
  field(dialog, "Motivo de la corrección").value = "Otro motivo";
  field(dialog, "Notas").value = "Otras notas";
  await submit(dialog);
  const writes = sent.filter((message) => message.service === "correct_movement");
  assert.deepEqual(writes[1], writes[0]);
  const data = writes[0]!.service_data as Record<string, unknown>;
  assert.equal(data.notes, movement.notes);
  assert.equal(data.reason, "Recuento");
  assert.deepEqual(data.destinations, movement.destinations);
  assert.equal(data.expected_revision, options.expectedRevision);
  assert.equal(
    sent.filter((message) => message.service === "get_movement_options").length,
    queryCount + 1,
  );
  assert.equal(root.querySelector("dialog"), null);
  assert.match(root.textContent!, /Operación aceptada.*Snapshot unavailable/);
  failRefresh = false;
  button(root, "Actualizar").click();
  await setImmediate();
  assert.equal(attempts, 2);
  assert.ok(field(root, "Origen"));
});

test("failed date review restores the displayed date of the existing stock draft", async () => {
  const { hass, sent } = connection((message) => {
    if (
      message.service === "get_movement_options" &&
      (message.service_data as { occurred_on: string }).occurred_on === "2030-01-01"
    )
      throw new Error("Snapshot unavailable");
    if (message.service === "create_movement")
      return { response: receipt((message.service_data as { command_id: string }).command_id, 14) };
    return reads(message);
  });
  const card = await makeCard("movement", hass);
  const root = card.shadowRoot!;
  await change(field(root, "Lote"), ids.lot);
  await change(field(root, "Origen"), "camera");
  field(root, "Destino").value = "storage";
  const reviewedDate = field(root, "Fecha").value;
  await change(field(root, "Fecha"), "2030-01-01");
  assert.equal(field(root, "Fecha").value, reviewedDate);
  assert.match(root.textContent!, /Snapshot unavailable/);
  await submit(root);
  const data = sent.find((message) => message.service === "create_movement")!
    .service_data as Record<string, unknown>;
  assert.equal(data.occurred_on, reviewedDate);
  assert.equal(data.expected_revision, options.expectedRevision);
});

test("physical-mix correction keeps its mode and multiline notes without inventing allocations", async () => {
  const mixed = {
    ...movement,
    mixSources: true,
    destinations: [{ locationId: "storage", quantity: 5 }],
    mixContributions: movement.destinations[0]!.contributions,
  };
  const { hass, sent } = connection((message) => {
    if (message.service === "get_movement_history")
      return { response: { status: "projected", data: { ...history, operations: [mixed] } } };
    if (message.service === "correct_movement")
      return { response: receipt((message.service_data as { command_id: string }).command_id, 14) };
    return reads(message);
  });
  const card = await makeCard("movement", hass);
  const root = card.shadowRoot!;
  await change(field(root, "Lote"), ids.lot);
  button(root, "Corregir").click();
  await setImmediate();
  const dialog = root.querySelector("dialog")!;
  assert.equal((field(dialog, "Mezcla física") as HTMLInputElement).checked, true);
  assert.equal(dialog.textContent!.includes("Procedencia"), false);
  assert.equal(field(dialog, "Notas").value, movement.notes);
  field(dialog, "Motivo de la corrección").value = "Verificado";
  await submit(dialog);
  const data = sent.find((message) => message.service === "correct_movement")!
    .service_data as Record<string, unknown>;
  assert.equal(data.mix_sources, true);
  assert.equal(data.notes, movement.notes);
  assert.deepEqual(data.destinations, mixed.destinations);
});

test("lot creation freezes the native request and displays acceptance without a fabricated lot response", async () => {
  let attempts = 0;
  const { hass, sent } = connection((message) => {
    if (message.service === "create_lot") {
      if (++attempts === 1) throw new Error("Connection failed");
      return { response: receipt((message.service_data as { command_id: string }).command_id, 14) };
    }
    return reads(message);
  });
  const card = await makeCard("lot", hass);
  const root = card.shadowRoot!;
  field(root, "Código del lote").value = "Lote original";
  field(root, "Cantidad (piezas)").value = "10";
  await submit(root);
  assert.equal(field(root, "Código del lote").disabled, true);
  assert.equal(button(root, "Actualizar revisión").disabled, true);
  field(root, "Código del lote").value = "Lote editado";
  field(root, "Cantidad (piezas)").value = "99";
  await submit(root);
  assert.deepEqual(sent[1], sent[0]);
  assert.match(root.textContent!, /Lote creado/);
  assert.match(root.textContent!, /Lote original · 10 piezas/);
  assert.doesNotMatch(root.textContent!, /Lote editado/);
  assert.equal(root.querySelector("form"), null);
});

for (const replace of [false, true]) {
  test(`${replace ? "replacement" : "scheduled"} manual validates 4000-character trimmed reasons and freezes all values`, async () => {
    const data = structuredClone(snapshot);
    if (replace)
      data.chambers[0]!.manual = {
        id: ids.manual,
        startsAt: 1795770000000,
        endsAt: 1893456000000,
        limits,
        reason: "Original",
        actor: { type: "user", userId: "operator" },
      };
    let attempts = 0;
    const service = replace ? "replace_manual" : "schedule_manual";
    const { hass, sent } = connection((message) => {
      if (message.service === service) {
        attempts++;
        if (attempts === 1) throw new Error("Connection failed");
        return {
          response: planReceipt((message.service_data as { command_id: string }).command_id, 14),
        };
      }
      return reads(message);
    });
    const card = await makeCard("camera", hass, data);
    const root = card.shadowRoot!;
    button(root, replace ? "Editar manual" : "Consigna manual").click();
    const dialog = root.querySelector("dialog")!;
    if (replace) {
      assert.match(dialog.textContent!, /empieza al aceptarla el servidor/);
      assert.equal(
        [...dialog.querySelectorAll("label")].some(
          (label) => label.querySelector("span")?.textContent === "Desde",
        ),
        false,
      );
    }
    field(dialog, "Hasta").value = "2030-01-01T00:00";
    const reason = field(dialog, "Motivo") as HTMLInputElement;
    assert.equal(reason.required, true);
    assert.equal(reason.maxLength, 4000);
    reason.value = "   ";
    await submit(dialog);
    assert.equal(attempts, 0);
    reason.value = `  ${"A".repeat(2500)}  `;
    field(dialog, "Hasta").value = "10000-01-01T12:00";
    await submit(dialog);
    assert.equal(attempts, 0);
    assert.equal(reason.disabled, false);
    field(dialog, "Hasta").value = "2030-01-01T00:00";
    if (!replace) {
      const start = field(dialog, "Desde");
      const validStart = start.value;
      start.value = "10000-01-01T12:00";
      await submit(dialog);
      assert.equal(attempts, 0);
      start.value = validStart;
    }
    await submit(dialog);
    assert.equal(attempts, 1);
    assert.equal(reason.disabled, true);
    reason.value = "Otro motivo";
    field(dialog, "Hasta").value = "2031-01-01T00:00";
    field(dialog, "Temperatura máxima (°C)").value = "20";
    await submit(dialog);
    const writes = sent.filter((message) => message.service === service);
    assert.deepEqual(writes[1], writes[0]);
    const payload = writes[0]!.service_data as Record<string, unknown>;
    assert.equal(payload.reason, "A".repeat(2500));
    assert.equal(payload.expected_revision, snapshot.revision);
    assert.equal("revision" in payload, false);
    assert.equal("id" in payload, false);
    assert.equal(root.querySelector("dialog"), null);
  });
}

test("manual revision refresh requires reviewing changed automatic limits before sending", async () => {
  const updated = structuredClone(snapshot);
  updated.revision++;
  updated.chambers[0]!.effective = { ...limits, temperature: { min: 9, max: 12 } };
  updated.chambers[0]!.automatic = updated.chambers[0]!.effective;
  let attempts = 0;
  const { hass, sent } = connection((message) => {
    if (message.service === "get_snapshot") return { response: updated };
    if (message.service === "schedule_manual") {
      if (++attempts === 1) throw { code: "service_validation_error", message: "Revision changed" };
      return {
        response: planReceipt((message.service_data as { command_id: string }).command_id, 14),
      };
    }
    return reads(message);
  });
  const card = await makeCard("camera", hass);
  const root = card.shadowRoot!;
  button(root, "Consigna manual").click();
  let dialog = root.querySelector("dialog")!;
  field(dialog, "Hasta").value = "2030-01-01T00:00";
  field(dialog, "Motivo").value = "Control";
  await submit(dialog);
  assert.equal(attempts, 1);
  button(dialog, "Actualizar revisión").click();
  await setImmediate();
  assert.equal(root.querySelector("dialog"), null);
  assert.match(root.textContent!, /La cámara ha cambiado/);
  assert.equal(attempts, 1);
  button(root, "Consigna manual").click();
  dialog = root.querySelector("dialog")!;
  assert.equal(field(dialog, "Temperatura mínima (°C)").value, "9");
  assert.equal(field(dialog, "Temperatura máxima (°C)").value, "12");
  field(dialog, "Hasta").value = "2030-01-01T00:00";
  field(dialog, "Motivo").value = "Control revisado";
  await submit(dialog);
  const writes = sent.filter((message) => message.service === "schedule_manual");
  const first = writes[0]!.service_data as Record<string, unknown>;
  const last = writes[1]!.service_data as Record<string, unknown>;
  assert.notEqual(last.command_id, first.command_id);
  assert.equal(last.expected_revision, updated.revision);
  assert.deepEqual(last.limits, updated.chambers[0]!.effective);
});

for (const correcting of [false, true]) {
  test(`${correcting ? "correction" : "creation"} can retry a failed date read after discarding its draft`, async () => {
    let unavailable = false;
    const { hass } = connection((message) => {
      if (unavailable && message.service === "get_movement_options")
        throw new Error("Snapshot unavailable");
      return reads(message);
    });
    const card = await makeCard("movement", hass);
    const root = card.shadowRoot!;
    await change(field(root, "Lote"), ids.lot);
    let scope: ParentNode = root;
    if (correcting) {
      button(root, "Corregir").click();
      await setImmediate();
      scope = root.querySelector("dialog")!;
    } else await change(field(scope, "Origen"), "camera");
    await change(field(scope, "Fecha"), "");
    assert.equal(scope.querySelector("form"), null);
    unavailable = true;
    await change(field(scope, "Fecha"), "2030-01-01");
    assert.equal(field(scope, "Fecha").value, "2030-01-01");
    assert.match(scope.textContent!, /Snapshot unavailable/);
    unavailable = false;
    button(scope, "Reintentar").click();
    await setImmediate();
    assert.equal(field(scope, "Fecha").value, "2030-01-01");
    assert.ok(field(scope, "Origen"));
    if (!correcting) await change(field(scope, "Origen"), "camera");
    assert.ok(scope.querySelector("form"));
  });
}

for (const service of ["confirm_proposal", "finish_manual"] as const) {
  test(`${service} accepts the plan producer's first-fact receipt after an uncertain retry`, async () => {
    const data = structuredClone(snapshot);
    if (service === "finish_manual")
      data.chambers[0]!.manual = {
        id: ids.manual,
        startsAt: 1795770000000,
        endsAt: 1893456000000,
        limits,
        reason: "Control",
        actor: { type: "user", userId: "operator" },
      };
    let attempts = 0;
    const { hass, sent } = connection((message) => {
      if (message.service === service) {
        if (++attempts === 1) throw new Error("Connection failed");
        return {
          response: planReceipt((message.service_data as { command_id: string }).command_id, 14),
        };
      }
      return reads(message);
    });
    const card = await makeCard("camera", hass, data);
    const root = card.shadowRoot!;
    button(root, service === "confirm_proposal" ? "Revisar" : "Finalizar manual").click();
    const dialog = root.querySelector("dialog")!;
    await submit(dialog);
    assert.equal(button(dialog, "Cancelar").disabled, true);
    assert.match(dialog.textContent!, /Connection failed/);
    await submit(dialog);
    const writes = sent.filter((message) => message.service === service);
    assert.deepEqual(writes[1], writes[0]);
    assert.equal(attempts, 2);
    assert.equal(root.querySelector("dialog"), null);
    assert.equal(root.textContent!.includes("Recibo no confirmado"), false);
    assert.equal(sent.filter((message) => message.service === "get_snapshot").length, 1);
  });
}

test("camera presentation keeps lot codes, quantities and alerts readable and technical references collapsed", async (t) => {
  const data = structuredClone(snapshot);
  const { hass } = connection((message) =>
    message.service === "get_snapshot" ? { response: data } : reads(message),
  );
  data.lotCodes[ids.lot] = "0426/01";
  data.chambers[0]!.effective!.temperature.min = 2.5;
  data.chambers[0]!.proposal!.overdue = true;
  const card = await connectCard("camera", hass);
  t.after(() => card.remove());
  const root = card.shadowRoot!;
  assert.match(root.textContent!, /2,5–6 °C/);
  assert.match(root.textContent!, /Lotes \(1\) · 10 piezas/);
  assert.match(root.textContent!, /0426\/01 · 10 piezas/);
  assert.match(root.textContent!, /Edad del lote: 1 día/);
  assert.match(root.textContent!, /Revisión pendiente desde/);
  assert.equal(root.querySelector<HTMLDetailsElement>("[data-technical]")!.open, false);
  const lots = root.querySelector<HTMLDetailsElement>('[data-section="lots"]')!;
  const sync = root.querySelector<HTMLDetailsElement>('[data-section="sync"]')!;
  lots.open = true;
  sync.open = true;
  data.revision++;
  await card.refresh();
  assert.equal(root.querySelector<HTMLDetailsElement>('[data-section="lots"]')!.open, true);
  assert.equal(root.querySelector<HTMLDetailsElement>('[data-section="sync"]')!.open, true);

  const missing = structuredClone(snapshot);
  missing.lotCodes = {};
  delete missing.monitor;
  const unresolved = await makeCard("camera", hass, missing);
  assert.match(unresolved.shadowRoot!.textContent!, /Datos de la cámara/);
  const item = unresolved.shadowRoot!.querySelector("li")!;
  assert.match(item.textContent!, /Lote sin código disponible/);
  assert.match(item.querySelector("[data-technical]")!.textContent!, new RegExp(ids.lot));
  assert.equal(item.querySelector("p")!.textContent!.includes(ids.lot), false);
});

test("movement history and correction forms show local dates and provenance without changing command identifiers", async () => {
  const { hass, sent } = connection(reads);
  const card = await makeCard("movement", hass);
  const root = card.shadowRoot!;
  await change(field(root, "Lote"), ids.lot);
  const historyView = root.querySelector("details")!;
  assert.match(historyView.textContent!, /27\/11\/2026 · Traslado/);
  assert.match(historyView.textContent!, /Cámara → Almacén · 5 piezas/);
  assert.match(historyView.textContent!, /27\/11\/2026, 13:00 \(Madrid\)/);
  const technical = historyView.querySelector<HTMLDetailsElement>("[data-technical]")!;
  assert.equal(technical.open, false);
  assert.ok(technical.textContent!.includes(ids.movement));
  const business = historyView.cloneNode(true) as HTMLElement;
  business.querySelectorAll("[data-technical]").forEach((node) => node.remove());
  assert.equal(business.textContent!.includes(ids.movement), false);
  button(root, "Corregir").click();
  await setImmediate();
  const dialog = root.querySelector("dialog")!;
  assert.equal(field(dialog, "Fecha").value, "2026-11-27");
  assert.match(dialog.textContent!, /26\/11\/2026, 00:00 \(Madrid\)/);
  assert.match(dialog.textContent!, /Procedencia identificada · 10 piezas disponibles/);
  assert.equal(
    sent
      .filter((message) => message.service === "get_movement_history")
      .every((message) => (message.service_data as { lot_id: string }).lot_id === ids.lot),
    true,
  );
});

test("sparse empty locations remain usable; physical sensors and conflict messages remain visible", async () => {
  const { hass } = connection(reads);
  hass.states = {
    "sensor.temperature": { state: "4.5", attributes: { unit_of_measurement: "°C" } },
    "sensor.humidity": { state: "65", attributes: { unit_of_measurement: "%" } },
  };
  const empty = await makeCard("camera", hass, snapshot, "storage");
  assert.match(empty.shadowRoot!.textContent!, /Sin consigna/);
  assert.match(empty.shadowRoot!.textContent!, /Lotes \(0\)/);
  assert.ok(button(empty.shadowRoot!, "Consigna manual"));
  for (const [status, text] of [
    ["conflict", "Conflicto de planes"],
    ["no_plan", "sin un plan"],
    ["no_phase", "fase aplicable"],
  ] as const) {
    const data = structuredClone(snapshot);
    data.chambers[0]!.status = status;
    const card = await makeCard("camera", hass, data);
    assert.ok(card.shadowRoot!.textContent!.includes(text));
    assert.match(
      card.shadowRoot!.querySelector('[data-measurement="temperature"]')!.textContent!,
      /4[.,]5 °C/,
    );
    assert.match(
      card.shadowRoot!.querySelector('[data-measurement="humidity"]')!.textContent!,
      /65 %/,
    );
  }
});

for (const correcting of [false, true]) {
  test(`${correcting ? "correction" : "creation"} can move stock out of an archived nonterminal source`, async () => {
    const data = structuredClone(snapshot);
    data.locations.push({ ...data.locations[2]!, id: "other-archive" });
    const archivedOptions = {
      ...options,
      portions: [
        ...options.portions.map((portion) => ({ ...portion, locationId: "archived" })),
        { ...options.portions[0]!, id: "other-source", locationId: "camera", remaining: 3 },
      ],
      positions: [{ locationId: "archived", quantity: 10 }],
    };
    const archivedMovement = { ...movement, sourceLocationId: "archived" };
    const service = correcting ? "correct_movement" : "create_movement";
    const { hass, sent } = connection((message) => {
      if (message.service === "get_movement_options") return { response: archivedOptions };
      if (message.service === "get_movement_history")
        return {
          response: { status: "projected", data: { ...history, operations: [archivedMovement] } },
        };
      if (message.service === service)
        return {
          response: receipt((message.service_data as { command_id: string }).command_id, 14),
        };
      return reads(message);
    });
    const card = await makeCard("movement", hass, data);
    const root = card.shadowRoot!;
    await change(field(root, "Lote"), ids.lot);
    let scope: ParentNode = root;
    if (correcting) {
      button(root, "Corregir").click();
      await setImmediate();
      scope = root.querySelector("dialog")!;
      field(scope, "Motivo de la corrección").value = "Revisado";
    } else await change(field(root, "Origen"), "archived");
    const source = field(scope, "Origen") as HTMLSelectElement;
    assert.equal(source.value, "archived");
    assert.equal(source.selectedOptions[0]!.textContent, "Cámara archivada");
    field(scope, "Notas").value = "Borrador conservado\nSegunda línea";
    await change(source, "camera");
    assert.equal(field(scope, "Notas").value, "Borrador conservado\nSegunda línea");
    await change(source, "archived");
    if (correcting) assert.equal(field(scope, "Motivo de la corrección").value, "Revisado");
    assert.equal(field(scope, "Destino").querySelector('[value="other-archive"]'), null);
    field(scope, "Destino").value = "storage";
    await submit(scope);
    assert.equal(
      (sent.find((message) => message.service === service)!.service_data as { notes: string })
        .notes,
      "Borrador conservado\nSegunda línea",
    );
    assert.equal(
      (
        sent.find((message) => message.service === service)!.service_data as {
          source_location_id: string;
        }
      ).source_location_id,
      "archived",
    );
  });

  test(`${correcting ? "correction" : "creation"} first native rejection leaves the form editable and reviewable`, async () => {
    const service = correcting ? "correct_movement" : "create_movement";
    let attempts = 0;
    const { hass, sent } = connection((message) => {
      if (message.service === service) {
        if (++attempts === 1)
          throw {
            code: "service_validation_error",
            message: "Validation error: Revisa las cantidades y procedencias del reparto.",
          };
        return {
          response: receipt((message.service_data as { command_id: string }).command_id, 15),
        };
      }
      if (message.service === "get_movement_options")
        return { response: { ...options, expectedRevision: attempts ? 14 : 13 } };
      return reads(message);
    });
    const card = await makeCard("movement", hass);
    const root = card.shadowRoot!;
    await change(field(root, "Lote"), ids.lot);
    let scope: ParentNode = root;
    if (correcting) {
      button(root, "Corregir").click();
      await setImmediate();
      scope = root.querySelector("dialog")!;
      field(scope, "Motivo de la corrección").value = "Revisado";
    } else {
      await change(field(root, "Origen"), "camera");
      field(root, "Destino").value = "storage";
    }
    await submit(scope);
    assert.equal(field(scope, "Notas").disabled, false);
    assert.equal(field(scope, "Origen").disabled, false);
    assert.equal(button(scope, "Actualizar revisión").disabled, false);
    if (correcting) assert.equal(button(scope, "Cancelar").disabled, false);
    button(scope, "Actualizar revisión").click();
    await setImmediate();
    if (correcting) field(scope, "Motivo de la corrección").value = "Rectificado";
    else {
      await change(field(root, "Origen"), "camera");
      field(root, "Destino").value = "exit";
    }
    field(scope, "Notas").value = "Rectificado";
    await submit(scope);
    const writes = sent
      .filter((message) => message.service === service)
      .map((message) => message.service_data as Record<string, unknown>);
    assert.equal(writes.length, 2);
    assert.notEqual(writes[1]!.command_id, writes[0]!.command_id);
    assert.equal(writes[1]!.expected_revision, 14);
    assert.equal(writes[1]!.notes, "Rectificado");
  });
}

test("connected initial lot load reconciles a query whose debounce fired while startup was busy", async (t) => {
  let resolveInitial!: (value: unknown) => void;
  const initial = new Promise((resolve) => {
    resolveInitial = resolve;
  });
  const { hass, sent } = connection((message) => {
    if (message.service !== "get_lots") return reads(message);
    if ((message.service_data as { search: string }).search === "") return initial;
    return {
      response: {
        asOf: snapshot.sampledAt,
        items: [{ lot: { ...createdLot, code: "Consulta" }, positions: [] }],
        nextBefore: null,
      },
    };
  });
  const card = await connectCard("movement", hass);
  t.after(() => card.remove());
  const root = card.shadowRoot!;
  const search = field(root, "Buscar lote");
  search.value = "Consulta";
  search.dispatchEvent(new Event("input"));
  await setTimeout(320);
  resolveInitial(reads({ service: "get_lots" }));
  await setImmediate();
  assert.deepEqual(
    sent
      .filter((message) => message.service === "get_lots")
      .map((message) => (message.service_data as { search: string }).search),
    ["", "Consulta"],
  );
  assert.equal(search.value, "Consulta");
  assert.deepEqual(
    [...field(root, "Lote").querySelectorAll("option")].map((option) => option.textContent),
    ["Selecciona…", "Consulta"],
  );
});

for (const action of [
  "confirm_proposal",
  "finish_manual",
  "replace_manual",
  "schedule_manual",
] as const) {
  test(`connected ${action} restores focus to the replacement action or persistent body after rendering`, async (t) => {
    const data = structuredClone(snapshot);
    const manual = {
      id: ids.manual,
      startsAt: 1795770000000,
      endsAt: 1893456000000,
      limits,
      reason: "Control",
      actor: { type: "user" as const, userId: "operator" },
    };
    if (action === "finish_manual" || action === "replace_manual")
      data.chambers[0]!.manual = manual;
    const { hass } = connection((message) => {
      if (message.service === "get_snapshot") return { response: structuredClone(data) };
      if (message.service === action) {
        if (action === "confirm_proposal") data.chambers[0]!.proposal = null;
        else if (action === "finish_manual") data.chambers[0]!.manual = null;
        else
          data.chambers[0]!.manual = {
            ...manual,
            id: (message.service_data as { command_id: string }).command_id,
          };
        return {
          response: planReceipt((message.service_data as { command_id: string }).command_id, 14),
        };
      }
      return reads(message);
    });
    const card = await connectCard("camera", hass);
    t.after(() => card.remove());
    const root = card.shadowRoot!;
    const label = {
      confirm_proposal: "Revisar",
      finish_manual: "Finalizar manual",
      replace_manual: "Editar manual",
      schedule_manual: "Consigna manual",
    }[action];
    const opener = button(root, label);
    opener.focus();
    assert.equal(root.activeElement, opener);
    opener.click();
    const dialog = root.querySelector("dialog")!;
    if (action === "schedule_manual" || action === "replace_manual") {
      field(dialog, "Hasta").value = "2030-01-01T00:00";
      field(dialog, "Motivo").value = "Control";
    }
    button(
      dialog,
      action === "confirm_proposal" || action === "finish_manual" ? "Confirmar" : "Guardar",
    ).focus();
    await submit(dialog);
    assert.equal(root.querySelector("dialog"), null);
    assert.equal(opener.isConnected, false);
    const target =
      action === "replace_manual"
        ? button(root, "Editar manual")
        : root.querySelector("[data-scroll-body]");
    assert.ok(target?.isConnected);
    assert.equal(root.activeElement, target);
  });
}
