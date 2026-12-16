/**
 * Turnos de caja. El cajero abre su caja con una base (el sencillo para dar cambio), factura,
 * y al final cuenta el efectivo. El sistema calcula cuánto debería haber:
 *
 *     base inicial + efectivo de las facturas del turno (sin las anuladas) = efectivo esperado
 *     contado − esperado = diferencia (sobrante + / faltante −)
 *
 * Cierre automático: a la hora de cierre (HORA_CIERRE, 5:30 p. m.) toda caja que siga abierta
 * queda cerrada con su efectivo esperado. El cajero registra después lo que contó.
 * No hace falta un proceso aparte: cada vez que alguien consulta las cajas se cierran las que
 * ya pasaron la hora, con la hora de cierre de ese día (no la hora de la consulta).
 */
import 'server-only';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { db, schema } from '@/db';
import { HORA_CIERRE, motivoFueraDeHorario } from './horario';
import { ErrorNegocio, puedeVerAlmacen, type UsuarioActual } from './usuario';

const { turnosCaja, cajas } = schema;

/** Cierra las cajas abiertas que ya pasaron la hora de cierre del día en que se abrieron. */
export async function cerrarCajasVencidas() {
  const cierreDelDia = sql`(((t.abierto_en AT TIME ZONE 'America/Bogota')::date + ${HORA_CIERRE}::time) AT TIME ZONE 'America/Bogota')`;
  await db.execute(sql`
    UPDATE turnos_caja t SET
      cerrado_en = GREATEST(${cierreDelDia}, t.abierto_en),
      cierre_automatico = true,
      efectivo_esperado = t.base_inicial + COALESCE((
        SELECT SUM(p.valor) FROM factura_pagos p JOIN facturas f ON f.id = p.factura_id
        WHERE f.turno_id = t.id AND f.estado = 'EMITIDA' AND p.metodo = 'EFECTIVO'), 0)
    WHERE t.cerrado_en IS NULL AND now() >= ${cierreDelDia}`);
}

/** Último turno del cajero que el sistema cerró solo y al que le falta registrar lo contado. */
export async function turnoPorContar(usuarioId: number) {
  const r = await db.execute<{ id: number; caja: string; almacen: string; abierto_en: string; cerrado_en: string; base_inicial: number; efectivo_esperado: number }>(sql`
    SELECT t.id, c.nombre AS caja, a.nombre AS almacen, t.abierto_en, t.cerrado_en,
           t.base_inicial::float AS base_inicial, t.efectivo_esperado::float AS efectivo_esperado
    FROM turnos_caja t
    JOIN cajas c ON c.id = t.caja_id
    JOIN almacenes a ON a.id = c.almacen_id
    WHERE t.usuario_id = ${usuarioId} AND t.cierre_automatico AND t.efectivo_contado IS NULL
    ORDER BY t.cerrado_en DESC LIMIT 1`);
  return r.rows[0] ?? null;
}

/** El cajero registra lo que contó en una caja que se cerró automáticamente. */
export async function registrarConteo(u: UsuarioActual, turnoId: number, contado: number, notas: string) {
  const [t] = await db.select().from(turnosCaja).where(eq(turnosCaja.id, turnoId));
  if (!t || !t.cierreAutomatico) throw new ErrorNegocio('Ese turno no se cerró automáticamente.');
  if (t.usuarioId !== u.id) throw new ErrorNegocio('Solo quien abrió la caja puede registrar el conteo.');
  if (t.efectivoContado != null) throw new ErrorNegocio('El conteo de esa caja ya se registró.');
  if (!(contado >= 0)) throw new ErrorNegocio('Escribe cuánto efectivo contaste.');
  const esperado = t.efectivoEsperado ?? 0;
  const contadoR = Math.round(contado);
  await db
    .update(turnosCaja)
    .set({ efectivoContado: contadoR, diferencia: contadoR - esperado, notas: notas.slice(0, 500) })
    .where(and(eq(turnosCaja.id, t.id), isNull(turnosCaja.efectivoContado)));
  return { esperado, contado: contadoR, diferencia: contadoR - esperado };
}

export async function abrirTurno(u: UsuarioActual, cajaId: number, base: number) {
  const fuera = motivoFueraDeHorario();
  if (fuera) throw new ErrorNegocio(fuera);
  await cerrarCajasVencidas();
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
