'use client';

import { useActionState } from 'react';
import { CircleAlert, Loader2, Lock, User } from 'lucide-react';
import { iniciarSesion } from './actions';

export function FormularioLogin({ volver }: { volver: string }) {
  const [estado, accion, enviando] = useActionState(iniciarSesion, undefined);
  return (
    <form action={accion} className="space-y-5">
      <input type="hidden" name="volver" value={volver} />
      <div>
        <label className="etiqueta" htmlFor="usuario">Usuario</label>
        <div className="relative">
          <User className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <input id="usuario" name="usuario" className="input h-11 pl-9" autoComplete="username" autoFocus required />
        </div>
      </div>
      <div>
        <label className="etiqueta" htmlFor="clave">Clave</label>
        <div className="relative">
          <Lock className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <input id="clave" name="clave" type="password" className="input h-11 pl-9" autoComplete="current-password" required />
        </div>
      </div>
      {estado?.error && (
        <p className="flex items-start gap-2 rounded-lg border border-red-200/70 bg-red-50 px-3 py-2.5 text-sm text-red-700"><CircleAlert className="mt-0.5 size-4 shrink-0" />{estado.error}</p>
      )}
      <button className="btn-primario h-11 w-full text-[15px]" disabled={enviando}>
        {enviando ? <><Loader2 className="animate-spin" /> Entrando…</> : 'Entrar'}
      </button>
    </form>
  );
}
