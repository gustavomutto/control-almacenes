# Cómo funcionan las cotizaciones

## Qué es una cotización (y qué no es)

Una cotización es **una promesa de precio por un tiempo limitado**. Sirve para que el cliente
decida, compare y vuelva. Por eso:

| | Cotización | Factura |
|---|---|---|
| Mueve inventario | **No** | Sí (descuenta al cobrar) |
| Entra a la caja | **No** | Sí |
| Cuenta en ventas y utilidad | **No** | Sí |
| Tiene fecha de vencimiento | **Sí** (`válida hasta`) | No |
| Se puede corregir | Sí, mientras esté pendiente, conservando su número | No (se anula) |
| Numeración | `COT-1, COT-2…` propia de cada almacén | `PREFIJO-1…` propia de cada almacén |

Que la cotización no aparte mercancía es a propósito: si apartara, un cliente que nunca vuelve
dejaría producto "congelado" que otro sí habría comprado. La mercancía es de quien paga primero;
por eso, al convertirla en factura, el sistema vuelve a revisar existencias.

## Ciclo de vida

```
            ┌──────────── se corrige (el cliente negocia) ────────────┐
            ▼                                                         │
   ┌────────────────┐   se factura    ┌─────────────┐                 │
   │   PENDIENTE    │ ──────────────► │  FACTURADA  │                 │
   │ (vigente)      │ ◄────────────── │             │                 │
   └────────────────┘  se anula la    └─────────────┘                 │
     │        │        factura                                        │
     │        └── pasa «válida hasta» ──► se muestra VENCIDA ─────────┘
     │                                     (puede renovarse corrigiéndola,
     │                                      o facturarse revisando precios)
     └── se anula (con motivo) ──► ANULADA
```

- **PENDIENTE / Vigente**: recién hecha, dentro de su validez.
- **VENCIDA**: es una pendiente cuya fecha pasó. No es un estado guardado: se calcula al mostrarla,
  así que nunca hace falta un proceso nocturno. Corregirla renueva la validez desde hoy.
- **FACTURADA**: se convirtió en factura. Queda enlazada en los dos sentidos
  («Facturada en SMC-25» / «Viene de la cotización COT-7»).
- **ANULADA**: el cliente no la tomó. Se guarda el motivo; no se borra.

## Paso a paso en el sistema

1. **Cotizar** (solo el cajero, en su almacén): se buscan productos igual que al facturar, se ajustan
   cantidades, precios y descuentos por línea, se escoge o crea el cliente y cuántos días vale
   (por defecto, lo que diga el almacén: 15). Se guarda con su número y se imprime.
2. **Seguimiento**: en «Cotizaciones» las pestañas *Vigentes / Vencidas / Facturadas / Anuladas*
   y los indicadores muestran cuánto dinero está por cerrar y qué porcentaje se vuelve venta.
   El inicio del cajero muestra las que están por vencer, para llamar al cliente.
3. **El cliente vuelve**: desde la cotización, botón **Facturar** (requiere tener la caja abierta
   en ese mismo almacén). Se abre la pantalla de cobro con todo cargado:
   - se cobra **al precio cotizado**, que fue lo prometido;
   - si un precio de lista cambió, la línea lo avisa («Precio de lista hoy $ X»);
   - si está vencida, un aviso pide revisar precios;
   - si no alcanza el inventario, la línea lo marca y el servidor no deja cobrar
     (salvo que el almacén permita negativos);
   - todo se puede ajustar antes de cobrar.
4. **Al cobrar**: la factura descuenta inventario, toma el costo del momento para la utilidad y
   la cotización pasa a FACTURADA en la misma transacción. No se puede facturar dos veces la misma.
5. **Si la factura se anula**: la mercancía vuelve y la cotización regresa a PENDIENTE, lista
   para facturarse de nuevo.

## Reglas de seguridad

- Cada almacén solo ve, corrige y factura **sus** cotizaciones (se verifica en el servidor).
- El contador de una región solo ve las de su región; el administrador ve todas.
- Los totales siempre los recalcula el servidor con el IVA del catálogo: el navegador no puede
  mandar un total inventado.
- El costo nunca aparece en la cotización ni en su impresión.

## Indicadores que salen de las cotizaciones

- **Vigentes por cerrar**: valor y cantidad de cotizaciones pendientes y dentro de su validez.
- **Conversión**: facturadas ÷ hechas (últimos 30 días, y por almacén en Reportes).
- **Vendido desde cotizaciones**.
- **Vencidas**: ventas que se perdieron o que hay que recuperar llamando al cliente.

## Ideas para siguientes versiones

- Facturación parcial (el cliente lleva una parte ahora y otra después).
- Enviar la cotización por WhatsApp o correo en PDF.
- Calculadora por metros cuadrados para techos PVC (existía en el sistema anterior), como
  plantilla que llena la cotización.
- Apartar mercancía con anticipo (sería un documento distinto: «pedido» o «separado»).
