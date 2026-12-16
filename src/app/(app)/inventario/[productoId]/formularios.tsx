'use client';

import { useActionState } from 'react';
import { accionAjustar, accionConfigurar } from './actions';

export function FormAjuste({ almacenId, productoId, actual }: { almacenId: number; productoId: number; actual: number }) {
  const [estado, accion, enviando] = useActionState(accionAjustar, undefined);
  return (
    <form action={accion} className="space-y-2">
      <input type="hidden" name="almacenId" value={almacenId} />
      <input type="hidden" name="productoId" value={productoId} />
      <p className="text-xs text-slate-500">Conteo físico: escribe lo que hay de verdad. El sistema dice {actual}.</p>
      <input name="contado" type="number" step="any" min="0" className="input" placeholder="Cantidad contada" required />
      <input name="nota" className="input" placeholder="Motivo (conteo, daño, pérdida…)" required />
      {estado?.error && <p className="text-xs text-red-600">{estado.error}</p>}
      {estado?.ok && <p className="text-xs text-emerald-700">{estado.ok}</p>}
      <button className="btn w-full" disabled={enviando}>Registrar ajuste</button>
    </form>
  );
}

export function FormConfig({ almacenId, productoId, precio, minimo, precioCatalogo }: { almacenId: number; productoId: number; precio: number | null; minimo: number; precioCatalogo: number }) {
  const [estado, accion, enviando] = useActionState(accionConfigurar, undefined);
  return (
    <form action={accion} className="space-y-2">
      <input type="hidden" name="almacenId" value={almacenId} />
      <input type="hidden" name="productoId" value={productoId} />
      <label className="etiqueta">Precio especial en este almacén</label>
      <input name="precioVenta" type="number" min="0" className="input" defaultValue={precio ?? ''} placeholder={`Catálogo: ${precioCatalogo}`} />
      <label className="etiqueta">Stock mínimo</label>
      <input name="stockMinimo" type="number" min="0" step="any" className="input" defaultValue={minimo} />
      {estado?.error && <p className="text-xs text-red-600">{estado.error}</p>}
      {estado?.ok && <p className="text-xs text-emerald-700">{estado.ok}</p>}
      <button className="btn w-full" disabled={enviando}>Guardar</button>
    </form>
  );
}
