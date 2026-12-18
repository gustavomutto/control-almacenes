# Tienda de Ropa — programa de escritorio

Inventario, facturación y caja para una tienda de **ropa y accesorios**, con **la foto de cada
producto** en todas partes: al vender, en la factura, en el inventario y en los reportes.

Se instala en el computador (Windows, Mac o Linux) y **funciona sin internet**. Todo queda
guardado en ese computador.

## Qué hace

| Pantalla | Para qué sirve |
|---|---|
| **Vender** (F2) | Catálogo en fotos. Tocas la prenda, escoges talla y color (cada botón dice cuántas hay) y queda en la venta. También sirve el lector de código de barras. Descuento por prenda o general (en pesos o en %), cliente opcional, cobro en efectivo con cálculo del cambio, tarjeta, transferencia, Nequi, Daviplata o pago mixto. |
| **Facturas del día** (F3) | Todas las facturas de hoy (o de cualquier fecha) con el total vendido y cuánto entró por cada forma de pago. Buscar por número en todas las fechas, por cliente o por producto. Vista previa de la factura **con las fotos**, reimprimir, guardar en PDF, **devolución / cambio de talla** y anular. |
| **Caja** (F4) | Abrir con la base, anotar gastos, ingresos y retiros, ver cuánto efectivo debe haber, y cerrar **contando billetes y monedas**: dice si cuadra, sobra o falta. Imprime el cierre. Historial de cierres. |
| **Productos** | Crear prendas con foto (escoger archivo, arrastrar, pegar con Ctrl+V o **tomar la foto con la cámara**), referencia, categoría, marca, precio, costo y ganancia. Las tallas y colores se generan solos (marcas S, M, L y Negro, Blanco → 6 combinaciones). Cada talla/color puede tener su propia foto y precio. **Imprime etiquetas** con código de barras y precio. |
| **Inventario** | Existencias por talla y color, lo que está por agotarse, entradas de mercancía (con costo promedio), conteo físico, salidas (dañado, perdido…) y el kardex de cada movimiento. |
| **Clientes** | Datos de contacto, lo que ha comprado y las tallas que más compra. |
| **Reportes** | Ventas netas, ganancia sin IVA, margen, ventas por día, **lo más vendido con fotos**, ventas por categoría, talla, color, forma de pago, vendedor y hora. Valor del inventario. |
| **Ajustes** | Datos y logo de la tienda, formato de factura (ticket 80 mm u hoja carta), IVA, formas de pago, tallas, colores, categorías, usuarios y respaldos. |

Todo lo que es tabla se puede **exportar a Excel**.

### Administrador y vendedores

- El **administrador** ve todo: costos, ganancias, reportes y ajustes.
- El **vendedor** vende, ve las facturas, maneja la caja y consulta productos e inventario,
  pero **nunca ve costos ni ganancias**. En Ajustes decides si puede cambiar precios o dar
  descuentos.

### Facturas

Las facturas salen en **ticket de 80 mm** (impresora térmica) o en **hoja carta** con la foto de
cada prenda, y se pueden **guardar en PDF** para mandarlas por WhatsApp o correo.

> Son facturas de control interno (tipo POS). **No reemplazan la factura electrónica de la
> DIAN** si tu negocio está obligado a emitirla.

## Instalarlo

Los instaladores los arma GitHub automáticamente (archivo
`.github/workflows/tienda-ropa.yml`):

1. En GitHub, entra a la pestaña **Actions** → **Instaladores Tienda de Ropa**.
2. Abre la última ejecución (o toca **Run workflow** para hacer una nueva).
3. Abajo, en **Artifacts**, descarga:
   - `tienda-ropa-windows` → `TiendaDeRopa-Instalador-1.0.0.exe`
   - `tienda-ropa-mac` → `.dmg`
   - `tienda-ropa-linux` → `.AppImage` o `.deb`
4. Ejecuta el instalador. Queda un ícono **Tienda de Ropa** en el escritorio.

Como el instalador no está firmado con un certificado de pago:
- En **Windows** puede salir «Windows protegió su PC»: toca **Más información → Ejecutar de
  todas formas**.
- En **Mac**: clic derecho sobre la app → **Abrir** la primera vez.

La primera vez que se abre, pide el nombre de la tienda y crea tu usuario administrador.

## Respaldos (importante)

Los datos están en la carpeta de datos del programa (Ajustes → Respaldos la muestra; en
Windows es `%APPDATA%\Tienda de Ropa\datos`):

- `tienda.db`: la base de datos (productos, facturas, caja…).
- `imagenes/`: las fotos.
- `respaldos-automaticos/`: una copia diaria de la base (se guardan las últimas 30).

Usa **Ajustes → Hacer respaldo ahora** para copiar todo a una memoria USB o a una carpeta de
Drive/OneDrive. Para pasar la tienda a otro computador: instala el programa allá y usa
**Restaurar un respaldo**.

## Para programadores

Requiere Node.js 18 o más nuevo.

```bash
cd tienda-ropa
npm install
npm start          # abre el programa
npm test           # pruebas de la lógica (ventas, caja, inventario, permisos)
npm run dist:win   # instalador de Windows (mejor en Windows o con el flujo de GitHub)
```

- `main.js`: ventana de Electron, protocolo `tienda://` para la interfaz y las fotos, impresión,
  PDF y respaldos.
- `src/`: base de datos SQLite (sql.js, sin compilar nada nativo), esquema y lógica de negocio
  (`src/servicios/*`). `src/api.js` revisa la sesión y los permisos de cada acción.
- `renderer/`: la interfaz (HTML, CSS y JavaScript sin frameworks).
- Variable `TIENDA_DATOS`: carpeta de datos alterna (útil para pruebas).
