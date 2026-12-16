# Control de Almacenes — v2

Sistema de **inventario y facturación** para varios almacenes organizados por regiones.
Hecho desde cero con **Next.js 16 + Tailwind CSS 4 + PostgreSQL** (Drizzle ORM), listo para
desplegar en **Railway** desde GitHub.

> La versión anterior (Express + EJS) sigue en la rama `main` y en el historial de git.

## Organización

```
Región (Santa Marta, Valledupar…)
 └── Almacén (con su NIT, dirección, prefijo de factura y consecutivos propios)
      ├── Cajas (Caja 1, Caja 2…)
      └── Personal (cajeros que inician sesión y abren una caja)
```

## Roles

| | Administrador | Contador | Cajero |
|---|:-:|:-:|:-:|
| Alcance | Todo | Todo, o solo su región | Solo su almacén |
| Abrir caja y facturar | ✓ (cualquier caja) | | ✓ |
| Cotizar y convertir cotización en factura | ✓ | | ✓ |
| Ver facturas y cotizaciones | ✓ | ✓ | ✓ (su almacén) |
| Ver existencias | ✓ | ✓ | ✓ (sin costos) |
| **Ver precio de costo, valor del inventario y utilidad** | ✓ | ✓ | **Nunca** |
| Entradas de mercancía (fijan el costo) y ajustes | ✓ | ✓ | |
| Anular facturas | ✓ | ✓ | |
| Reportes y cierres de caja de todos | ✓ | ✓ | |
| Catálogo de productos | ✓ | | |
| Regiones, almacenes, cajas y usuarios | ✓ | | |

Las reglas viven en un solo archivo: `src/lib/permisos.ts`. Cada página y cada acción del servidor
las verifica; el menú solo esconde lo que no aplica. Al cajero el servidor **ni siquiera le
envía** las columnas de costo.

## Funcionalidades

- **Inicio de sesión** con usuario y clave (bcrypt + cookie firmada httpOnly de 12 h; freno a
  intentos repetidos). Si el administrador desactiva a alguien, pierde el acceso de inmediato.
- **Caja**: el cajero abre su caja con una base; al cerrar cuenta el efectivo y el sistema le dice
  si cuadra, sobra o falta (base + ventas en efectivo − contado). Una caja no puede estar abierta
  por dos personas, ni una persona en dos cajas.
- **Facturar**: buscador por nombre o código (sin importar tildes; `3*lamina` agrega 3),
  precio y descuento por línea, IVA por producto (0, 5 o 19 %), cliente (o «Consumidor final»),
  pago en efectivo / tarjeta / transferencia o mixto, cálculo de cambio, impresión en carta o
  ticket de 80 mm. Lo que está en pantalla se guarda en el equipo si se va la luz.
- **Cotizaciones**: ver [docs/COTIZACIONES.md](docs/COTIZACIONES.md) — ciclo de vida, conversión a
  factura e indicadores.
- **Inventario por almacén** con **costo promedio ponderado**, kardex de cada producto (cada
  movimiento con su saldo), ajustes por conteo físico, stock mínimo y precio especial por almacén.
- **Entradas de mercancía** (compras) que actualizan existencias y costo.
- **Anulación** de facturas con motivo: devuelve la mercancía al mismo costo con que salió.
- **Panel del administrador**: ventas de hoy y del mes, utilidad y margen, **inventario a precio
  de costo** por región y almacén, cotizaciones por cerrar y ventas de los últimos 30 días.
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

Usuarios de prueba (con `SEED_DEMO=true`, clave `Demo123*`): `contador`, `contador.vup` (solo
Valledupar), `cajero.smc`, `cajero.smr`, `cajero.vup`. El administrador es `ADMIN_USUARIO` /
`ADMIN_CLAVE` (por defecto `admin` / `Admin123*` — **cámbiala**).

Si cambias `src/db/schema.ts`: `npm run db:generate` crea la migración nueva en `drizzle/`.
Pruebas: `npm test`. Revisión de tipos: `npm run lint`.

## Despliegue en Railway

1. En Railway: **New Project → Deploy from GitHub repo** y escoge este repositorio.
2. En el mismo proyecto: **+ New → Database → PostgreSQL**.
3. En el servicio de la aplicación, pestaña **Variables**:
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}` (variable de referencia)
   - `AUTH_SECRET` = un texto largo al azar (`openssl rand -base64 32`)
   - `ADMIN_USUARIO` y `ADMIN_CLAVE` = el primer administrador
   - `TZ` = `America/Bogota`
4. **Settings → Networking → Generate Domain** para tener la URL pública.

5. En **Settings → Deploy** del servicio de la aplicación (Railway ya no lee `railway.json` en
   servicios nuevos; el archivo queda como referencia de estos valores):
   - Pre-deploy command: `npm run db:migrate && npm run db:seed` (crea/actualiza las tablas y el
     administrador; no duplica nada)
   - Start command: `npm run start`
   - Healthcheck path: `/api/salud`

### Despliegue actual

El proyecto `control-almacenes-v2` en Railway tiene la aplicación (servicio `app`, que se
despliega solo con cada push a la rama `claude/happy-ride-a0do9c`) y su PostgreSQL. Para
publicar desde `main`, cambia la rama en *Settings → Source* del servicio.

## Pendiente para siguientes fases

- **Facturación electrónica DIAN**: hoy se emite factura POS/interna. La electrónica requiere un
  proveedor tecnológico autorizado (envío del XML, CUFE, QR); el esquema ya guarda lo necesario
  (cliente con tipo y número de documento, IVA por línea, consecutivo por almacén con prefijo).
- Traslados entre almacenes, devoluciones parciales, cartera (ventas a crédito y abonos),
  gastos de caja, importar catálogo desde Excel, migrar datos del sistema anterior.
