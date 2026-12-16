'use client';

import { useActionState } from 'react';
import { accionAbrir, accionCerrar, accionConteo } from './actions';

export function FormAbrir({ cajas }: { cajas: { id: number; nombre: string; almacen: string; ocupada: string | null }[] }) {
  const [estado, accion, enviando] = useActionState(accionAbrir, undefined);
  const libres = cajas.filter((c) => !c.ocupada);
  return (
    <form action={accion} className="space-y-4">
      <div>
        <label className="etiqueta">Caja</label>
        <select name="cajaId" className="input" required defaultValue={libres[0]?.id}>
          {cajas.map((c) => (
            <option key={c.id} value={c.id} disabled={!!c.ocupada}>
              {c.almacen} · {c.nombre} {c.ocupada ? `(abierta por ${c.ocupada})` : ''}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="etiqueta">Base inicial (efectivo para dar cambio)</label>
        <input name="base" type="number" min="0" step="50" className="input" defaultValue={0} />
      </div>
      {estado?.error && <p className="text-sm text-red-600">{estado.error}</p>}
      <button className="btn-primario w-full" disabled={enviando || !libres.length}>Abrir caja</button>
    </form>
  );
}

export function FormCerrar({ turnoId }: { turnoId: number }) {
  const [estado, accion, enviando] = useActionState(accionCerrar, undefined);
  if (estado?.ok) return <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{estado.ok}</p>;
  return (
    <form action={accion} className="space-y-3">
      <input type="hidden" name="turnoId" value={turnoId} />
      <div>
        <label className="etiqueta">Efectivo contado en el cajón</label>
        <input name="contado" type="number" min="0" className="input text-lg" required />
      </div>
      <div>
        <label className="etiqueta">Notas (opcional)</label>
        <input name="notas" className="input" />
      </div>
      {estado?.error && <p className="text-sm text-red-600">{estado.error}</p>}
      <button
        className="btn-peligro w-full"
        disabled={enviando}
        onClick={(e) => {
          if (!confirm('¿Cerrar la caja? Después de cerrarla no podrás facturar hasta abrir otra vez.')) e.preventDefault();
        }}
      >
        Cerrar caja
      </button>
    </form>
  );
}

export function FormConteo({ turnoId }: { turnoId: number }) {
  const [estado, accion, enviando] = useActionState(accionConteo, undefined);
  if (estado?.ok) return <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{estado.ok}</p>;
  return (
    <form action={accion} className="space-y-3">
      <input type="hidden" name="turnoId" value={turnoId} />
      <div>
        <label className="etiqueta" htmlFor="contado">Efectivo contado en el cajón</label>
        <input id="contado" name="contado" type="number" min="0" className="input text-lg" required />
      </div>
      <div>
        <label className="etiqueta" htmlFor="notasConteo">Notas (opcional)</label>
        <input id="notasConteo" name="notas" className="input" />
      </div>
      {estado?.error && <p className="text-sm text-red-600">{estado.error}</p>}
      <button className="btn-primario w-full" disabled={enviando}>Registrar conteo</button>
    </form>
  );
}
