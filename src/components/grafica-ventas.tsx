'use client';

/**
 * Ventas por día: una sola serie, barras finas ancladas a la base, punta redondeada de 4px,
 * 2px de separación, tooltip al pasar el mouse y tabla accesible para lectores de pantalla.
 */
import { useState } from 'react';
import { pesos } from '@/lib/formato';

export function GraficaVentas({ datos }: { datos: { dia: string; total: number }[] }) {
  const [activo, setActivo] = useState<number | null>(null);
  const max = Math.max(1, ...datos.map((d) => d.total));
  const etiqueta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  const iMax = datos.findIndex((d) => d.total === max);

  return (
    <figure>
      <div className="relative flex h-44 items-end gap-[2px] border-b border-slate-200" onMouseLeave={() => setActivo(null)}>
        {datos.map((d, i) => (
          <div
            key={d.dia}
            className="group relative flex h-full flex-1 items-end"
            onMouseEnter={() => setActivo(i)}
            onFocus={() => setActivo(i)}
            tabIndex={0}
            aria-label={`${etiqueta(d.dia)}: ${pesos(d.total)}`}
          >
            <div
              className={`w-full rounded-t-[4px] transition-colors ${activo === i ? 'bg-marca-700' : 'bg-marca-500'}`}
              style={{ height: `${(d.total / max) * 100}%`, minHeight: d.total > 0 ? 2 : 0 }}
            />
            {i === iMax && d.total > 0 && activo === null && (
              <span className="absolute -top-5 left-1/2 -translate-x-1/2 text-[11px] whitespace-nowrap text-slate-600 tabular-nums">{pesos(d.total)}</span>
            )}
            {activo === i && (
              <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 -translate-x-1/2 rounded-md bg-slate-900 px-2 py-1 text-xs whitespace-nowrap text-white shadow">
                {etiqueta(d.dia)} · <span className="tabular-nums">{pesos(d.total)}</span>
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-slate-500">
        <span>{datos[0] && etiqueta(datos[0].dia)}</span>
        <span>{datos.at(-1) && etiqueta(datos.at(-1)!.dia)}</span>
      </div>
      <table className="sr-only">
        <caption>Ventas por día</caption>
        <tbody>{datos.map((d) => <tr key={d.dia}><th>{d.dia}</th><td>{pesos(d.total)}</td></tr>)}</tbody>
      </table>
    </figure>
  );
}
