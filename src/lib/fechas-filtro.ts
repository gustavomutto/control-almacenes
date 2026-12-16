import { sql, type AnyColumn } from 'drizzle-orm';
import { hoyISO } from './formato';

/** Rango de fechas de los filtros (por defecto, hoy). Fechas en hora de Colombia. */
export function rango(desde?: string, hasta?: string) {
  const ok = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);
  const d = ok(desde) ?? hoyISO();
  const h = ok(hasta) ?? d;
  return { desde: d <= h ? d : h, hasta: d <= h ? h : d };
}

/** Condición: la columna timestamptz cae entre las dos fechas (inclusive) en hora de Colombia. */
export function entreFechas(col: AnyColumn, desde: string, hasta: string) {
  return sql`(${col} AT TIME ZONE 'America/Bogota')::date BETWEEN ${desde}::date AND ${hasta}::date`;
}
