import type { Location, Movement } from "./client";

export const locationName = (locations: Location[], id: string | null) =>
  id === null
    ? "Entrada"
    : (locations.find((location) => location.id === id)?.name ?? "Ubicación no disponible");

const numberFormat = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 20 });
export const quantity = (value: number) => numberFormat.format(value);
export const pieces = (value: number) => `${quantity(value)} ${value === 1 ? "pieza" : "piezas"}`;

// Calendar dates must not pass through the browser's timezone.
export function calendarDate(value: string) {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return parts ? `${parts[3]}/${parts[2]}/${parts[1]}` : value;
}

export function timestamp(value: string | number) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Fecha no disponible";
  return `${new Intl.DateTimeFormat("es-ES", {
    timeZone: "Europe/Madrid",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)} (Madrid)`;
}

export function sensorName(name: string) {
  if (!name.startsWith("sensor.")) return name;
  const entity = name.slice(7);
  const metric = entity.endsWith("_temperature")
    ? "Temperatura"
    : entity.endsWith("_humidity")
      ? "Humedad"
      : "Sensor";
  const place = entity
    .replace(/_(temperature|humidity)$/, "")
    .replace(/^camara_/, "Cámara ")
    .replace(/^secadero_/, "Secadero ")
    .replaceAll("_", " ");
  return `${metric} · ${place}`;
}

// The production API's createMovement handler sets movementId = payload.commandId
// (registros_camaras2/apps/api/src/handlers/production.ts). Subsequent
// correction receipts retain that ID and carry their own command UUID.
export const isCorrected = (movement: Movement) =>
  movement.sourceLocationId !== null && movement.lastReceipt.commandId !== movement.id;

export function requireCorrectionProvenance(movement: Movement) {
  if (
    !movement.mixSources &&
    movement.destinations.some(
      (destination) =>
        !destination.contributions?.length ||
        destination.contributions.reduce((sum, contribution) => sum + contribution.quantity, 0) !==
          destination.quantity,
    )
  )
    throw new Error("El movimiento no contiene las procedencias necesarias para corregirlo.");
}
