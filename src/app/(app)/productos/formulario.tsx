'use client';

import { useActionState } from 'react';
import { accionGuardarProducto } from './actions';

type P = { id: number; codigo: string; nombre: string; unidad: string; categoria: string; precioVenta: number; ivaPct: number; controlaStock: boolean; activo: boolean };

export function FormProducto({ producto }: { producto?: P }) {
  const [estado, accion, enviando] = useActionState(accionGuardarProducto, undefined);
  return (
    <form action={accion} className="grid gap-3 sm:grid-cols-6">
      {producto && <input type="hidden" name="id" value={producto.id} />}
      <div className="sm:col-span-1"><label className="etiqueta">Código</label><input name="codigo" className="input" defaultValue={producto?.codigo} required /></div>
      <div className="sm:col-span-3"><label className="etiqueta">Nombre</label><input name="nombre" className="input" defaultValue={producto?.nombre} required /></div>
      <div className="sm:col-span-1"><label className="etiqueta">Unidad</label><input name="unidad" className="input" defaultValue={producto?.unidad ?? 'UND'} /></div>
      <div className="sm:col-span-1"><label className="etiqueta">Categoría</label><input name="categoria" className="input" defaultValue={producto?.categoria} /></div>
      <div className="sm:col-span-2"><label className="etiqueta">Precio de venta (sin IVA)</label><input name="precioVenta" type="number" min="0" className="input" defaultValue={producto?.precioVenta ?? 0} required /></div>
      <div className="sm:col-span-1">
        <label className="etiqueta">IVA</label>
        <select name="ivaPct" className="input" defaultValue={String(producto?.ivaPct ?? 19)}>
          <option value="0">0 %</option><option value="5">5 %</option><option value="19">19 %</option>
        </select>
      </div>
      <label className="flex items-center gap-2 self-end pb-2 text-sm sm:col-span-2">
        <input type="checkbox" name="controlaStock" defaultChecked={producto?.controlaStock ?? true} /> Controla existencias (desmarcar para servicios)
      </label>
      <label className="flex items-center gap-2 self-end pb-2 text-sm sm:col-span-1">
        <input type="checkbox" name="activo" defaultChecked={producto?.activo ?? true} /> Activo
      </label>
      <div className="flex items-center gap-3 sm:col-span-6">
        <button className="btn-primario" disabled={enviando}>{producto ? 'Guardar cambios' : 'Crear producto'}</button>
        {estado?.error && <span className="text-sm text-red-600">{estado.error}</span>}
        {estado?.ok && <span className="text-sm text-emerald-700">{estado.ok}</span>}
      </div>
    </form>
  );
}
