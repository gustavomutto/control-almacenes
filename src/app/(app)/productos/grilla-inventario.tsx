'use client';

/** Grilla editable: cantidad, costo, precio especial y mínimo del producto en cada almacén. */
import { useActionState, useState } from 'react';
import { CircleAlert, CircleCheck, Save } from 'lucide-react';
import { pesos } from '@/lib/formato';
import { accionFijarInventario } from './actions';

export type FilaGrilla = { almacenId: number; almacen: string; region: string; cantidad: number; costo: number; precio: number | null; minimo: number };

export function GrillaInventario({ productoId, precioGeneral, filas, controlaStock }: { productoId: number; precioGeneral: number; filas: FilaGrilla[]; controlaStock: boolean }) {
  const [estado, accion, enviando] = useActionState(accionFijarInventario, undefined);
  const [valores, setValores] = useState(() => Object.fromEntries(filas.map((f) => [f.almacenId, { cantidad: String(f.cantidad), costo: String(f.costo) }])));
  const [costoTodos, setCostoTodos] = useState('');
  const n = (s: string) => Number(s) || 0;
  const totalCant = filas.reduce((s, f) => s + n(valores[f.almacenId].cantidad), 0);
  const totalValor = filas.reduce((s, f) => s + n(valores[f.almacenId].cantidad) * n(valores[f.almacenId].costo), 0);
  const cambiar = (id: number, campo: 'cantidad' | 'costo', v: string) => setValores((x) => ({ ...x, [id]: { ...x[id], [campo]: v } }));
  const regiones = [...new Set(filas.map((f) => f.region))];
  const celda = 'input h-8 text-right tabular-nums';

  return (
    <form action={accion}>
      <input type="hidden" name="productoId" value={productoId} />
      <div className="flex flex-wrap items-end gap-3 border-b border-slate-100 px-5 py-3">
        <div className="flex items-end gap-2">
          <div>
            <label className="etiqueta" htmlFor="costoTodos">Mismo costo para todos</label>
            <input id="costoTodos" type="number" min="0" step="any" className="input w-36 text-right" value={costoTodos} onChange={(e) => setCostoTodos(e.target.value)} placeholder="Costo unitario" />
          </div>
          <button type="button" className="btn" disabled={costoTodos === ''} onClick={() => setValores((x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, { ...v, costo: costoTodos }])))}>Aplicar</button>
        </div>
        <div className="ml-auto min-w-56 flex-1 sm:max-w-sm">
          <label className="etiqueta" htmlFor="nota">Motivo (queda en el kardex)</label>
          <input id="nota" name="nota" className="input" placeholder="Ej.: inventario inicial, conteo de diciembre…" />
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="tabla">
          <thead>
            <tr>
              <th>Almacén</th>
              {controlaStock && <th className="num w-32">Cantidad</th>}
              <th className="num w-36">Costo unitario</th>
              <th className="num w-40">Precio especial</th>
              {controlaStock && <th className="num w-28">Mínimo</th>}
              {controlaStock && <th className="num">Valor a costo</th>}
              <th className="num">Margen</th>
            </tr>
          </thead>
          {regiones.map((r) => (
            <tbody key={r}>
              <tr className="hover:bg-transparent"><td colSpan={7} className="bg-slate-50/50 py-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">Región {r}</td></tr>
              {filas.filter((f) => f.region === r).map((f) => {
                const v = valores[f.almacenId];
                const precio = f.precio ?? precioGeneral;
                const bajo = controlaStock && f.minimo > 0 && n(v.cantidad) <= f.minimo;
                return (
                  <tr key={f.almacenId}>
                    <td className="font-medium text-slate-900">
                      <input type="hidden" name="almacenId" value={f.almacenId} />
                      {!controlaStock && <><input type="hidden" name={`cantidad_${f.almacenId}`} value={v.cantidad} /><input type="hidden" name={`minimo_${f.almacenId}`} value="0" /></>}
                      {f.almacen}
                      {bajo && <span className="ml-2 chip bg-amber-50 text-amber-700 ring-amber-600/20">Bajo mínimo</span>}
                    </td>
                    {controlaStock && (
                      <td className="py-2"><input name={`cantidad_${f.almacenId}`} type="number" min="0" step="any" className={celda} value={v.cantidad} onChange={(e) => cambiar(f.almacenId, 'cantidad', e.target.value)} aria-label={`Cantidad en ${f.almacen}`} /></td>
                    )}
                    <td className="py-2"><input name={`costo_${f.almacenId}`} type="number" min="0" step="any" className={celda} value={v.costo} onChange={(e) => cambiar(f.almacenId, 'costo', e.target.value)} aria-label={`Costo en ${f.almacen}`} /></td>
                    <td className="py-2"><input name={`precio_${f.almacenId}`} type="number" min="0" step="any" className={celda} defaultValue={f.precio ?? ''} placeholder={`${pesos(precioGeneral)}`} aria-label={`Precio especial en ${f.almacen}`} /></td>
                    {controlaStock && (
                      <td className="py-2"><input name={`minimo_${f.almacenId}`} type="number" min="0" step="any" className={celda} defaultValue={f.minimo} aria-label={`Mínimo en ${f.almacen}`} /></td>
                    )}
                    {controlaStock && <td className="num text-slate-900">{pesos(n(v.cantidad) * n(v.costo))}</td>}
                    <td className="num text-slate-500">{precio > 0 ? `${Math.round(((precio - n(v.costo)) / precio) * 100)} %` : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          ))}
          {controlaStock && (
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="num">{totalCant.toLocaleString('es-CO')}</td>
                <td colSpan={3} />
                <td className="num">{pesos(totalValor)}</td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 px-5 py-3">
        <button className="btn-primario" disabled={enviando || !filas.length}><Save /> {enviando ? 'Guardando…' : 'Guardar inventario'}</button>
        {estado?.error && <span className="inline-flex items-center gap-1.5 text-sm text-red-600"><CircleAlert className="size-4" /> {estado.error}</span>}
        {estado?.ok && <span className="inline-flex items-center gap-1.5 text-sm text-emerald-700"><CircleCheck className="size-4" /> {estado.ok}</span>}
        <span className="ml-auto text-xs text-slate-500">Precio especial vacío = usa el precio general. Los cambios de cantidad quedan como ajuste en el kardex.</span>
      </div>
    </form>
  );
}
