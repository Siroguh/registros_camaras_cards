import { test } from "node:test";
import assert from "node:assert/strict";
import { NativeClient, entries } from "../src/client.ts";
import { isCorrected, locationName, requireCorrectionProvenance } from "../src/presentation.ts";
import {
  connection,
  ids,
  limits,
  movement,
  options,
  planReceipt,
  receipt,
  snapshot,
} from "./fixtures.ts";

test("native snapshot retains the catalogue and sparse chambers without fabricating models", async () => {
  const { hass, sent } = connection((message) =>
    message.type === "config_entries/get"
      ? [{ entry_id: "entry", title: "Centre", state: "loaded" }]
      : { response: snapshot },
  );
  assert.deepEqual(await entries(hass), [{ id: "entry", title: "Centre", ready: true }]);
  const result = await new NativeClient(hass, "entry").getSnapshot();
  assert.deepEqual(result, snapshot);
  assert.equal(result.chambers.length, 1);
  assert.equal(result.locations.length, 4);
  assert.equal(result.chambers[0]!.automaticId, snapshot.chambers[0]!.automaticId);
  assert.deepEqual(sent[1], {
    type: "call_service",
    domain: "registros_camaras",
    service: "get_snapshot",
    service_data: { config_entry_id: "entry" },
    return_response: true,
  });
});

test("pending snapshots and histories are never rendered as empty", async () => {
  const { hass } = connection((message) => ({
    response:
      message.service === "get_snapshot"
        ? { ...snapshot, status: "pending" }
        : { status: "pending", receipt: receipt(), projectedVersion: 12 },
  }));
  const api = new NativeClient(hass, "entry");
  await assert.rejects(api.getSnapshot(), /sincronizando/);
  await assert.rejects(api.getMovementHistory(ids.lot), /sincronizando/);
});

test("options and history each use one service and keep native revision, notes and receipt", async () => {
  const history = {
    lotId: ids.lot,
    asOf: "2026-11-27T12:00:00Z",
    operations: [movement],
    receipt: receipt(),
  };
  const { hass, sent } = connection((message) => {
    if (message.service === "get_movement_options") return { response: options };
    if (message.service === "get_movement_history")
      return { response: { status: "projected", data: history } };
    assert.fail(`Unexpected service: ${message.service}`);
  });
  const api = new NativeClient(hass, "entry");
  assert.deepEqual(
    await api.getMovementOptions({
      lot_id: ids.lot,
      occurred_on: movement.occurredOn,
      correcting: movement.id,
    }),
    options,
  );
  assert.deepEqual(await api.getMovementHistory(ids.lot), history);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0]!.service_data, {
    config_entry_id: "entry",
    lot_id: ids.lot,
    occurred_on: "2026-11-27",
    correcting: ids.movement,
  });
});

test("corrections preserve notes, explicit allocations and command envelope", async () => {
  const { hass, sent } = connection(() => ({ response: receipt(ids.correction, 14) }));
  const input = {
    command_id: ids.correction,
    expected_revision: options.expectedRevision,
    lot_id: ids.lot,
    movement_id: movement.id,
    reason: "Recuento",
    occurred_on: movement.occurredOn,
    source_location_id: movement.sourceLocationId!,
    mix_sources: movement.mixSources,
    destinations: movement.destinations,
    notes: movement.notes,
  };
  const result = await new NativeClient(hass, "entry").correctMovement(input);
  assert.deepEqual(result, receipt(ids.correction, 14));
  assert.deepEqual(sent[0]!.service_data, { config_entry_id: "entry", ...input });
  assert.equal(sent[0]!.service, "correct_movement");
});

test("all native writes return the actual receipt and preserve their typed service payload", async () => {
  const planServices = ["schedule_manual", "replace_manual", "finish_manual", "confirm_proposal"];
  const { hass, sent } = connection((message) => ({
    response: planServices.includes(String(message.service))
      ? planReceipt(ids.movement)
      : receipt(),
  }));
  const api = new NativeClient(hass, "entry");
  const common = { command_id: ids.movement, expected_revision: 12 };
  const manual = {
    location_id: "camera",
    starts_at: 1795770000000,
    ends_at: 1795856400000,
    limits,
    reason: "Control",
  };
  const calls = [
    api.createLot({ ...common, code: "Lote nuevo", quantity: 10, started_on: "2026-11-27" }),
    api.scheduleManual({ ...common, ...manual }),
    api.replaceManual({ ...common, ...manual, manual_id: ids.manual }),
    api.finishManual({
      ...common,
      location_id: "camera",
      manual_id: ids.manual,
      reason: "Finalizada",
    }),
    api.confirmProposal({
      ...common,
      location_id: "camera",
      proposal_id: snapshot.chambers[0]!.proposal!.id,
    }),
    api.createMovement({
      ...common,
      lot_id: ids.lot,
      occurred_on: movement.occurredOn,
      source_location_id: "camera",
      mix_sources: true,
      destinations: [{ locationId: "storage", quantity: 10 }],
      notes: "Mezcla",
    }),
  ];
  const results = await Promise.all(calls);
  assert.deepEqual(results, [
    receipt(),
    planReceipt(ids.movement),
    planReceipt(ids.movement),
    planReceipt(ids.movement),
    planReceipt(ids.movement),
    receipt(),
  ]);
  assert.deepEqual(
    sent.map((message) => message.service),
    [
      "create_lot",
      "schedule_manual",
      "replace_manual",
      "finish_manual",
      "confirm_proposal",
      "create_movement",
    ],
  );
  for (const message of sent) {
    const data = message.service_data as Record<string, unknown>;
    assert.equal(data.command_id, ids.movement);
    assert.equal(data.expected_revision, 12);
    assert.equal("payload" in data, false);
    assert.equal("id" in data, false);
  }
});

test("a mismatched or incomplete receipt cannot resolve an uncertain command", async () => {
  for (const response of [
    { version: 13 },
    receipt(ids.correction),
    { ...receipt(), eventId: "" },
    { ...receipt(), eventId: 42 },
    { ...receipt(), eventId: "x".repeat(1001) },
    { ...receipt(), stream: "" },
    { ...receipt(), stream: 42 },
    { ...receipt(), version: 0 },
    { ...receipt(), version: 1.5 },
    { ...receipt(), version: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    const { hass } = connection(() => ({ response }));
    await assert.rejects(
      new NativeClient(hass, "entry").createLot({
        command_id: ids.movement,
        expected_revision: 12,
        code: "Lote",
        quantity: 1,
        started_on: "2026-11-27",
      }),
      /Recibo no confirmado/,
    );
  }
});

test("business event IDs are opaque nonempty strings, independent of stream and version", async () => {
  const response = { ...planReceipt(), eventId: "x".repeat(1000) };
  const { hass } = connection(() => ({ response }));
  assert.deepEqual(
    await new NativeClient(hass, "entry").finishManual({
      command_id: ids.manual,
      expected_revision: 12,
      location_id: "camera",
      manual_id: ids.manual,
      reason: "Finalizada",
    }),
    response,
  );
});

test("history labels retain archived names and distinguish unknown locations from entry", () => {
  assert.equal(locationName(snapshot.locations, null), "Entrada");
  assert.equal(locationName(snapshot.locations, "archived"), "Cámara archivada");
  assert.equal(locationName(snapshot.locations, "unknown-id"), "Ubicación no disponible");
  assert.equal(isCorrected(movement), false);
  assert.equal(isCorrected({ ...movement, lastReceipt: receipt(ids.correction, 14) }), true);
  assert.equal(isCorrected({ ...movement, sourceLocationId: null }), false);
});

test("current nonmixed corrections require provenance; physical mixes retain their mode", () => {
  assert.doesNotThrow(() => requireCorrectionProvenance(movement));
  const destinations = [{ locationId: "storage", quantity: 5 }];
  assert.throws(() => requireCorrectionProvenance({ ...movement, destinations }), /procedencias/);
  assert.doesNotThrow(() =>
    requireCorrectionProvenance({ ...movement, destinations, mixSources: true }),
  );
});
