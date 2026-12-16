'use client';

import { useActionState } from 'react';
import { iniciarSesion } from './actions';

export function FormularioLogin({ volver }: { volver: string }) {
  const [estado, accion, enviando] = useActionState(iniciarSesion, undefined);
  return (
    <form action={accion} className="space-y-4">
      <input type="hidden" name="volver" value={volver} />
      <div>
        <label className="etiqueta" htmlFor="usuario">Usuario</label>
        <input id="usuario" name="usuario" className="input" autoComplete="username" autoFocus required />
      </div>
      <div>
        <label className="etiqueta" htmlFor="clave">Clave</label>
        <input id="clave" name="clave" type="password" className="input" autoComplete="current-password" required />
      </div>
      {estado?.error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{estado.error}</p>}
      <button className="btn-primario w-full py-2.5" disabled={enviando}>
        {enviando ? 'Entrando…' : 'Iniciar sesión'}
      </button>
    </form>
  );
}
