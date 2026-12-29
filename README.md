# Control de Almacenes — v2

Sistema de **inventario y facturación** para varios almacenes organizados por regiones.
Hecho desde cero con **Next.js 16 + Tailwind CSS 4 + PostgreSQL** (Drizzle ORM), listo para
desplegar en **Railway** desde GitHub.

> La versión anterior (Express + EJS) queda en el historial de git: commit `14aac4d`.

> En [`app-comerciante/`](app-comerciante/README.md) hay una aplicación Android independiente (Mis Cobros).

## Organización

```
Región (Santa Marta, Valledupar…)
 └── Almacén (con su NIT, dirección, prefijo de factura y consecutivos propios)
      ├── Cajas (Caja 1, Caja 2…)
      └── Personal (cajeros que inician sesión y abren una caja)
```

## Roles

| | Administrador | Administrador de ventas (admin2) | Contador | Cajero |
|---|:-:|:-:|:-:|:-:|
| Alcance | Todo | Todo | Todo, o solo su región | Solo su almacén |
| Crear regiones, almacenes, cajas y usuarios (y asignarlos) | ✓ | | | |
| Catálogo unificado y cantidades/costo por almacén, entradas y ajustes | ✓ | | | |
| **Ventas: cuánto se ha vendido hoy (o en un rango) por almacén, caja y forma de pago** | ✓ | ✓ | ✓ | |
| Cierres de caja de todos (contado y diferencias) | ✓ | ✓ | ✓ | |
| Ver facturas | ✓ | ✓ (sin costos) | ✓ | ✓ (su almacén) |
| Ver cotizaciones | ✓ | | ✓ | ✓ (su almacén) |
| Ver existencias | ✓ | | ✓ | ✓ (sin costos) |
| **Ver precio de costo, valor del inventario y utilidad** | ✓ | **Nunca** | ✓ | **Nunca** |
| Anular facturas | ✓ | | ✓ | |
| Reportes de utilidad e inventario valorizado | ✓ | | ✓ | |
| Abrir caja y facturar | | | | ✓ |
| Cotizar y convertir cotización en factura | | | | ✓ |

El administrador **no factura ni cotiza**: organiza la estructura y el inventario. El
administrador de ventas («admin2») solo ve dinero: entra directo a la pantalla **Ventas**, igual
a la pantalla «Cajas» del sistema anterior (atajos Hoy / Ayer / Semana / Mes, filtro por región,
tarjetas por región, tabla almacén → caja con efectivo, tarjeta, transferencia, contado y
diferencia, y descarga para Excel). Se actualiza sola cada minuto cuando el rango incluye hoy.

Las reglas viven en un solo archivo: `src/lib/permisos.ts`. Cada página y cada acción del servidor
las verifica; el menú solo esconde lo que no aplica. Al cajero el servidor **ni siquiera le
envía** las columnas de costo.

## Funcionalidades

- **Inicio de sesión** con usuario y clave (bcrypt + cookie firmada httpOnly de 12 h; freno a
  intentos repetidos). Si el administrador desactiva a alguien, pierde el acceso de inmediato.
- **Horario y caja**: se factura de **7:30 a. m. a 5:30 p. m.** (hora de Colombia; se cambia con
  `HORA_APERTURA` y `HORA_CIERRE`). El cajero abre su caja con una base; **a las 5:30 p. m. el
  sistema cierra solo** todas las cajas abiertas con su efectivo esperado (base + ventas en
  efectivo). Luego el cajero registra lo que contó y el sistema le dice si cuadra, sobra o falta.
  Las cajas no se cierran a mano. Fuera del horario no se abre caja ni se factura.
  Una caja no puede estar abierta por dos personas, ni una persona en dos cajas.
- **Facturar**: buscador por nombre o código (sin importar tildes; `3*lamina` agrega 3),
  precio y descuento por línea, IVA por producto (0, 5 o 19 %), cliente (o «Consumidor final»),
  pago en efectivo / tarjeta / transferencia o mixto, cálculo de cambio, impresión en carta o
  ticket de 80 mm. Lo que está en pantalla se guarda en el equipo si se va la luz.
- **Cotizaciones**: ver [docs/COTIZACIONES.md](docs/COTIZACIONES.md) — ciclo de vida, conversión a
  factura e indicadores.
- **Categorías**: el administrador las crea (o al vuelo desde el producto con «+ Nueva
  categoría…») y cada producto escoge una de la lista; se pueden renombrar o desactivar.
- **Inventario unificado**: el administrador crea cada producto una sola vez y, en su ficha, llena
  una grilla con la **cantidad, costo, precio especial y mínimo de cada almacén**. Cada cambio queda
  en el kardex como ajuste con su motivo. Costo promedio ponderado por almacén en las entradas.
- **Entradas de mercancía** (compras) que actualizan existencias y costo.
- **Anulación** de facturas con motivo: devuelve la mercancía al mismo costo con que salió.
- **Panel del administrador**: vendido hoy, **inventario a precio de costo** por región y
  almacén, utilidad del mes, productos bajo el mínimo, conteo de regiones/almacenes/usuarios/
  productos con accesos directos y ventas de los últimos 30 días.
- **Ventas** (admin, admin2 y contador): ver la sección de roles.
- **Reportes** por rango de fechas: ventas, costo, utilidad y margen por región/almacén,
  inventario valorizado, conversión de cotizaciones, productos más vendidos.
- **Cierres de caja** de todos los almacenes con sus diferencias.

## Reglas de negocio importantes

- **Consecutivos** por almacén (facturas, cotizaciones y entradas), tomados con bloqueo de fila:
  dos cajas cobrando a la vez nunca repiten número.
- Todo lo que cambia dinero o inventario corre en **una transacción**: o queda completo o no queda nada.
- El servidor **recalcula** cada total con el IVA del catálogo; nunca confía en el navegador.
- No se vende sin existencias, salvo que el almacén tenga activado «Permitir vender sin
  existencias».
- La utilidad se calcula **sin IVA**: (subtotal − descuentos) − costo.

## Estructura del código

```
src/
  app/
    login/                 Inicio de sesión
    (app)/                 Todo lo que requiere sesión (menú lateral)
      caja/ facturar/ cotizaciones/ facturas/ inventario/ entradas/
      productos/ clientes/ reportes/ cajas/ admin/
    imprimir/              Hojas imprimibles (factura y cotización)
    api/salud/             Healthcheck para Railway
  components/              Editor de documentos, tablas, formularios
  db/                      Esquema (schema.ts), migración y datos iniciales
  lib/                     Reglas de negocio: facturas, cotizaciones, inventario, caja, permisos
  proxy.ts                 Redirige al login si no hay sesión
drizzle/                   Migraciones SQL generadas
```

## Desarrollo local

Requisitos: Node 20.9+ y PostgreSQL.

```bash
cp .env.example .env        # y llena DATABASE_URL y AUTH_SECRET
npm install
npm run db:migrate
SEED_DEMO=true npm run db:seed   # opcional: regiones, almacenes, cajeros y productos de prueba
npm run dev
```

Usuarios de prueba (con `SEED_DEMO=true`, clave `Demo123*`): `ventas` (administrador de ventas), `contador`, `contador.vup` (solo
Valledupar), `cajero.smc`, `cajero.smr`, `cajero.vup`. El administrador es `ADMIN_USUARIO` /
`ADMIN_CLAVE` (por defecto `admin` / `Admin123*` — **cámbiala**). Si defines `ADMIN2_CLAVE`, el
seed crea también el administrador de ventas `ADMIN2_USUARIO` (por defecto `admin2`).

Si cambias `src/db/schema.ts`: `npm run db:generate` crea la migración nueva en `drizzle/`.
Pruebas: `npm test`. Revisión de tipos: `npm run lint`.

## Despliegue en Railway

1. En Railway: **New Project → Deploy from GitHub repo** y escoge este repositorio.
2. En el mismo proyecto: **+ New → Database → PostgreSQL**.
3. En el servicio de la aplicación, pestaña **Variables**:
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}` (variable de referencia)
   - `AUTH_SECRET` = un texto largo al azar (`openssl rand -base64 32`)
   - `ADMIN_USUARIO` y `ADMIN_CLAVE` = el primer administrador
   - `ADMIN_RESTABLECER` = `true` solo si se olvidó la clave del administrador: en el siguiente
     despliegue queda con `ADMIN_CLAVE`. Después se vuelve a poner en `false`.
   - `ADMIN2_USUARIO` y `ADMIN2_CLAVE` = el administrador de ventas (opcional)
   - `HORA_APERTURA` y `HORA_CIERRE` (opcionales, por defecto `07:30` y `17:30`)
   - `TZ` = `America/Bogota`
4. **Settings → Networking → Generate Domain** para tener la URL pública.

5. En **Settings → Deploy** del servicio de la aplicación (Railway ya no lee `railway.json` en
   servicios nuevos; el archivo queda como referencia de estos valores):
   - Pre-deploy command: `npm run db:migrate && npm run db:seed` (crea/actualiza las tablas y el
     administrador; no duplica nada)
   - Start command: `npm run start`
   - Healthcheck path: `/api/salud`

### Despliegue actual

El proyecto `control-almacenes-produccion` en Railway tiene la aplicación, que se despliega sola con cada
push a `main`, y su propio PostgreSQL. Las migraciones de esta versión **no** se pueden correr sobre
la base de la versión anterior: los nombres de las tablas chocan.

## Sitio de demostración

Para mostrarle el sistema a un cliente sin tocar los datos reales hay un proyecto aparte en
Railway (`control-almacenes-demo`) con su propia base, la misma aplicación y el usuario
**`demo` / `demo`** (administrador completo).

`npm run db:demo` llena esa base con una operación ficticia: cuatro almacenes en dos regiones,
seis cajeros, 28 productos, clientes, unas 2.000 facturas en 30 días, cotizaciones y cierres de
caja. Solo corre con `SITIO_DEMO=true`; en cualquier otra base no hace nada.

- Si los datos son de otro día, **borra la base entera** y la genera de nuevo. Así cada día
  empieza limpia aunque el visitante haya cambiado cosas.
- Si ya son de hoy, agrega las ventas del día hasta la hora actual.

En el proyecto demo:
- Servicio `app`: pre-deploy `npm run db:demo`; variables `SITIO_DEMO=true`, `DEMO_CLAVE`,
  `ADMIN_CLAVE`, `AUTH_SECRET`, `DATABASE_URL`, `TZ`.
- Servicio `demo-cron`: el mismo repositorio, start command `npm run db:demo`, cron cada hora,
  con las mismas variables de base de datos.

## Pendiente para siguientes fases

- **Facturación electrónica DIAN**: hoy se emite factura POS/interna. La electrónica requiere un
  proveedor tecnológico autorizado (envío del XML, CUFE, QR); el esquema ya guarda lo necesario
  (cliente con tipo y número de documento, IVA por línea, consecutivo por almacén con prefijo).
- Traslados entre almacenes, devoluciones parciales, cartera (ventas a crédito y abonos),
  gastos de caja, importar catálogo desde Excel, migrar datos del sistema anterior.
