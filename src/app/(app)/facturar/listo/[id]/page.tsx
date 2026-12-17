import Link from 'next/link';
import { notFound } from 'next/navigation';
import { db } from '@/db';
import { pesos } from '@/lib/formato';
import { puedeVerAlmacen, requerirPermiso } from '@/lib/usuario';

/** Pantalla después de cobrar: número de factura, cambio para el cliente e imprimir. */
export default async function FacturaLista({ params }: { params: Promise<{ id: string }> }) {
  const u = await requerirPermiso('facturar');
  const { id } = await params;
  const f = await db.query.facturas.findFirst({ where: (x, { eq }) => eq(x.id, Number(id)) });
  if (!f || !(await puedeVerAlmacen(u, f.almacenId))) notFound();
  return (
    <div className="tarjeta mx-auto mt-8 max-w-md p-8 text-center">
      <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-2xl text-emerald-700">✓</div>
      <h1 className="text-lg font-semibold">Factura {f.prefijo}-{f.numero} emitida</h1>
      <p className="text-sm text-slate-500">Total {pesos(f.total)}</p>
      {f.cambio > 0 && (
        <p className="mt-4 rounded-lg bg-amber-50 p-4 text-3xl font-semibold text-amber-800 tabular-nums">Cambio: {pesos(f.cambio)}</p>
      )}
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <Link className="btn" href={`/imprimir/factura/${f.id}`} target="_blank">Imprimir</Link>
        <Link className="btn" href={`/imprimir/factura/${f.id}?ticket=1`} target="_blank">Ticket 80 mm</Link>
        <Link className="btn-primario" href="/facturar" autoFocus>Nueva factura</Link>
      </div>
    </div>
  );
}
