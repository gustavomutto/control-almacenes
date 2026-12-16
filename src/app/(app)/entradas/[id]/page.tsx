import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { cant, fechaHora, pesos } from '@/lib/formato';
import { puedeVerAlmacen, requerirPermiso } from '@/lib/usuario';
import { Encabezado } from '@/components/ui';

export default async function EntradaDetalle({ params }: { params: Promise<{ id: string }> }) {
  const u = await requerirPermiso('entradas');
  const { id } = await params;
  const e = await db.query.entradas.findFirst({ where: (x, { eq }) => eq(x.id, Number(id)) });
  if (!e || !(await puedeVerAlmacen(u, e.almacenId))) notFound();
  const almacen = await db.query.almacenes.findFirst({ where: (x, { eq }) => eq(x.id, e.almacenId) });
  const items = await db
    .select({ i: schema.entradaItems, nombre: schema.productos.nombre, codigo: schema.productos.codigo })
    .from(schema.entradaItems)
    .innerJoin(schema.productos, eq(schema.productos.id, schema.entradaItems.productoId))
    .where(eq(schema.entradaItems.entradaId, e.id));
  return (
    <>
      <Encabezado titulo={`Entrada ENT-${e.numero}`} sub={`${almacen?.nombre} · ${fechaHora(e.creadoEn)}${e.proveedor ? ' · ' + e.proveedor : ''}${e.documentoProveedor ? ' · Doc. ' + e.documentoProveedor : ''}`}>
        <Link href="/entradas" className="btn"><ChevronLeft /> Entradas</Link>
      </Encabezado>
      <div className="tarjeta overflow-x-auto">
        <table className="tabla">
          <thead><tr><th>Código</th><th>Producto</th><th className="num">Cantidad</th><th className="num">Costo u.</th><th className="num">Total</th></tr></thead>
          <tbody>
            {items.map(({ i, nombre, codigo }) => (
              <tr key={i.id}><td className="font-mono text-xs">{codigo}</td><td>{nombre}</td><td className="num">{cant(i.cantidad)}</td><td className="num">{pesos(i.costoUnit)}</td><td className="num">{pesos(i.total)}</td></tr>
            ))}
          </tbody>
        </table>
        <div className="p-3 text-right text-lg font-semibold">Total {pesos(e.total)}</div>
        {e.nota && <p className="border-t p-3 text-sm text-slate-600">{e.nota}</p>}
      </div>
    </>
  );
}
