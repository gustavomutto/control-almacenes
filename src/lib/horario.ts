/**
 * Horario de facturación (hora de Colombia). Por defecto de 7:30 a. m. a 5:30 p. m.;
 * se cambia con las variables HORA_APERTURA y HORA_CIERRE (formato 24 h, «07:30»).
 *
 *  - Antes de la apertura no se puede abrir caja ni facturar.
 *  - A la hora de cierre el sistema cierra solo las cajas que sigan abiertas.
 */
import { ZONA } from './formato';

const hhmm = (v: string | undefined, porDefecto: string) => (v && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : porDefecto);

export const HORA_APERTURA = hhmm(process.env.HORA_APERTURA, '07:30');
export const HORA_CIERRE = hhmm(process.env.HORA_CIERRE, '17:30');

const aMinutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));

/** Minutos desde la medianoche, en Colombia. */
export function minutosAhora(d = new Date()) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: ZONA, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const n = (t: string) => Number(p.find((x) => x.type === t)?.value ?? 0);
  return n('hour') * 60 + n('minute');
}

export type EstadoHorario = 'antes' | 'abierto' | 'despues';

export function estadoHorario(d = new Date()): EstadoHorario {
  const m = minutosAhora(d);
  if (m < aMinutos(HORA_APERTURA)) return 'antes';
  if (m >= aMinutos(HORA_CIERRE)) return 'despues';
  return 'abierto';
}

/** «7:30 a. m.» */
export function horaTexto(h: string) {
  const [hh, mm] = h.split(':').map(Number);
  const sufijo = hh < 12 ? 'a. m.' : 'p. m.';
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${h12}:${String(mm).padStart(2, '0')} ${sufijo}`;
}

export const HORARIO_TEXTO = `${horaTexto(HORA_APERTURA)} a ${horaTexto(HORA_CIERRE)}`;

/** Mensaje para cuando se intenta facturar o abrir caja fuera de horario (null = se puede). */
export function motivoFueraDeHorario(d = new Date()): string | null {
  const e = estadoHorario(d);
  if (e === 'antes') return `La facturación empieza a las ${horaTexto(HORA_APERTURA)}`;
  if (e === 'despues') return `La facturación terminó a las ${horaTexto(HORA_CIERRE)} y las cajas se cerraron automáticamente; vuelve mañana desde las ${horaTexto(HORA_APERTURA)}`;
  return null;
}
