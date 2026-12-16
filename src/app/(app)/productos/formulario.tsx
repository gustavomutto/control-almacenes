'use client';

import { useActionState } from 'react';
import { CircleAlert, CircleCheck } from 'lucide-react';
import { accionGuardarProducto } from './actions';

type P = { id: number; codigo: string; nombre: string; unidad: string; categoria: string; precioVenta: number; ivaPct: number; controlaStock: boolean; activo: boolean };

export function FormProducto({ producto }: { producto?: P }) {
  const [estado, accion, enviando] = useActionState(accionGuardarProducto, undefined);
  return (
    <form action={accion} className="grid gap-x-4 gap-y-5 sm:grid-cols-6">
      {producto && <input type="hidden" name="id" value={producto.id} />}
      <div className="sm:col-span-2"><label className="etiqueta" htmlFor="codigo">Código</label><input id="codigo" name="codigo" className="input font-mono uppercase" defaultValue={producto?.codigo} required placeholder="Ej.: CEM-50" /></div>
      <div className="sm:col-span-4"><label className="etiqueta" htmlFor="nombre">Nombre</label><input id="nombre" name="nombre" className="input" defaultValue={producto?.nombre} required placeholder="Ej.: Cemento gris 50 kg" /></div>
      <div className="sm:col-span-2"><label className="etiqueta" htmlFor="categoria">Categoría</label><input id="categoria" name="categoria" className="input" defaultValue={producto?.categoria} placeholder="Opcional" /></div>
      <div className="sm:col-span-1"><label className="etiqueta" htmlFor="unidad">Unidad</label><input id="unidad" name="unidad" className="input" defaultValue={producto?.unidad ?? 'UND'} /></div>
      <div className="sm:col-span-2">
        <label className="etiqueta" htmlFor="precioVenta">Precio de venta <span className="font-normal text-slate-400">(sin IVA)</span></label>
        <div className="relative"><span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-slate-400">$</span><input id="precioVenta" name="precioVenta" type="number" min="0" className="input pl-7 text-right tabular-nums" defaultValue={producto?.precioVenta ?? 0} required /></div>
      </div>
      <div className="sm:col-span-1">
        <label className="etiqueta" htmlFor="ivaPct">IVA</label>
        <select id="ivaPct" name="ivaPct" className="input" defaultValue={String(producto?.ivaPct ?? 19)}>
          <option value="0">0 %</option><option value="5">5 %</option><option value="19">19 %</option>
        </select>
      </div>
      <div className="flex flex-wrap gap-x-8 gap-y-3 sm:col-span-6">
        <label className="flex items-start gap-2.5 text-sm">
          <input type="checkbox" name="controlaStock" defaultChecked={producto?.controlaStock ?? true} className="mt-0.5 size-4 accent-marca-600" />
          <span><span className="font-medium text-slate-900">Controla existencias</span><span className="block text-xs text-slate-500">Desmárcalo para servicios (no descuentan inventario)</span></span>
        </label>
        <label className="flex items-start gap-2.5 text-sm">
          <input type="checkbox" name="activo" defaultChecked={producto?.activo ?? true} className="mt-0.5 size-4 accent-marca-600" />
          <span><span className="font-medium text-slate-900">Activo</span><span className="block text-xs text-slate-500">Los inactivos no aparecen al facturar</span></span>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-5 sm:col-span-6">
        <button className="btn-primario" disabled={enviando}>{enviando ? 'Guardando…' : producto ? 'Guardar cambios' : 'Crear producto y cargar inventario'}</button>
        {estado?.error && <span className="inline-flex items-center gap-1.5 text-sm text-red-600"><CircleAlert className="size-4" /> {estado.error}</span>}
        {estado?.ok && <span className="inline-flex items-center gap-1.5 text-sm text-emerald-700"><CircleCheck className="size-4" /> {estado.ok}</span>}
      </div>
    </form>
  );
}
