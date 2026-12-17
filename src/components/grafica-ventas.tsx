'use client';

/**
 * Gráfica de barras de una sola serie (ventas por día u hora): barras ancladas a la base con
 * punta redondeada de 4px, 2px de separación, cuadrícula tenue, tooltip al pasar el mouse
 * y tabla accesible para lectores de pantalla.
 */
import { useState } from 'react';
import { pesos } from '@/lib/formato';

type Dato = { clave: string; etiqueta: string; total: number };

const compacto = new Intl.NumberFormat('es-CO', { notation: 'compact', maximumFractionDigits: 1 });

/** Tope «redondo» para el eje: 1, 2, 2.5 o 5 × 10^n. */
function tope(max: number) {
  if (max <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= max) return m * p;
  return 10 * p;
}

export function GraficaBarras({ datos, titulo, alto = 'h-48', cadaEtiqueta = 1 }: { datos: Dato[]; titulo: string; alto?: string; cadaEtiqueta?: number }) {
  const [activo, setActivo] = useState<number | null>(null);
  const maxReal = Math.max(0, ...datos.map((d) => d.total));
  const max = tope(maxReal);
  const lineas = [1, 0.75, 0.5, 0.25];

  return (
    <figure>
      <div className="flex gap-3">
        <div className={`relative w-10 shrink-0 text-right text-[11px] text-slate-400 tabular-nums ${alto}`} aria-hidden>
          {lineas.map((l) => (
            <span key={l} className="absolute right-0 -translate-y-1/2" style={{ top: `${(1 - l) * 100}%` }}>{compacto.format(max * l)}</span>
          ))}
          <span className="absolute right-0 bottom-0 translate-y-1/2">0</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className={`relative flex items-end gap-[2px] border-b border-slate-200 ${alto}`} onMouseLeave={() => setActivo(null)}>
            {lineas.map((l) => (
              <div key={l} className="pointer-events-none absolute inset-x-0 border-t border-dashed border-slate-100" style={{ top: `${(1 - l) * 100}%` }} aria-hidden />
            ))}
            {datos.map((d, i) => (
              <div
                key={d.clave}
                className="relative flex h-full flex-1 cursor-default items-end"
                onMouseEnter={() => setActivo(i)}
                onFocus={() => setActivo(i)}
                onBlur={() => setActivo(null)}
                tabIndex={0}
                aria-label={`${d.etiqueta}: ${pesos(d.total)}`}
              >
                <div
                  className={`relative w-full rounded-t-[4px] transition-colors ${activo === i ? 'bg-marca-700' : activo === null ? 'bg-marca-500' : 'bg-marca-300'}`}
                  style={{ height: `${(d.total / max) * 100}%`, minHeight: d.total > 0 ? 2 : 0 }}
                />
                {activo === i && (
                  <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 -translate-x-1/2 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs whitespace-nowrap text-white shadow-flota">
                    <div className="text-slate-400">{d.etiqueta}</div>
                    <div className="font-semibold tabular-nums">{pesos(d.total)}</div>
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="mt-1.5 flex gap-[2px] text-[11px] text-slate-400" aria-hidden>
            {datos.map((d, i) => (
              <span key={d.clave} className="flex-1 text-center whitespace-nowrap">{i % cadaEtiqueta === 0 ? d.etiqueta : ''}</span>
            ))}
          </div>
        </div>
      </div>
      <table className="sr-only">
        <caption>{titulo}</caption>
        <tbody>{datos.map((d) => <tr key={d.clave}><th>{d.etiqueta}</th><td>{pesos(d.total)}</td></tr>)}</tbody>
      </table>
    </figure>
  );
}

/** Ventas por día (AAAA-MM-DD). */
export function GraficaVentas({ datos }: { datos: { dia: string; total: number }[] }) {
  return (
    <GraficaBarras
      titulo="Ventas por día"
      cadaEtiqueta={5}
      datos={datos.map((d) => ({ clave: d.dia, etiqueta: `${d.dia.slice(8, 10)}/${d.dia.slice(5, 7)}`, total: d.total }))}
    />
  );
}

/** Ventas por hora del día (0–23); muestra de 6 a. m. a 9 p. m. y suma lo de fuera a los extremos. */
export function GraficaHoras({ datos }: { datos: { hora: number; total: number }[] }) {
  const desde = 6;
  const hasta = 21;
  const filas = datos
    .filter((d) => d.hora >= desde && d.hora <= hasta)
    .map((d) => ({
      ...d,
      total: d.total + (d.hora === desde ? datos.filter((x) => x.hora < desde).reduce((s, x) => s + x.total, 0) : 0) + (d.hora === hasta ? datos.filter((x) => x.hora > hasta).reduce((s, x) => s + x.total, 0) : 0),
    }));
  const h = (n: number) => (n === 0 ? '12a' : n < 12 ? `${n}a` : n === 12 ? '12p' : `${n - 12}p`);
  return (
    <GraficaBarras
      titulo="Ventas por hora"
      alto="h-40"
      cadaEtiqueta={2}
      datos={filas.map((d) => ({ clave: String(d.hora), etiqueta: h(d.hora), total: d.total }))}
    />
  );
}
