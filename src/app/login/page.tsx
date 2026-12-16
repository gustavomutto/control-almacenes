import type { Metadata } from 'next';
import { BadgeDollarSign, Boxes, Building2, Store } from 'lucide-react';
import { FormularioLogin } from './formulario';

export const metadata: Metadata = { title: 'Iniciar sesión' };

const PUNTOS = [
  { icono: Building2, titulo: 'Regiones y almacenes', texto: 'Cada almacén con sus cajas y su personal.' },
  { icono: Boxes, titulo: 'Inventario unificado', texto: 'Un catálogo, existencias y costo por almacén.' },
  { icono: BadgeDollarSign, titulo: 'Ventas en tiempo real', texto: 'Lo vendido hoy por caja y forma de pago.' },
];

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ volver?: string }> }) {
  const { volver } = await searchParams;
  return (
    <main className="grid min-h-screen bg-white lg:grid-cols-[1.05fr_1fr]">
      <section className="relative hidden overflow-hidden bg-lateral p-12 text-white lg:flex lg:flex-col">
        <div className="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(to_right,white_1px,transparent_1px),linear-gradient(to_bottom,white_1px,transparent_1px)] [background-size:44px_44px]" aria-hidden />
        <div className="pointer-events-none absolute -top-32 -right-32 size-[28rem] rounded-full bg-marca-600/30 blur-3xl" aria-hidden />
        <div className="pointer-events-none absolute -bottom-40 -left-24 size-[26rem] rounded-full bg-marca-400/20 blur-3xl" aria-hidden />
        <div className="relative flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-gradient-to-br from-marca-400 to-marca-700 shadow-[inset_0_1px_0_rgb(255_255_255/0.25)]"><Store className="size-5" /></div>
          <span className="text-lg font-semibold tracking-tight">Control Almacenes</span>
        </div>
        <div className="relative mt-auto max-w-md">
          <h2 className="text-[34px] leading-[1.15] font-semibold tracking-tight">Inventario y facturación de todos tus almacenes, en un solo lugar.</h2>
          <ul className="mt-10 space-y-6">
            {PUNTOS.map(({ icono: I, titulo, texto }) => (
              <li key={titulo} className="flex gap-4">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-white/[0.07] ring-1 ring-white/10"><I className="size-5 text-marca-300" /></span>
                <div><div className="font-medium">{titulo}</div><div className="text-sm text-slate-400">{texto}</div></div>
              </li>
            ))}
          </ul>
        </div>
        <div className="relative mt-16 text-xs text-slate-500">© {new Date().getFullYear()} · Santa Marta · Valledupar</div>
      </section>
      <section className="flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-sm">
          <div className="mb-10 flex items-center gap-3 lg:hidden">
            <div className="flex size-10 items-center justify-center rounded-xl bg-gradient-to-br from-marca-500 to-marca-700 text-white"><Store className="size-5" /></div>
            <span className="text-lg font-semibold tracking-tight">Control Almacenes</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Inicia sesión</h1>
          <p className="mt-1.5 mb-8 text-sm text-slate-500">Entra con el usuario y la clave que te dio el administrador.</p>
          <FormularioLogin volver={volver ?? '/'} />
        </div>
      </section>
    </main>
  );
}
