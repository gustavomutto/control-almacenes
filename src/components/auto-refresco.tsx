'use client';

/** Recarga los datos del servidor cada cierto tiempo (solo mientras la pestaña está visible). */
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCw } from 'lucide-react';

export function AutoRefresco({ segundos = 60 }: { segundos?: number }) {
  const router = useRouter();
  const [hora, setHora] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') {
        router.refresh();
        setHora(new Date());
      }
    }, segundos * 1000);
    return () => clearInterval(id);
  }, [router, segundos]);
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-slate-500" title={`Se actualiza cada ${segundos} segundos`}>
      <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-60" /><span className="relative size-2 rounded-full bg-emerald-500" /></span>
      <span suppressHydrationWarning>En vivo · {hora.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' })}</span>
      <button onClick={() => { router.refresh(); setHora(new Date()); }} className="rounded p-0.5 hover:bg-slate-100 hover:text-slate-900" aria-label="Actualizar ahora">
        <RefreshCw className="size-3.5" />
      </button>
    </span>
  );
}
