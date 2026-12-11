import type { CommandReceipt, Hass, Movement, MovementOptions, Snapshot } from "../src/client.ts";

export const ids = {
  lot: "c078c3c2-375e-4d6d-810f-891b3980aef4",
  movement: "15579adb-2c1c-4918-b0bc-965cb2d7e094",
  correction: "df9be66e-5c3e-4e4a-98ee-57e1cfb902d3",
  manual: "213abc52-4c5b-49f5-9b19-4ed8c99adb43",
};
export const limits = { temperature: { min: 2, max: 6 }, humidity: { min: 50, max: 70 } };
export const receipt = (commandId = ids.movement, version = 13): CommandReceipt => ({
  commandId,
  stream: "ProductionCentre/villarroya-01-01",
  version,
  eventId: `ProductionCentre/villarroya-01-01:${version}`,
});
// setpoints.ts uses the first planFact as the accepted plan command's eventId.
// The receipt's opaque event ID is not the aggregate event ID stream:version.
export const planReceipt = (commandId = ids.manual, version = 13): CommandReceipt => ({
  commandId,
  stream: "ProductionCentre/villarroya-01-01",
  version,
  eventId: `ProductionCentre/villarroya-01-01:${version}:plans:0`,
});
export const snapshot: Snapshot = {
  apiVersion: 1,
  status: "ready",
  revision: 12,
  centreId: "villarroya-01-01",
  planRevision: 12,
  monitor: {
    sourceId: "villarroya-01-01",
    intervalSeconds: 300,
    revision: 1,
    stage: "idle",
    evaluatedOffset: 1000,
    pendingReports: 0,
    requestedAt: 1795777200000,
    nextAt: 1795777500000,
    error: null,
  },
  sampledAt: "2026-11-27T12:00:00Z",
  tasks: [],
  locations: [
    {
      id: "camera",
      name: "Cámara",
      kind: "chamber",
      archived: false,
      centreId: "villarroya-01-01",
      description: null,
    },
    {
      id: "storage",
      name: "Almacén",
      kind: "storage",
      archived: false,
      centreId: "villarroya-01-01",
      description: null,
    },
    {
      id: "archived",
      name: "Cámara archivada",
      kind: "chamber",
      archived: true,
      centreId: "villarroya-01-01",
      description: null,
    },
    {
      id: "exit",
      name: "Salida",
      kind: "terminal",
      archived: false,
      centreId: "villarroya-01-01",
      description: null,
    },
  ],
  lotCodes: { [ids.lot]: "Lote 1" },
  chambers: [
    {
      locationId: "camera",
      status: "compatible",
      effective: limits,
      ideal: limits,
      automatic: limits,
      automaticDeviations: null,
      automaticId: "ProductionCentre/villarroya-01-01:10:proposal",
      automaticOrigin: {
        startsAt: 1795770000000,
        replacesId: null,
        confirmationCommandId: ids.manual,
        actor: { type: "integration", userId: "operator", keyId: "ha" },
      },
      manual: null,
      occupants: [
        {
          lotId: ids.lot,
          quantity: 10,
          age: 1,
          baseVersionId: null,
          privateRevisionId: null,
          stepKey: null,
          limits,
        },
      ],
      proposal: {
        id: "ProductionCentre/villarroya-01-01:12:proposal",
        contextKey: "ProductionCentre/villarroya-01-01:12:context",
        limits,
        deviations: null,
        createdAt: 1795770000000,
        dueAt: 1795773600000,
        overdue: false,
      },
    },
  ],
};
export const createdLot = {
  ...receipt(ids.lot, 11),
  expectedRevision: 10,
  id: ids.lot,
  centreId: snapshot.centreId,
  code: "Lote 1",
  quantity: 10,
  startedOn: "2026-11-26",
  timeZone: "Europe/Madrid",
  startedAt: "2026-11-25T23:00:00Z",
  entry: { id: `${ids.lot}:entry`, locationId: "camera", occurredAt: "2026-11-25T23:00:00Z" },
  actor: { type: "integration", userId: "operator", keyId: "ha" },
  recordedAt: "2026-11-26T12:00:00Z",
  eventType: "LotCreated",
  schemaVersion: 1,
  correlationId: ids.lot,
  causationId: ids.lot,
};
export const movement: Movement = {
  id: ids.movement,
  sequence: 1,
  occurredOn: "2026-11-27",
  occurredAt: "2026-11-26T23:00:00Z",
  sourceLocationId: "camera",
  destinations: [
    {
      locationId: "storage",
      quantity: 5,
      contributions: [{ portionId: `${ids.lot}:entry:0`, quantity: 5 }],
    },
  ],
  mixSources: false,
  notes: "Traslado con control de temperatura\nComprobado en destino",
  actor: { type: "integration", userId: "operator", keyId: "ha" },
  recordedAt: "2026-11-27T12:00:00Z",
  annulled: false,
  lastReceipt: receipt(),
};
export const options: MovementOptions = {
  lotId: ids.lot,
  expectedRevision: 13,
  occurredAt: "2026-11-26T23:00:00Z",
  sequence: 2,
  positions: [{ locationId: "camera", quantity: 10 }],
  portions: [
    {
      id: `${ids.lot}:entry:0`,
      locationId: "camera",
      remaining: 10,
      occurredAt: "2026-11-25T23:00:00Z",
      precision: "exact",
      sequence: 0,
      operationId: `${ids.lot}:entry`,
      movementId: null,
      quantity: 10,
      origins: [],
    },
  ],
};
export function connection(
  respond: (message: Record<string, unknown>) => unknown | Promise<unknown>,
) {
  const sent: Record<string, unknown>[] = [];
  const hass: Hass = {
    states: {},
    async callWS<T>(message: Record<string, unknown>): Promise<T> {
      sent.push(structuredClone(message));
      return (await respond(message)) as T;
    },
  };
  return { hass, sent };
}
