'use client';

import { useActionState } from 'react';

export type EstadoAccion = { error?: string; ok?: string } | undefined;

/** Formulario que llama una acción del servidor y muestra su resultado debajo. */
export function FormAccion({
  accion,
  children,
  boton,
  className = '',
  confirmar,
  secundario,
}: {
  accion: (s: EstadoAccion, f: FormData) => Promise<EstadoAccion>;
  children: React.ReactNode;
  boton: string;
  className?: string;
  confirmar?: string;
  /** Botón gris (para formularios en línea que se repiten, como cada caja o región). */
  secundario?: boolean;
}) {
  const [estado, enviar, enviando] = useActionState(accion, undefined);
  return (
    <form action={enviar} className={className} onSubmit={(e) => { if (confirmar && !confirm(confirmar)) e.preventDefault(); }}>
      {children}
      <div className="flex items-center gap-3">
        <button className={secundario ? 'btn' : 'btn-primario'} disabled={enviando}>{enviando ? 'Guardando…' : boton}</button>
        {estado?.error && <span className="text-sm text-red-600">{estado.error}</span>}
        {estado?.ok && <span className="text-sm text-emerald-700">{estado.ok}</span>}
      </div>
    </form>
  );
}
