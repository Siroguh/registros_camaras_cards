import { CommandRejected } from "./command.ts";

/** The current native HA service contracts. Presentation belongs to the cards. */
export type Hass = {
  callWS<T>(message: Record<string, unknown>): Promise<T>;
  states: Record<string, { state: string; attributes: Record<string, unknown> }>;
  themes?: { darkMode: boolean };
  locale?: { language: string };
};
export type Entry = { id: string; title: string; ready: boolean };
export type Limits = {
  temperature: { min: number; max: number };
  humidity: { min: number; max: number };
};
type Actor =
  | { type: "user"; userId: string }
  | { type: "integration"; userId: string; keyId: string };
type Deviations = { temperature: number; humidity: number };
export type Manual = {
  id: string;
  startsAt: number;
  endsAt: number;
  reason: string;
  limits: Limits;
  actor: Actor;
};
export type Chamber = {
  locationId: string;
  status: "empty" | "no_plan" | "no_phase" | "compatible" | "conflict";
  effective: Limits | null;
  ideal: Limits | null;
  automatic: Limits | null;
  automaticDeviations: Deviations | null;
  automaticId: string | null;
  automaticOrigin: {
    startsAt: number;
    replacesId: string | null;
    confirmationCommandId: string;
    actor: Actor;
  } | null;
  manual: Manual | null;
  proposal: {
    id: string;
    contextKey: string;
    limits: Limits | null;
    deviations: Deviations | null;
    createdAt: number;
    dueAt: number;
    overdue: boolean;
  } | null;
  occupants: {
    lotId: string;
    quantity: number;
    age: number;
    baseVersionId: string | null;
    privateRevisionId: string | null;
    stepKey: string | null;
    limits: Limits | null;
  }[];
};
export type Location = {
  id: string;
  name: string;
  kind: "chamber" | "storage" | "terminal";
  archived: boolean;
  centreId: string;
  description: string | null;
};
export type Snapshot = {
  monitor?: {
    sourceId: string;
    intervalSeconds: number;
    revision: number;
    stage: "idle" | "reserve" | "evaluate" | "ack";
    evaluatedOffset: number | null;
    pendingReports: number;
    requestedAt: number;
    nextAt: number | null;
    error: "source" | "evaluation" | "ack" | "cursor" | null;
  };
  apiVersion: 1;
  status: "ready" | "pending";
  revision: number;
  centreId: string;
  planRevision: number;
  sampledAt: string;
  tasks: unknown[];
  lotCodes: Record<string, string>;
  locations: Location[];
  chambers: Chamber[];
};
export type Lot = { id: string; code: string };
export type LotPage = {
  asOf: string;
  items: { lot: Lot; positions: { location: Location; quantity: number }[] }[];
  nextBefore: number | null;
};
export type Portion = {
  id: string;
  locationId: string;
  remaining: number;
  occurredAt: string;
  precision: "exact" | "mixed";
  sequence: number;
  operationId: string;
  movementId: string | null;
  quantity: number;
  origins: { portionId: string; quantity: number }[];
};
export type MovementOptions = {
  lotId: string;
  expectedRevision: number;
  occurredAt: string;
  sequence: number;
  positions: { locationId: string; quantity: number }[];
  portions: Portion[];
};
export type Destination = {
  locationId: string;
  quantity: number;
  contributions?: { portionId: string; quantity: number }[];
};
export type CommandReceipt = {
  commandId: string;
  eventId: string;
  stream: string;
  version: number;
};
export type Movement = {
  id: string;
  sequence: number;
  occurredOn: string;
  occurredAt: string;
  sourceLocationId: string | null;
  destinations: Destination[];
  mixSources: boolean;
  mixContributions?: { portionId: string; quantity: number }[];
  notes: string;
  actor: Actor;
  recordedAt: string;
  annulled: boolean;
  lastReceipt: CommandReceipt;
};
export type MovementHistory = {
  lotId: string;
  asOf: string;
  operations: Movement[];
  receipt: CommandReceipt;
};
type Projected<T> =
  | { status: "projected"; data: T }
  | { status: "pending"; receipt: CommandReceipt; projectedVersion: number };
export type Command = { command_id: string; expected_revision: number };
export type CreateLot = { code: string; quantity: number; started_on: string };
export type ScheduleManual = {
  location_id: string;
  limits: Limits;
  starts_at: number;
  ends_at: number;
  reason: string;
};
export type ReplaceManual = ScheduleManual & { manual_id: string };
export type CreateMovement = {
  lot_id: string;
  occurred_on: string;
  source_location_id: string;
  mix_sources: boolean;
  destinations: Destination[];
  notes: string;
};
export type CorrectMovement = CreateMovement & { movement_id: string; reason: string };

export async function entries(hass: Hass): Promise<Entry[]> {
  const values = await hass.callWS<{ entry_id: string; title: string; state: string }[]>({
    type: "config_entries/get",
    domain: "registros_camaras",
  });
  return values.map((v) => ({ id: v.entry_id, title: v.title, ready: v.state === "loaded" }));
}

export class NativeClient {
  private hass: Hass;
  private entry: string;
  private verifyContext: () => void;
  constructor(hass: Hass, entry: string, verifyContext: () => void = () => {}) {
    this.hass = hass;
    this.entry = entry;
    this.verifyContext = verifyContext;
  }
  private async call<T>(name: string, data: object = {}): Promise<T> {
    const result = await this.hass.callWS<{ response: T }>({
      type: "call_service",
      domain: "registros_camaras",
      service: name,
      service_data: { config_entry_id: this.entry, ...data },
      return_response: true,
    });
    this.verifyContext();
    return result.response;
  }
  private async command(name: string, data: Command): Promise<CommandReceipt> {
    const receipt = await this.call<CommandReceipt>(name, data).catch((error: unknown) => {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "service_validation_error" &&
        "message" in error &&
        typeof error.message === "string"
      )
        throw new CommandRejected(error.message, { cause: error });
      throw error;
    });
    if (
      receipt?.commandId !== data.command_id ||
      typeof receipt.commandId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        receipt.commandId,
      ) ||
      typeof receipt.stream !== "string" ||
      receipt.stream.length === 0 ||
      !Number.isSafeInteger(receipt.version) ||
      receipt.version < 1 ||
      typeof receipt.eventId !== "string" ||
      receipt.eventId.length === 0 ||
      receipt.eventId.length > 1000
    )
      throw new Error("Recibo no confirmado: reintenta para recuperar el resultado original.");
    return receipt;
  }
  async getSnapshot(): Promise<Snapshot> {
    const value = await this.call<Snapshot>("get_snapshot");
    if (value.apiVersion !== 1 || value.status !== "ready")
      throw new Error("El centro está sincronizando. Actualiza en unos segundos.");
    return value;
  }
  getLots(query: { search?: string; before?: number } = {}): Promise<LotPage> {
    return this.call("get_lots", query);
  }
  getMovementOptions(query: {
    lot_id: string;
    occurred_on: string;
    correcting?: string;
  }): Promise<MovementOptions> {
    return this.call("get_movement_options", query);
  }
  async getMovementHistory(lotId: string): Promise<MovementHistory> {
    const result = await this.call<Projected<MovementHistory>>("get_movement_history", {
      lot_id: lotId,
    });
    if (result.status !== "projected") throw new Error("El historial está sincronizando.");
    return result.data;
  }
  confirmProposal(data: Command & { location_id: string; proposal_id: string }) {
    return this.command("confirm_proposal", data);
  }
  finishManual(data: Command & { location_id: string; manual_id: string; reason: string }) {
    return this.command("finish_manual", data);
  }
  scheduleManual(data: Command & ScheduleManual) {
    return this.command("schedule_manual", data);
  }
  replaceManual(data: Command & ReplaceManual) {
    return this.command("replace_manual", data);
  }
  createLot(data: Command & CreateLot) {
    return this.command("create_lot", data);
  }
  createMovement(data: Command & CreateMovement) {
    return this.command("create_movement", data);
  }
  correctMovement(data: Command & CorrectMovement) {
    return this.command("correct_movement", data);
  }
}
