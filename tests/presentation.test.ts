import assert from "node:assert/strict";
import { test } from "node:test";
import { calendarDate, pieces, sensorName, timestamp } from "../src/presentation.ts";

test("display dates keep calendar days and use Madrid across seasonal clock changes", () => {
  assert.equal(calendarDate("2026-01-01"), "01/01/2026");
  assert.equal(calendarDate("0426/01"), "0426/01");
  assert.equal(timestamp("2026-11-25T23:00:00Z"), "26/11/2026, 00:00 (Madrid)");
  assert.equal(timestamp("2026-06-01T22:00:00Z"), "02/06/2026, 00:00 (Madrid)");
  assert.equal(timestamp("invalid"), "Fecha no disponible");
  assert.equal(pieces(1), "1 pieza");
  assert.equal(pieces(12000), "12.000 piezas");
});

test("sensor entity labels are readable and custom labels remain verbatim", () => {
  assert.equal(sensorName("sensor.camara_102_temperature"), "Temperatura · Cámara 102");
  assert.equal(sensorName("sensor.secadero_104_humidity"), "Humedad · Secadero 104");
  assert.equal(sensorName("Sonda norte 0426"), "Sonda norte 0426");
});
