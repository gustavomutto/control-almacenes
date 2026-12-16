import Link from 'next/link';

export default function NoEncontrado() {
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="tarjeta max-w-md p-8 text-center">
        <div className="mb-2 text-4xl">🔍</div>
        <h1 className="mb-2 text-lg font-semibold">No encontramos lo que buscas</h1>
        <p className="mb-4 text-sm text-slate-600">Puede que no exista o que no tengas acceso a ese almacén.</p>
        <Link href="/" className="btn">Ir al inicio</Link>
      </div>
    </main>
  );
}
