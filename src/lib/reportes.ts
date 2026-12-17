/** Consultas de reportes. Solo para roles que ven costos (lo verifica cada página). */
import 'server-only';
import { sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';

function filtro(permitidos: number[] | null, col: string): SQL {
  if (permitidos === null) return sql`TRUE`;
  if (!permitidos.length) return sql`FALSE`;
  return sql`${sql.raw(col)} IN (${sql.join(permitidos.map((id) => sql`${id}`), sql`, `)})`;
}

const enRango = (col: string, desde: string, hasta: string) =>
  sql`(${sql.raw(col)} AT TIME ZONE 'America/Bogota')::date BETWEEN ${desde}::date AND ${hasta}::date`;

export type FilaVentas = {
  region_id: number;
  region: string;
  almacen_id: number;
  almacen: string;
  facturas: number;
  total: number;
  base: number;
  iva: number;
  costo: number;
  utilidad: number;
};

/** Ventas por almacén (con su región) en un rango de fechas. Base = subtotal − descuentos (sin IVA). */
export async function ventasPorAlmacen(permitidos: number[] | null, desde: string, hasta: string): Promise<FilaVentas[]> {
  const r = await db.execute(sql`
    SELECT r.id AS region_id, r.nombre AS region, a.id AS almacen_id, a.nombre AS almacen,
           COUNT(f.id)::int AS facturas,
           COALESCE(SUM(f.total), 0)::float AS total,
           COALESCE(SUM(f.subtotal - f.descuento), 0)::float AS base,
           COALESCE(SUM(f.iva), 0)::float AS iva,
           COALESCE(SUM(f.costo_total), 0)::float AS costo,
           COALESCE(SUM(f.subtotal - f.descuento - f.costo_total), 0)::float AS utilidad
    FROM almacenes a
    JOIN regiones r ON r.id = a.region_id
    LEFT JOIN facturas f ON f.almacen_id = a.id AND f.estado = 'EMITIDA' AND ${enRango('f.creado_en', desde, hasta)}
    WHERE a.activo AND ${filtro(permitidos, 'a.id')}
    GROUP BY r.id, r.nombre, a.id, a.nombre
    ORDER BY r.nombre, a.nombre`);
  return r.rows as unknown as FilaVentas[];
}

/** Valor del inventario a costo por almacén (existencias positivas × costo promedio). */
export async function inventarioValorizado(permitidos: number[] | null) {
  const r = await db.execute(sql`
    SELECT r.nombre AS region, a.id AS almacen_id, a.nombre AS almacen,
           COALESCE(SUM(GREATEST(e.cantidad, 0) * e.costo_promedio), 0)::float AS valor_costo,
           COALESCE(SUM(GREATEST(e.cantidad, 0) * COALESCE(e.precio_venta, p.precio_venta)), 0)::float AS valor_venta,
           COUNT(*) FILTER (WHERE e.cantidad > 0)::int AS productos,
           COUNT(*) FILTER (WHERE e.cantidad <= e.stock_minimo AND p.controla_stock)::int AS bajo_minimo
    FROM almacenes a
    JOIN regiones r ON r.id = a.region_id
    LEFT JOIN existencias e ON e.almacen_id = a.id
    LEFT JOIN productos p ON p.id = e.producto_id AND p.activo
    WHERE a.activo AND ${filtro(permitidos, 'a.id')}
    GROUP BY r.nombre, a.id, a.nombre
    ORDER BY r.nombre, a.nombre`);
  return r.rows as unknown as { region: string; almacen_id: number; almacen: string; valor_costo: number; valor_venta: number; productos: number; bajo_minimo: number }[];
}

/** Productos más vendidos en el rango, con su utilidad. */
export async function topProductos(permitidos: number[] | null, desde: string, hasta: string, limite = 15) {
  const r = await db.execute(sql`
    SELECT p.id, p.codigo, p.nombre,
           SUM(i.cantidad)::float AS cantidad,
           SUM(i.subtotal - i.descuento)::float AS venta,
           SUM(ROUND(i.cantidad * i.costo_unit))::float AS costo
    FROM factura_items i
    JOIN facturas f ON f.id = i.factura_id AND f.estado = 'EMITIDA'
    JOIN productos p ON p.id = i.producto_id
    WHERE ${enRango('f.creado_en', desde, hasta)} AND ${filtro(permitidos, 'f.almacen_id')}
    GROUP BY p.id, p.codigo, p.nombre
    ORDER BY venta DESC
    LIMIT ${limite}`);
  return r.rows as unknown as { id: number; codigo: string; nombre: string; cantidad: number; venta: number; costo: number }[];
}

/** Embudo de cotizaciones por almacén: cuántas se hicieron en el rango y cuántas terminaron en venta. */
export async function embudoCotizaciones(permitidos: number[] | null, desde: string, hasta: string) {
  const r = await db.execute(sql`
    SELECT a.nombre AS almacen,
           COUNT(c.id)::int AS hechas,
           COUNT(c.id) FILTER (WHERE c.estado = 'FACTURADA')::int AS facturadas,
           COUNT(c.id) FILTER (WHERE c.estado = 'PENDIENTE' AND c.valida_hasta >= (now() AT TIME ZONE 'America/Bogota')::date)::int AS vigentes,
           COUNT(c.id) FILTER (WHERE c.estado = 'PENDIENTE' AND c.valida_hasta < (now() AT TIME ZONE 'America/Bogota')::date)::int AS vencidas,
           COUNT(c.id) FILTER (WHERE c.estado = 'ANULADA')::int AS anuladas,
           COALESCE(SUM(c.total), 0)::float AS valor_cotizado,
           COALESCE(SUM(c.total) FILTER (WHERE c.estado = 'FACTURADA'), 0)::float AS valor_facturado
    FROM almacenes a
    LEFT JOIN cotizaciones c ON c.almacen_id = a.id AND ${enRango('c.creado_en', desde, hasta)}
    WHERE a.activo AND ${filtro(permitidos, 'a.id')}
    GROUP BY a.nombre
    ORDER BY a.nombre`);
  return r.rows as unknown as {
    almacen: string;
    hechas: number;
    facturadas: number;
    vigentes: number;
    vencidas: number;
    anuladas: number;
    valor_cotizado: number;
    valor_facturado: number;
  }[];
}

/** Ventas por día (para la gráfica del panel). */
export async function ventasPorDia(permitidos: number[] | null, desde: string, hasta: string) {
  const r = await db.execute(sql`
    SELECT d::date::text AS dia,
           COALESCE(SUM(f.total), 0)::float AS total
    FROM generate_series(${desde}::date, ${hasta}::date, interval '1 day') d
    LEFT JOIN facturas f ON f.estado = 'EMITIDA' AND (f.creado_en AT TIME ZONE 'America/Bogota')::date = d::date
         AND ${filtro(permitidos, 'f.almacen_id')}
    GROUP BY d ORDER BY d`);
  return r.rows as unknown as { dia: string; total: number }[];
}
