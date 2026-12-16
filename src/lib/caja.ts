/**
 * Turnos de caja. El cajero abre su caja con una base (el sencillo para dar cambio), factura,
 * y al final cuenta el efectivo. El sistema calcula cuánto debería haber:
 *
 *     base inicial + efectivo de las facturas del turno (sin las anuladas) = efectivo esperado
 *     contado − esperado = diferencia (sobrante + / faltante −)
 */
import 'server-only';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { db, schema } from '@/db';
import { ErrorNegocio, puedeVerAlmacen, type UsuarioActual } from './usuario';

const { turnosCaja, cajas } = schema;

export async function abrirTurno(u: UsuarioActual, cajaId: number, base: number) {
  const [caja] = await db.select().from(cajas).where(eq(cajas.id, cajaId));
  if (!caja || !caja.activo) throw new ErrorNegocio('La caja no existe o está inactiva.');
  if (!(await puedeVerAlmacen(u, caja.almacenId))) throw new ErrorNegocio('Esa caja no es de tu almacén.');
  if (!(base >= 0)) throw new ErrorNegocio('La base no puede ser negativa.');

  const abierto = await db
    .select({ id: turnosCaja.id, usuarioId: turnosCaja.usuarioId, cajaId: turnosCaja.cajaId })
    .from(turnosCaja)
    .where(and(isNull(turnosCaja.cerradoEn), sql`(${turnosCaja.cajaId} = ${cajaId} OR ${turnosCaja.usuarioId} = ${u.id})`));
  if (abierto.some((t) => t.usuarioId === u.id)) throw new ErrorNegocio('Ya tienes una caja abierta.');
  if (abierto.length) throw new ErrorNegocio('Esa caja ya está abierta por otra persona.');

  const [t] = await db.insert(turnosCaja).values({ cajaId, usuarioId: u.id, baseInicial: Math.round(base) }).returning();
  return t;
}

/** Resumen de lo vendido en un turno, por forma de pago. */
export async function resumenTurno(turnoId: number) {
  const r = await db.execute<{ metodo: string; valor: string }>(sql`
    SELECT p.metodo, SUM(p.valor) AS valor
    FROM factura_pagos p JOIN facturas f ON f.id = p.factura_id
    WHERE f.turno_id = ${turnoId} AND f.estado = 'EMITIDA'
    GROUP BY p.metodo`);
  const c = await db.execute<{ emitidas: string; anuladas: string; total: string }>(sql`
    SELECT COUNT(*) FILTER (WHERE estado = 'EMITIDA') AS emitidas,
           COUNT(*) FILTER (WHERE estado = 'ANULADA') AS anuladas,
           COALESCE(SUM(total) FILTER (WHERE estado = 'EMITIDA'), 0) AS total
    FROM facturas WHERE turno_id = ${turnoId}`);
  const porMetodo = { EFECTIVO: 0, TARJETA: 0, TRANSFERENCIA: 0 } as Record<string, number>;
  for (const f of r.rows) porMetodo[f.metodo] = Number(f.valor);
  return {
    porMetodo,
    emitidas: Number(c.rows[0].emitidas),
    anuladas: Number(c.rows[0].anuladas),
    total: Number(c.rows[0].total),
  };
}

export async function cerrarTurno(u: UsuarioActual, turnoId: number, contado: number, notas: string) {
  const [t] = await db.select().from(turnosCaja).where(eq(turnosCaja.id, turnoId));
  if (!t || t.cerradoEn) throw new ErrorNegocio('Ese turno no está abierto.');
  if (t.usuarioId !== u.id && u.rol !== 'ADMIN') throw new ErrorNegocio('Solo quien abrió la caja puede cerrarla.');
  if (!(contado >= 0)) throw new ErrorNegocio('Escribe cuánto efectivo contaste.');

  const resumen = await resumenTurno(t.id);
  const esperado = t.baseInicial + resumen.porMetodo.EFECTIVO;
  const contadoR = Math.round(contado);
  await db
    .update(turnosCaja)
    .set({
      cerradoEn: new Date(),
      efectivoEsperado: esperado,
      efectivoContado: contadoR,
      diferencia: contadoR - esperado,
      notas: notas.slice(0, 500),
    })
    .where(and(eq(turnosCaja.id, t.id), isNull(turnosCaja.cerradoEn)));
  return { esperado, contado: contadoR, diferencia: contadoR - esperado };
}
