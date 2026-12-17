export const ZONA = 'America/Bogota';

const nfPesos = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
const nfCant = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 3 });
const nfPct = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 });

export const pesos = (v: number | null | undefined) => nfPesos.format(Math.round(Number(v) || 0));
export const cant = (v: number | null | undefined) => nfCant.format(Number(v) || 0);
export const pct = (v: number | null | undefined) => `${nfPct.format(Number(v) || 0)} %`;

export function fechaHora(d: Date | string | null | undefined) {
  if (!d) return '';
  return new Intl.DateTimeFormat('es-CO', {
    timeZone: ZONA,
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(d));
}

export function fecha(d: Date | string | null | undefined) {
  if (!d) return '';
  // Las fechas sin hora ('2026-12-16') se muestran tal cual, sin correr de día por la zona.
  if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)) {
    const [a, m, dia] = d.split('-');
    return `${dia}/${m}/${a}`;
  }
  return new Intl.DateTimeFormat('es-CO', { timeZone: ZONA, dateStyle: 'short' }).format(new Date(d));
}

/** Fecha de hoy en Colombia, como 'AAAA-MM-DD'. */
export function hoyISO(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(new Date());
}

export function sumarDias(iso: string, dias: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

export const numeroFactura = (prefijo: string, numero: number) => `${prefijo}-${numero}`;
export const numeroCotizacion = (numero: number) => `COT-${numero}`;
