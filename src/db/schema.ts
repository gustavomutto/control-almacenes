/**
 * Esquema de la base de datos.
 *
 * Estructura de la organización:
 *   Región (Santa Marta, Valledupar…) → Almacenes → Cajas
 *   Usuarios con rol ADMIN, CONTADOR o CAJERO.
 *
 * Reglas de dinero:
 *   - Todos los valores son pesos colombianos y se redondean a pesos enteros.
 *   - El costo vive en `existencias.costo_promedio` (promedio ponderado por almacén) y se
 *     copia en cada línea de factura (`costo_unit`) como foto del momento de la venta.
 *   - El cajero nunca recibe columnas de costo: las consultas de su rol no las seleccionan.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// numeric llega como string desde Postgres; lo pedimos como número.
const dinero = (nombre: string) => numeric(nombre, { precision: 14, scale: 2, mode: 'number' });
const cantidad = (nombre: string) => numeric(nombre, { precision: 14, scale: 3, mode: 'number' });
const porcentaje = (nombre: string) => numeric(nombre, { precision: 5, scale: 2, mode: 'number' });
const creado = () => timestamp('creado_en', { withTimezone: true }).notNull().defaultNow();

// VENTAS = «administrador de ventas» (admin2): solo ve el dinero que entra, sin costos.
export const rolEnum = pgEnum('rol', ['ADMIN', 'CONTADOR', 'CAJERO', 'VENTAS']);
export const estadoCotizacionEnum = pgEnum('estado_cotizacion', ['PENDIENTE', 'FACTURADA', 'ANULADA']);
export const estadoFacturaEnum = pgEnum('estado_factura', ['EMITIDA', 'ANULADA']);
export const metodoPagoEnum = pgEnum('metodo_pago', ['EFECTIVO', 'TARJETA', 'TRANSFERENCIA']);
export const tipoMovimientoEnum = pgEnum('tipo_movimiento', [
  'ENTRADA',
  'VENTA',
  'ANULACION_VENTA',
  'AJUSTE',
]);
export const tipoConsecutivoEnum = pgEnum('tipo_consecutivo', ['FACTURA', 'COTIZACION', 'ENTRADA']);

// ─────────────────────────── Organización ───────────────────────────

export const regiones = pgTable('regiones', {
  id: serial('id').primaryKey(),
  nombre: text('nombre').notNull().unique(),
  activo: boolean('activo').notNull().default(true),
  creadoEn: creado(),
});

export const almacenes = pgTable(
  'almacenes',
  {
    id: serial('id').primaryKey(),
    regionId: integer('region_id')
      .notNull()
      .references(() => regiones.id),
    nombre: text('nombre').notNull().unique(),
    nit: text('nit').notNull().default(''),
    direccion: text('direccion').notNull().default(''),
    telefono: text('telefono').notNull().default(''),
    prefijoFactura: text('prefijo_factura').notNull().default('FV'),
    piePagina: text('pie_pagina').notNull().default(''),
    // Si es true se puede vender aunque el sistema diga que no hay existencias.
    permiteNegativos: boolean('permite_negativos').notNull().default(false),
    // Días que vale una cotización si el cajero no dice otra cosa.
    diasValidezCotizacion: integer('dias_validez_cotizacion').notNull().default(15),
    activo: boolean('activo').notNull().default(true),
    creadoEn: creado(),
  },
  (t) => [index('idx_almacenes_region').on(t.regionId)],
);

export const cajas = pgTable(
  'cajas',
  {
    id: serial('id').primaryKey(),
    almacenId: integer('almacen_id')
      .notNull()
      .references(() => almacenes.id),
    nombre: text('nombre').notNull(),
    activo: boolean('activo').notNull().default(true),
    creadoEn: creado(),
  },
  (t) => [uniqueIndex('uq_cajas_almacen_nombre').on(t.almacenId, t.nombre)],
);

export const usuarios = pgTable(
  'usuarios',
  {
    id: serial('id').primaryKey(),
    nombre: text('nombre').notNull(),
    usuario: text('usuario').notNull().unique(),
    claveHash: text('clave_hash').notNull(),
    rol: rolEnum('rol').notNull(),
    // CONTADOR: si tiene región, solo ve esa región; si no, ve todo.
    regionId: integer('region_id').references(() => regiones.id),
    // CAJERO: obligatorio, es el almacén donde trabaja.
    almacenId: integer('almacen_id').references(() => almacenes.id),
    activo: boolean('activo').notNull().default(true),
    ultimoIngreso: timestamp('ultimo_ingreso', { withTimezone: true }),
    creadoEn: creado(),
  },
  (t) => [index('idx_usuarios_almacen').on(t.almacenId)],
);

// ─────────────────────────── Catálogo e inventario ───────────────────────────

/** Categorías del catálogo. Las crea el administrador y al crear un producto se escoge una. */
export const categorias = pgTable('categorias', {
  id: serial('id').primaryKey(),
  nombre: text('nombre').notNull().unique(),
  activo: boolean('activo').notNull().default(true),
  creadoEn: creado(),
});

export const productos = pgTable('productos', {
  id: serial('id').primaryKey(),
  codigo: text('codigo').notNull().unique(),
  nombre: text('nombre').notNull(),
  unidad: text('unidad').notNull().default('UND'),
  categoriaId: integer('categoria_id').references(() => categorias.id),
  // Precio de venta antes de IVA. Cada almacén puede tener el suyo en `existencias`.
  precioVenta: dinero('precio_venta').notNull().default(0),
  ivaPct: porcentaje('iva_pct').notNull().default(0),
  controlaStock: boolean('controla_stock').notNull().default(true),
  activo: boolean('activo').notNull().default(true),
  creadoEn: creado(),
});

/** Lo que hay de cada producto en cada almacén, y a qué costo. */
export const existencias = pgTable(
  'existencias',
  {
    id: serial('id').primaryKey(),
    almacenId: integer('almacen_id')
      .notNull()
      .references(() => almacenes.id),
    productoId: integer('producto_id')
      .notNull()
      .references(() => productos.id),
    cantidad: cantidad('cantidad').notNull().default(0),
    costoPromedio: dinero('costo_promedio').notNull().default(0),
    // Precio especial de este almacén; null = usa el del catálogo.
    precioVenta: dinero('precio_venta'),
    stockMinimo: cantidad('stock_minimo').notNull().default(0),
  },
  (t) => [uniqueIndex('uq_existencias').on(t.almacenId, t.productoId)],
);

/** Kardex: cada cambio de existencias deja su renglón con el saldo que quedó. */
export const movimientos = pgTable(
  'movimientos',
  {
    id: serial('id').primaryKey(),
    almacenId: integer('almacen_id')
      .notNull()
      .references(() => almacenes.id),
    productoId: integer('producto_id')
      .notNull()
      .references(() => productos.id),
    tipo: tipoMovimientoEnum('tipo').notNull(),
    cantidad: cantidad('cantidad').notNull(), // con signo: + entra, − sale
    costoUnit: dinero('costo_unit').notNull().default(0),
    saldo: cantidad('saldo').notNull(),
    facturaId: integer('factura_id'),
    entradaId: integer('entrada_id'),
    nota: text('nota').notNull().default(''),
    usuarioId: integer('usuario_id').references(() => usuarios.id),
    creadoEn: creado(),
  },
  (t) => [index('idx_mov_almacen_producto').on(t.almacenId, t.productoId, t.creadoEn)],
);

/** Entrada de mercancía (compra a proveedor). Es la que fija el costo. */
export const entradas = pgTable('entradas', {
  id: serial('id').primaryKey(),
  almacenId: integer('almacen_id')
    .notNull()
    .references(() => almacenes.id),
  numero: integer('numero').notNull(),
  proveedor: text('proveedor').notNull().default(''),
  documentoProveedor: text('documento_proveedor').notNull().default(''),
  nota: text('nota').notNull().default(''),
  total: dinero('total').notNull().default(0),
  usuarioId: integer('usuario_id').references(() => usuarios.id),
  creadoEn: creado(),
});

export const entradaItems = pgTable('entrada_items', {
  id: serial('id').primaryKey(),
  entradaId: integer('entrada_id')
    .notNull()
    .references(() => entradas.id, { onDelete: 'cascade' }),
  productoId: integer('producto_id')
    .notNull()
    .references(() => productos.id),
  cantidad: cantidad('cantidad').notNull(),
  costoUnit: dinero('costo_unit').notNull(),
  total: dinero('total').notNull(),
});

// ─────────────────────────── Clientes ───────────────────────────

export const clientes = pgTable('clientes', {
  id: serial('id').primaryKey(),
  tipoDocumento: text('tipo_documento').notNull().default('CC'),
  documento: text('documento').notNull().unique(),
  nombre: text('nombre').notNull(),
  telefono: text('telefono').notNull().default(''),
  email: text('email').notNull().default(''),
  direccion: text('direccion').notNull().default(''),
  creadoEn: creado(),
});

// ─────────────────────────── Consecutivos ───────────────────────────

/** Numeración propia de cada almacén. Se bloquea la fila (FOR UPDATE) al tomar un número. */
export const consecutivos = pgTable(
  'consecutivos',
  {
    almacenId: integer('almacen_id')
      .notNull()
      .references(() => almacenes.id),
    tipo: tipoConsecutivoEnum('tipo').notNull(),
    siguiente: integer('siguiente').notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.almacenId, t.tipo] })],
);

// ─────────────────────────── Caja ───────────────────────────

/** Turno: un cajero abre una caja con una base y la cierra contando el efectivo. */
export const turnosCaja = pgTable(
  'turnos_caja',
  {
    id: serial('id').primaryKey(),
    cajaId: integer('caja_id')
      .notNull()
      .references(() => cajas.id),
    usuarioId: integer('usuario_id')
      .notNull()
      .references(() => usuarios.id),
    baseInicial: dinero('base_inicial').notNull().default(0),
    abiertoEn: timestamp('abierto_en', { withTimezone: true }).notNull().defaultNow(),
    cerradoEn: timestamp('cerrado_en', { withTimezone: true }),
    efectivoEsperado: dinero('efectivo_esperado'),
    efectivoContado: dinero('efectivo_contado'),
    diferencia: dinero('diferencia'),
    /** true = la cerró el sistema a la hora de cierre; el cajero registra después lo contado. */
    cierreAutomatico: boolean('cierre_automatico').notNull().default(false),
    notas: text('notas').notNull().default(''),
  },
  (t) => [
    // Una caja no puede tener dos turnos abiertos, ni un cajero dos cajas a la vez.
    uniqueIndex('uq_turno_abierto_caja').on(t.cajaId).where(sql`cerrado_en IS NULL`),
    uniqueIndex('uq_turno_abierto_usuario').on(t.usuarioId).where(sql`cerrado_en IS NULL`),
  ],
);

// ─────────────────────────── Cotizaciones ───────────────────────────

export const cotizaciones = pgTable(
  'cotizaciones',
  {
    id: serial('id').primaryKey(),
    almacenId: integer('almacen_id')
      .notNull()
      .references(() => almacenes.id),
    numero: integer('numero').notNull(),
    clienteId: integer('cliente_id')
      .notNull()
      .references(() => clientes.id),
    usuarioId: integer('usuario_id')
      .notNull()
      .references(() => usuarios.id),
    validaHasta: date('valida_hasta', { mode: 'string' }).notNull(),
    estado: estadoCotizacionEnum('estado').notNull().default('PENDIENTE'),
    subtotal: dinero('subtotal').notNull().default(0),
    descuento: dinero('descuento').notNull().default(0),
    iva: dinero('iva').notNull().default(0),
    total: dinero('total').notNull().default(0),
    notas: text('notas').notNull().default(''),
    anuladaEn: timestamp('anulada_en', { withTimezone: true }),
    motivoAnulacion: text('motivo_anulacion').notNull().default(''),
    creadoEn: creado(),
  },
  (t) => [
    uniqueIndex('uq_cotizaciones_numero').on(t.almacenId, t.numero),
    index('idx_cotizaciones_estado').on(t.almacenId, t.estado),
  ],
);

export const cotizacionItems = pgTable('cotizacion_items', {
  id: serial('id').primaryKey(),
  cotizacionId: integer('cotizacion_id')
    .notNull()
    .references(() => cotizaciones.id, { onDelete: 'cascade' }),
  productoId: integer('producto_id')
    .notNull()
    .references(() => productos.id),
  descripcion: text('descripcion').notNull(),
  cantidad: cantidad('cantidad').notNull(),
  precioUnit: dinero('precio_unit').notNull(),
  descuentoPct: porcentaje('descuento_pct').notNull().default(0),
  ivaPct: porcentaje('iva_pct').notNull().default(0),
  subtotal: dinero('subtotal').notNull(),
  descuento: dinero('descuento').notNull(),
  iva: dinero('iva').notNull(),
  total: dinero('total').notNull(),
});

// ─────────────────────────── Facturas ───────────────────────────

export const facturas = pgTable(
  'facturas',
  {
    id: serial('id').primaryKey(),
    almacenId: integer('almacen_id')
      .notNull()
      .references(() => almacenes.id),
    cajaId: integer('caja_id')
      .notNull()
      .references(() => cajas.id),
    turnoId: integer('turno_id')
      .notNull()
      .references(() => turnosCaja.id),
    prefijo: text('prefijo').notNull(),
    numero: integer('numero').notNull(),
    clienteId: integer('cliente_id')
      .notNull()
      .references(() => clientes.id),
    usuarioId: integer('usuario_id')
      .notNull()
      .references(() => usuarios.id),
    cotizacionId: integer('cotizacion_id').references(() => cotizaciones.id),
    estado: estadoFacturaEnum('estado').notNull().default('EMITIDA'),
    subtotal: dinero('subtotal').notNull().default(0),
    descuento: dinero('descuento').notNull().default(0),
    iva: dinero('iva').notNull().default(0),
    total: dinero('total').notNull().default(0),
    // Solo ADMIN y CONTADOR ven estas dos columnas.
    costoTotal: dinero('costo_total').notNull().default(0),
    recibido: dinero('recibido').notNull().default(0),
    cambio: dinero('cambio').notNull().default(0),
    notas: text('notas').notNull().default(''),
    anuladaPor: integer('anulada_por').references(() => usuarios.id),
    anuladaEn: timestamp('anulada_en', { withTimezone: true }),
    motivoAnulacion: text('motivo_anulacion').notNull().default(''),
    creadoEn: creado(),
  },
  (t) => [
    uniqueIndex('uq_facturas_numero').on(t.almacenId, t.numero),
    index('idx_facturas_fecha').on(t.almacenId, t.creadoEn),
    index('idx_facturas_turno').on(t.turnoId),
    index('idx_facturas_cotizacion').on(t.cotizacionId),
  ],
);

export const facturaItems = pgTable('factura_items', {
  id: serial('id').primaryKey(),
  facturaId: integer('factura_id')
    .notNull()
    .references(() => facturas.id, { onDelete: 'cascade' }),
  productoId: integer('producto_id')
    .notNull()
    .references(() => productos.id),
  descripcion: text('descripcion').notNull(),
  cantidad: cantidad('cantidad').notNull(),
  precioUnit: dinero('precio_unit').notNull(),
  descuentoPct: porcentaje('descuento_pct').notNull().default(0),
  ivaPct: porcentaje('iva_pct').notNull().default(0),
  subtotal: dinero('subtotal').notNull(),
  descuento: dinero('descuento').notNull(),
  iva: dinero('iva').notNull(),
  total: dinero('total').notNull(),
  costoUnit: dinero('costo_unit').notNull().default(0),
});

export const facturaPagos = pgTable('factura_pagos', {
  id: serial('id').primaryKey(),
  facturaId: integer('factura_id')
    .notNull()
    .references(() => facturas.id, { onDelete: 'cascade' }),
  metodo: metodoPagoEnum('metodo').notNull(),
  valor: dinero('valor').notNull(),
  referencia: text('referencia').notNull().default(''),
});

export type Rol = (typeof rolEnum.enumValues)[number];
export type MetodoPago = (typeof metodoPagoEnum.enumValues)[number];
