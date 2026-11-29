/** A native HA service_validation_error proves this attempt was rejected. */
export class CommandRejected extends Error {}

/** Freeze uncertain writes; only a confirmed rejection allows a newly reviewed revision. */
export class ReviewedCommand<T extends object, R = unknown> {
  private submitted?: { payload: T; expected_revision: number; command_id: string };
  private outcome: "new" | "uncertain" | "rejected" | "accepted" = "new";
  private result?: R;
  private revision: number;
  constructor(revision: number) {
    this.revision = revision;
  }
  get uncertain() {
    return this.outcome === "uncertain";
  }
  get accepted() {
    return this.outcome === "accepted";
  }
  assertEditable() {
    if (this.uncertain)
      throw new Error("Resultado incierto: reintenta el envío para recuperar el recibo original.");
  }
  review(revision: number) {
    this.assertEditable();
    if (this.accepted) throw new Error("Comando aceptado. Inicia una nueva operación.");
    this.revision = revision;
    this.submitted = undefined;
    this.outcome = "new";
  }
  async send(
    payload: T,
    send: (command: NonNullable<typeof this.submitted>) => Promise<R>,
  ): Promise<R> {
    if (this.accepted) return this.result!;
    if (this.outcome === "rejected")
      throw new Error("Actualiza la revisión y revisa los datos antes de volver a enviar.");
    this.submitted ??= {
      payload: structuredClone(payload),
      expected_revision: this.revision,
      command_id: crypto.randomUUID(),
    };
    const wasUncertain = this.uncertain;
    this.outcome = "uncertain";
    try {
      this.result = await send(structuredClone(this.submitted));
      this.outcome = "accepted";
      return this.result;
    } catch (error) {
      if (error instanceof CommandRejected) {
        if (!wasUncertain) this.outcome = "rejected";
        else
          throw new Error(
            `Resultado todavía incierto. Vuelve a enviar este formulario para reintentar el comando original, sin cambiar sus datos. Último intento: ${error.message}`,
            { cause: error },
          );
      }
      throw error;
    }
  }
}
