# Registros Cámaras — Tarjetas

Tarjetas de Home Assistant para **Registros Cámaras 2**, mantenidas en
[Siroguh/registros_camaras_cards](https://github.com/Siroguh/registros_camaras_cards).
Requiere la [integración Registros Cámaras](https://github.com/Siroguh/registros_camaras_home_assistant)
**2.0.0 o posterior** y Home Assistant **2026.10.3+**.

## Instalar

Añade este repositorio personalizado en HACS como **Dashboard**, instala y recarga
el navegador. En HA 2026.11+ se puede utilizar la Marketplace integrada. No se ha
solicitado la inclusión en el catálogo público. Un solo recurso ES module:

```yaml
url: /hacsfiles/registros_camaras_cards/registros-camaras-cards.js
type: module
```

Las tres tarjetas tienen editor visual y aparecen en **Añadir tarjeta**:

- `custom:registros-camera-card`: lecturas físicas de HA, consigna efectiva,
  propuesta exacta, revisión/confirmación, consigna manual con inicio/fin,
  edición/finalización y listado de lotes.
- `custom:registros-lot-card`: código, cantidad y día local de inicio.
- `custom:registros-movement-card`: búsqueda paginada, disponibilidad por fecha,
  traslado completo/parcial, reparto, mezcla, procedencias e historial con
  correcciones auditadas y motivo obligatorio.

Incluyen estilos adaptados al tema HA, diálogos, alturas de popups,
scroll de formularios, botones fijos, adaptación al teclado móvil, mensajes
accesibles y restauración de foco. Las lecturas físicas nunca se sustituyen por
las consignas. Toda validación de stock y calendario permanece en el servidor.

## Configuración

```yaml
type: custom:registros-camera-card
entry_id: ID_DE_LA_ENTRADA
location_id: villarroya-01-01-102
title: 102 Salado
temperature_entity: sensor.camara_102_temperature
humidity_entity: sensor.camara_102_humidity
```

Las tarjetas de lote y movimiento solo requieren `type` y `entry_id`; `title` es
opcional. Selecciona la conexión y cámara desde el editor visual. No se incluyen
direcciones de servidor ni claves en YAML: se guardan únicamente en la integración.

## Servicios y comandos

`src/client.ts` ofrece métodos tipados para las **acciones nativas** de HA,
mediante `call_service` con `return_response`. Las tarjetas consumen directamente
las ubicaciones, consignas, porciones, movimientos y recibos del contrato actual.

La revisión del centro y el ID de propuesta son los mostrados al usuario al abrir
el formulario. No se refresca silenciosamente la revisión al confirmar. Cada
comando tiene un UUID, revisión y contenido congelados durante los reintentos del formulario; una corrección
tiene un UUID nuevo distinto del movimiento original. Un conflicto requiere
actualizar y volver a revisar. Si se pierde la conexión tras enviar, reintenta desde
el mismo formulario para recuperar el recibo. Los campos quedan bloqueados mientras
el resultado es incierto. Después de recibir la aceptación, un fallo al actualizar
la vista se comunica por separado y solo se reintenta la lectura.
Los rechazos definitivos usan el código nativo de HA `service_validation_error`,
independientemente del idioma del mensaje. Un rechazo posterior a un resultado
incierto conserva el comando original hasta recuperar su recibo.

Las consignas manuales requieren un motivo. Al sustituir una consigna vigente,
el nuevo intervalo empieza cuando el servidor acepta el cambio. Las correcciones
de movimiento conservan las notas, la mezcla y las procedencias documentadas.
El indicador «Corregido» compara el UUID del movimiento con el comando de su último
recibo: el handler actual `createMovement` usa el UUID de creación como ID del
movimiento. No representa una fecha de corrección.

El servidor puede devolver `pending` mientras reconcilia o proyecta el estado:
se muestra un mensaje, nunca una cámara vacía o un historial inventado.
La integración conserva la última consigna automática hasta confirmación explícita.

Configura primero la integración con la URL del servidor y selecciona su conexión
en el editor de cada tarjeta. Los sensores físicos de temperatura y humedad se
seleccionan por separado. Bubble Card puede alojar las tarjetas en sus popups;
los límites incluyen `active_lots` para mostrar indicadores solo en cámaras ocupadas.
Mantén un único recurso de estas tarjetas en el dashboard.

## Desarrollo y releases

```sh
pnpm install --frozen-lockfile
pnpm check
```

El build produce `dist/registros-camaras-cards.js` y copia el recurso a la raíz para
instalación HACS. No añadas credenciales al bundle. Los tests verifican contratos
nativos, recibos, revisión exacta, reintentos congelados, estado pendiente, notas
y procedencias de corrección. Las fuentes y los tests pasan lint y TypeScript.
Las etiquetas `v*` disparan validación y release automática del recurso compilado.
