/**
 * «Cuánto entró de dinero»: ventas por región, almacén y caja, por forma de pago, con los
 * cierres de caja. No toca costos: lo puede ver el administrador de ventas (rol VENTAS).
 */
import 'server-only';
import { sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { hoyISO, sumarDias } from './formato';
import { cerrarCajasVencidas } from './caja';

export type FilaCaja = {
  region_id: number;
  region: string;
  almacen_id: number;
  almacen: string;
  caja_id: number;
  caja: string;
  cajeros: string | null;
  facturas: number;
  anuladas: number;
  total: number;
  efectivo: number;
  tarjeta: number;
  transferencia: number;
  /** Turnos abiertos en el rango que siguen sin cerrar. */
  abiertos: number;
  /** Turnos cerrados con conteo registrado (de ellos salen contado y diferencia). */
  cerrados: number;
  /** Turnos que el sistema cerró solo y a los que aún no les registran lo contado. */
  sin_contar: number;
  /** Suma de lo contado y de las diferencias de los turnos ya cerrados. */
  contado: number | null;
  diferencia: number | null;
  ultima_venta: string | null;
};

const enRango = (col: string, desde: string, hasta: string) =>
  sql`(${sql.raw(col)} AT TIME ZONE 'America/Bogota')::date BETWEEN ${desde}::date AND ${hasta}::date`;

function filtro(permitidos: number[] | null, regionId: number | null): SQL {
  const partes: SQL[] = [sql`a.activo`];
  if (permitidos !== null) {
    partes.push(permitidos.length ? sql`a.id IN (${sql.join(permitidos.map((id) => sql`${id}`), sql`, `)})` : sql`FALSE`);
  }
  if (regionId) partes.push(sql`a.region_id = ${regionId}`);
  return sql.join(partes, sql` AND `);
}

/** Una fila por caja (las inactivas solo si vendieron en el rango). */
export async function ventasPorCaja(permitidos: number[] | null, desde: string, hasta: string, regionId: number | null = null): Promise<FilaCaja[]> {
  await cerrarCajasVencidas();
  const r = await db.execute(sql`
    WITH f AS (
      SELECT caja_id,
             COUNT(*) FILTER (WHERE estado = 'EMITIDA')::int AS facturas,
             COUNT(*) FILTER (WHERE estado = 'ANULADA')::int AS anuladas,
             COALESCE(SUM(total) FILTER (WHERE estado = 'EMITIDA'), 0)::float AS total,
             MAX(creado_en) FILTER (WHERE estado = 'EMITIDA') AS ultima_venta
      FROM facturas
      WHERE ${enRango('creado_en', desde, hasta)}
      GROUP BY caja_id
    ), p AS (
      SELECT f.caja_id,
             COALESCE(SUM(fp.valor) FILTER (WHERE fp.metodo = 'EFECTIVO'), 0)::float AS efectivo,
             COALESCE(SUM(fp.valor) FILTER (WHERE fp.metodo = 'TARJETA'), 0)::float AS tarjeta,
             COALESCE(SUM(fp.valor) FILTER (WHERE fp.metodo = 'TRANSFERENCIA'), 0)::float AS transferencia
      FROM factura_pagos fp
      JOIN facturas f ON f.id = fp.factura_id
      WHERE f.estado = 'EMITIDA' AND ${enRango('f.creado_en', desde, hasta)}
      GROUP BY f.caja_id
    ), t AS (
      SELECT t.caja_id,
             COUNT(*) FILTER (WHERE t.cerrado_en IS NULL)::int AS abiertos,
             COUNT(*) FILTER (WHERE t.cerrado_en IS NOT NULL AND t.efectivo_contado IS NOT NULL)::int AS cerrados,
             COUNT(*) FILTER (WHERE t.cerrado_en IS NOT NULL AND t.efectivo_contado IS NULL)::int AS sin_contar,
             SUM(t.efectivo_contado)::float AS contado,
             SUM(t.diferencia)::float AS diferencia,
             STRING_AGG(DISTINCT u.nombre, ', ') AS cajeros
      FROM turnos_caja t
      JOIN usuarios u ON u.id = t.usuario_id
      WHERE ${enRango('t.abierto_en', desde, hasta)}
      GROUP BY t.caja_id
    )
    SELECT r.id AS region_id, r.nombre AS region, a.id AS almacen_id, a.nombre AS almacen,
           c.id AS caja_id, c.nombre AS caja, t.cajeros,
           COALESCE(f.facturas, 0) AS facturas, COALESCE(f.anuladas, 0) AS anuladas,
           COALESCE(f.total, 0) AS total,
           COALESCE(p.efectivo, 0) AS efectivo, COALESCE(p.tarjeta, 0) AS tarjeta, COALESCE(p.transferencia, 0) AS transferencia,
           COALESCE(t.abiertos, 0) AS abiertos, COALESCE(t.cerrados, 0) AS cerrados, COALESCE(t.sin_contar, 0) AS sin_contar,
           t.contado, t.diferencia, f.ultima_venta
    FROM cajas c
    JOIN almacenes a ON a.id = c.almacen_id
    JOIN regiones r ON r.id = a.region_id
    LEFT JOIN f ON f.caja_id = c.id
    LEFT JOIN p ON p.caja_id = c.id
    LEFT JOIN t ON t.caja_id = c.id
    WHERE ${filtro(permitidos, regionId)} AND (c.activo OR f.caja_id IS NOT NULL)
    ORDER BY r.nombre, a.nombre, c.nombre`);
  return r.rows as unknown as FilaCaja[];
}

export type Totales = Pick<FilaCaja, 'facturas' | 'anuladas' | 'total' | 'efectivo' | 'tarjeta' | 'transferencia' | 'abiertos' | 'sin_contar'> & {
  contado: number;
  diferencia: number;
  cerrados: number;
};

export function totalizar(filas: FilaCaja[]): Totales {
  const t: Totales = { facturas: 0, anuladas: 0, total: 0, efectivo: 0, tarjeta: 0, transferencia: 0, abiertos: 0, cerrados: 0, sin_contar: 0, contado: 0, diferencia: 0 };
  for (const f of filas) {
    t.facturas += f.facturas;
    t.anuladas += f.anuladas;
    t.total += f.total;
    t.efectivo += f.efectivo;
    t.tarjeta += f.tarjeta;
    t.transferencia += f.transferencia;
    t.abiertos += f.abiertos;
    t.cerrados += f.cerrados;
    t.sin_contar += f.sin_contar;
    t.contado += f.contado ?? 0;
    t.diferencia += f.diferencia ?? 0;
  }
  return t;
}

export type Grupo<T> = { id: number; nombre: string; filas: T[] };

/** Agrupa filas ordenadas por una llave conservando el orden. */
export function agrupar<T>(filas: T[], id: (f: T) => number, nombre: (f: T) => string): Grupo<T>[] {
  const out: Grupo<T>[] = [];
  for (const f of filas) {
    const ultimo = out[out.length - 1];
    if (ultimo && ultimo.id === id(f)) ultimo.filas.push(f);
    else out.push({ id: id(f), nombre: nombre(f), filas: [f] });
  }
  return out;
}

/** Total vendido por hora del día (0–23) en el rango, para ver a qué horas se vende. */
export async function ventasPorHora(permitidos: number[] | null, desde: string, hasta: string, regionId: number | null = null) {
  const r = await db.execute(sql`
    SELECT EXTRACT(HOUR FROM f.creado_en AT TIME ZONE 'America/Bogota')::int AS hora,
           COALESCE(SUM(f.total), 0)::float AS total
    FROM facturas f
    JOIN almacenes a ON a.id = f.almacen_id
    WHERE f.estado = 'EMITIDA' AND ${enRango('f.creado_en', desde, hasta)} AND ${filtro(permitidos, regionId)}
    GROUP BY 1`);
  const porHora = new Map((r.rows as { hora: number; total: number }[]).map((x) => [x.hora, x.total]));
  return Array.from({ length: 24 }, (_, h) => ({ hora: h, total: porHora.get(h) ?? 0 }));
}

/** Últimas facturas del rango, con la forma de pago principal. */
export async function ultimasVentas(permitidos: number[] | null, desde: string, hasta: string, regionId: number | null = null, limite = 10) {
  const r = await db.execute(sql`
    SELECT f.id, f.prefijo, f.numero, f.total::float AS total, f.estado, f.creado_en,
           a.nombre AS almacen, c.nombre AS caja, cl.nombre AS cliente,
           (SELECT fp.metodo FROM factura_pagos fp WHERE fp.factura_id = f.id ORDER BY fp.valor DESC LIMIT 1) AS metodo
    FROM facturas f
    JOIN almacenes a ON a.id = f.almacen_id
    JOIN cajas c ON c.id = f.caja_id
    LEFT JOIN clientes cl ON cl.id = f.cliente_id
    WHERE ${enRango('f.creado_en', desde, hasta)} AND ${filtro(permitidos, regionId)}
    ORDER BY f.creado_en DESC
    LIMIT ${limite}`);
  return r.rows as unknown as {
    id: number; prefijo: string; numero: number; total: number; estado: 'EMITIDA' | 'ANULADA';
    creado_en: string; almacen: string; caja: string; cliente: string | null; metodo: string | null;
  }[];
}

/** Atajos de fecha de la pantalla de ventas. */
export function atajos() {
  const hoy = hoyISO();
  const [a, m, d] = hoy.split('-').map(Number);
  const diaSemana = new Date(Date.UTC(a, m - 1, d)).getUTCDay(); // 0 = domingo
  const lunes = sumarDias(hoy, -((diaSemana + 6) % 7));
  return [
    { clave: 'hoy', texto: 'Hoy', desde: hoy, hasta: hoy },
    { clave: 'ayer', texto: 'Ayer', desde: sumarDias(hoy, -1), hasta: sumarDias(hoy, -1) },
    { clave: 'semana', texto: 'Esta semana', desde: lunes, hasta: hoy },
    { clave: 'mes', texto: 'Este mes', desde: hoy.slice(0, 8) + '01', hasta: hoy },
  ];
}
