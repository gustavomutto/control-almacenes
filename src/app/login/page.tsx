import type { Metadata } from 'next';
import { FormularioLogin } from './formulario';

export const metadata: Metadata = { title: 'Iniciar sesión' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ volver?: string }> }) {
  const { volver } = await searchParams;
  return (
    <main className="flex min-h-screen items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-marca-700 p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center text-white">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-white/10 text-2xl">▦</div>
          <h1 className="text-2xl font-semibold">Control de Almacenes</h1>
          <p className="text-sm text-slate-300">Inventario y facturación</p>
        </div>
        <div className="tarjeta p-6">
          <FormularioLogin volver={volver ?? '/'} />
        </div>
      </div>
    </main>
  );
}
