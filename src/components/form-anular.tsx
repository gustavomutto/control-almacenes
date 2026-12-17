'use client';

import { useActionState, useState } from 'react';

type Accion = (s: { error?: string } | undefined, f: FormData) => Promise<{ error?: string } | undefined>;

/** Botón «Anular» que pide el motivo antes de hacerlo. */
export function FormAnular({ id, accion, texto, ayuda }: { id: number; accion: Accion; texto: string; ayuda: string }) {
  const [abierto, setAbierto] = useState(false);
  const [estado, enviar, enviando] = useActionState(accion, undefined);
  if (!abierto) return <button className="btn text-red-700" onClick={() => setAbierto(true)}>{texto}</button>;
  return (
    <form action={enviar} className="tarjeta w-full space-y-2 border-red-200 p-3">
      <input type="hidden" name="id" value={id} />
      <p className="text-xs text-slate-600">{ayuda}</p>
      <input name="motivo" className="input" placeholder="Motivo" required minLength={3} autoFocus />
      {estado?.error && <p className="text-xs text-red-600">{estado.error}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-chico" onClick={() => setAbierto(false)}>Cancelar</button>
        <button className="btn-peligro btn-chico" disabled={enviando}>{texto}</button>
      </div>
    </form>
  );
}
