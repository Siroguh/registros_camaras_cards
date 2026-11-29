# Convenciones de las tarjetas Home Assistant

- Usar los modelos actuales del servidor y los servicios nativos de la integración
  `registros_camaras`. No conservar adaptadores, campos ni formatos retirados.
- Las decisiones de negocio y revisiones pertenecen al servidor. Ante un resultado
  incierto, mantener el UUID, revisión y payload exactos; no generar otro comando
  ni cambiar silenciosamente su contenido.
- Conservar el diseño y los controles de los paneles, la accesibilidad y el
  comportamiento de los popups Bubble. Los valores físicos proceden de HA.
- No guardar credenciales ni datos de negocio en almacenamiento del navegador.
- No modificar dependencias externas. Regenerar el bundle mediante el build.
- Ejecutar `pnpm check` y registrar evidencia en Beads del repositorio principal.
  Publicar o instalar únicamente con autorización explícita del usuario.
