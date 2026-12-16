'use client';

/** Estructura de la aplicación: menú lateral fijo en escritorio y como cajón en celulares. */
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';

export function Shell({ lateral, barra, children }: { lateral: React.ReactNode; barra: React.ReactNode; children: React.ReactNode }) {
  const [abierto, setAbierto] = useState(false);
  const path = usePathname();
  useEffect(() => setAbierto(false), [path]);

  return (
    <div className="min-h-screen lg:pl-64">
      <aside className="no-imprimir fixed inset-y-0 left-0 z-30 hidden w-64 lg:block">{lateral}</aside>
      {abierto && (
        <div className="no-imprimir fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-950/50 backdrop-blur-[2px]" onClick={() => setAbierto(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85vw] shadow-flota">
            {lateral}
            <button onClick={() => setAbierto(false)} className="absolute top-4 right-3 rounded-md p-1.5 text-slate-400 hover:bg-white/10 hover:text-white" aria-label="Cerrar menú">
              <X className="size-5" />
            </button>
          </aside>
        </div>
      )}
      <header className="no-imprimir sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-slate-200/80 bg-white/85 px-4 backdrop-blur-md sm:px-6 lg:px-8">
        <button onClick={() => setAbierto(true)} className="btn-fantasma -ml-2 px-2 lg:hidden" aria-label="Abrir menú">
          <Menu className="size-5" />
        </button>
        {barra}
      </header>
      <main className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</main>
    </div>
  );
}
