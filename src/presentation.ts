import type { Location, Movement } from "./client";

export const locationName = (locations: Location[], id: string | null) =>
  id === null ? "Entrada" : (locations.find((location) => location.id === id)?.name ?? id);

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
