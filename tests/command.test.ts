import { test } from "node:test";
import assert from "node:assert/strict";
import { CommandRejected, ReviewedCommand } from "../src/command.ts";
import { NativeClient } from "../src/client.ts";
import type {
  CommandReceipt,
  CreateMovement,
  CorrectMovement,
  ScheduleManual,
  ReplaceManual,
} from "../src/client.ts";
import { connection, ids, limits, movement, planReceipt, receipt } from "./fixtures.ts";

test("uncertain writes keep UUID, revision and payload even if inputs change", async () => {
  const state = new ReviewedCommand<{ code: string }>(12);
  let first: unknown;
  await assert.rejects(
    state.send({ code: "Original" }, async (command) => {
      first = command;
      throw new Error("Connection failed");
    }),
  );
  assert.throws(() => state.review(15), /incierto/);
  await state.send({ code: "Changed" }, async (command) => assert.deepEqual(command, first));
});

test("confirmed conflict needs explicit review and creates a new command", async () => {
  const state = new ReviewedCommand<{ code: string }>(12);
  let firstId = "";
  await assert.rejects(
    state.send({ code: "Original" }, async (command) => {
      firstId = command.command_id;
      throw new CommandRejected("Revision changed; refresh and review");
    }),
  );
  await assert.rejects(
    state.send({ code: "Original" }, async () => assert.fail()),
    /Actualiza/,
  );
  state.review(15);
  await state.send({ code: "Original" }, async (command) => {
    assert.equal(command.expected_revision, 15);
    assert.notEqual(command.command_id, firstId);
    assert.equal(command.payload.code, "Original");
  });
});

test("confirmed business rejection allows review, but cannot erase an earlier uncertain outcome", async () => {
  const state = new ReviewedCommand<{ code: string }>(12);
  await assert.rejects(
    state.send({ code: "Rejected" }, async () => {
      throw new CommandRejected("Operation rejected");
    }),
  );
  assert.equal(state.uncertain, false);
  state.review(13);
  let submitted: unknown;
  await assert.rejects(
    state.send({ code: "Corrected" }, async (command) => {
      submitted = command;
      throw new Error("Connection failed");
    }),
  );
  await assert.rejects(
    state.send({ code: "Changed" }, async (command) => {
      assert.deepEqual(command, submitted);
      throw new CommandRejected("Operation rejected");
    }),
  );
  assert.throws(() => state.review(14), /incierto/);
});

for (const kind of ["schedule", "replace", "create", "correct"] as const) {
  test(`${kind}: frozen UUID, revision and complete content survive edits and uncertain retries`, async () => {
    type Payload = ScheduleManual | ReplaceManual | CreateMovement | CorrectMovement;
    const payload: Payload =
      kind === "schedule" || kind === "replace"
        ? {
            location_id: "camera",
            starts_at: 1795770000000,
            ends_at: 1795856400000,
            limits,
            reason: "Control revisado",
            ...(kind === "replace" ? { manual_id: ids.manual } : {}),
          }
        : {
            lot_id: ids.lot,
            occurred_on: movement.occurredOn,
            source_location_id: "camera",
            destinations: movement.destinations,
            mix_sources: false,
            notes: movement.notes,
            ...(kind === "correct"
              ? { movement_id: ids.movement, reason: "Recuento revisado" }
              : {}),
          };
    const { hass, sent } = connection((message) => {
      if (sent.length === 1) throw new Error("Connection failed");
      const data = message.service_data as { command_id: string };
      return {
        response: (kind === "schedule" || kind === "replace" ? planReceipt : receipt)(
          data.command_id,
          14,
        ),
      };
    });
    const api = new NativeClient(hass, "entry");
    const command = new ReviewedCommand<Payload, CommandReceipt>(13);
    const send = ({
      payload,
      ...envelope
    }: {
      payload: Payload;
      command_id: string;
      expected_revision: number;
    }) => {
      if ("manual_id" in payload) return api.replaceManual({ ...envelope, ...payload });
      if ("limits" in payload) return api.scheduleManual({ ...envelope, ...payload });
      if ("movement_id" in payload) return api.correctMovement({ ...envelope, ...payload });
      return api.createMovement({ ...envelope, ...payload });
    };
    await assert.rejects(command.send(payload, send), /Connection/);
    assert.equal(command.uncertain, true);
    assert.throws(() => command.assertEditable(), /incierto/);
    assert.throws(() => command.review(99), /incierto/);
    const changed = structuredClone(payload);
    if ("limits" in changed) {
      changed.limits.temperature.max = 99;
      changed.starts_at += 1000;
      changed.ends_at += 1000;
      changed.reason = "Otro motivo";
    } else {
      changed.occurred_on = "2026-11-28";
      changed.source_location_id = "storage";
      changed.mix_sources = true;
      changed.destinations = [{ locationId: "exit", quantity: 1 }];
      changed.notes = "Otras notas";
      if ("reason" in changed) changed.reason = "Otro motivo";
    }
    const accepted = await command.send(changed, send);
    assert.deepEqual(sent[1], sent[0]);
    assert.match(
      accepted.commandId,
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    assert.notEqual(accepted.commandId, ids.movement);
    assert.equal(command.accepted, true);
    assert.equal(command.uncertain, false);
    assert.deepEqual(await command.send(changed, send), accepted);
    assert.equal(sent.length, 2);
    assert.throws(() => command.review(14), /aceptado/);
  });
}

for (const correcting of [false, true]) {
  for (const previouslyUncertain of [false, true]) {
    test(`${correcting ? "correction" : "creation"}: native translated rejection ${previouslyUncertain ? "preserves prior uncertainty" : "allows explicit review"}`, async () => {
      let accept = false;
      const { hass, sent } = connection((message) => {
        if (previouslyUncertain && sent.length === 1)
          throw { code: "home_assistant_error", message: "Connection failed" };
        if (!accept)
          throw {
            code: "service_validation_error",
            message: "Validation error: Revisa las cantidades y procedencias del reparto.",
          };
        return {
          response: receipt((message.service_data as { command_id: string }).command_id, 15),
        };
      });
      const api = new NativeClient(hass, "entry");
      const state = new ReviewedCommand<CreateMovement, CommandReceipt>(13);
      const payload: CreateMovement = {
        lot_id: ids.lot,
        occurred_on: movement.occurredOn,
        source_location_id: "camera",
        destinations: movement.destinations,
        mix_sources: false,
        notes: movement.notes,
      };
      const send = ({
        payload,
        ...envelope
      }: {
        payload: CreateMovement;
        command_id: string;
        expected_revision: number;
      }) =>
        correcting
          ? api.correctMovement({
              ...envelope,
              ...payload,
              movement_id: movement.id,
              reason: "Recuento",
            })
          : api.createMovement({ ...envelope, ...payload });
      if (previouslyUncertain) await assert.rejects(state.send(payload, send));
      await assert.rejects(state.send(payload, send), (error: unknown) =>
        previouslyUncertain
          ? error instanceof Error &&
            error.cause instanceof CommandRejected &&
            /Resultado todavía incierto.*comando original.*Revisa las cantidades/.test(
              error.message,
            )
          : error instanceof CommandRejected &&
            error.message === "Validation error: Revisa las cantidades y procedencias del reparto.",
      );
      assert.equal(state.uncertain, previouslyUncertain);
      if (previouslyUncertain) {
        assert.throws(() => state.review(14), /incierto/);
        assert.deepEqual(sent[1], sent[0]);
      } else {
        assert.doesNotThrow(() => state.assertEditable());
        state.review(14);
        accept = true;
        await state.send({ ...payload, notes: "Revisado" }, send);
        const first = sent[0]!.service_data as Record<string, unknown>;
        const reviewed = sent[1]!.service_data as Record<string, unknown>;
        assert.notEqual(reviewed.command_id, first.command_id);
        assert.equal(reviewed.expected_revision, 14);
        assert.equal(reviewed.notes, "Revisado");
      }
    });
  }
}

for (const code of ["home_assistant_error", "unknown_error", "unclassified_error", undefined]) {
  test(`${code ?? "missing code"} remains uncertain regardless of rejection prose and only retries the frozen command explicitly`, async () => {
    const { hass, sent } = connection((message) => {
      if (sent.length === 1) throw { ...(code ? { code } : {}), message: "Operation rejected" };
      return { response: receipt((message.service_data as { command_id: string }).command_id, 13) };
    });
    const api = new NativeClient(hass, "entry");
    type Payload = { code: string; quantity: number; started_on: string };
    const state = new ReviewedCommand<Payload>(12);
    const send = ({
      payload,
      ...envelope
    }: {
      payload: Payload;
      command_id: string;
      expected_revision: number;
    }) => api.createLot({ ...envelope, ...payload });
    const payload = { code: "Lote", quantity: 1, started_on: "2026-11-27" };
    await assert.rejects(state.send(payload, send));
    assert.equal(state.uncertain, true);
    assert.throws(() => state.review(99), /incierto/);
    assert.equal(sent.length, 1);
    await state.send({ ...payload, code: "Edición posterior" }, send);
    assert.deepEqual(sent[1], sent[0]);
    assert.equal(state.accepted, true);
  });
}
