import Link from 'next/link';

export default function SinPermiso() {
  return (
    <div className="tarjeta mx-auto mt-16 max-w-md p-8 text-center">
      <div className="mb-2 text-4xl">⛔</div>
      <h1 className="mb-2 text-lg font-semibold">No tienes permiso para ver esto</h1>
      <p className="mb-4 text-sm text-slate-600">Si crees que es un error, pídele acceso al administrador.</p>
      <Link href="/" className="btn">Volver al inicio</Link>
    </div>
  );
}
