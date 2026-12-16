import Link from 'next/link';
import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { cant, pesos } from '@/lib/formato';
import { requerirPermiso } from '@/lib/usuario';
import { Encabezado } from '@/components/ui';
import { FormProducto } from '../formulario';

export default async function ProductoDetalle({ params }: { params: Promise<{ id: string }> }) {
  await requerirPermiso('catalogo');
  const { id } = await params;
  const p = await db.query.productos.findFirst({ where: (x, { eq }) => eq(x.id, Number(id)) });
  if (!p) notFound();
  const { existencias: e, almacenes: a, regiones: r } = schema;
  const porAlmacen = await db
    .select({ almacenId: a.id, almacen: a.nombre, region: r.nombre, cantidad: e.cantidad, costo: e.costoPromedio, precio: e.precioVenta })
    .from(e)
    .innerJoin(a, eq(a.id, e.almacenId))
    .innerJoin(r, eq(r.id, a.regionId))
    .where(eq(e.productoId, p.id))
    .orderBy(r.nombre, a.nombre);
  return (
    <>
      <Encabezado titulo={p.nombre} sub={p.codigo}><Link href="/productos" className="btn">← Catálogo</Link></Encabezado>
      <div className="tarjeta mb-5 p-4"><FormProducto producto={p} /></div>
      <div className="tarjeta overflow-x-auto">
        <div className="border-b px-4 py-3 font-semibold">Por almacén</div>
        <table className="tabla">
          <thead><tr><th>Región</th><th>Almacén</th><th className="num">Existencias</th><th className="num">Costo prom.</th><th className="num">Precio de venta</th><th className="num">Margen</th></tr></thead>
          <tbody>
            {porAlmacen.map((x) => {
              const precio = x.precio ?? p.precioVenta;
              return (
                <tr key={x.almacenId}>
                  <td>{x.region}</td>
                  <td><Link className="text-marca-600 hover:underline" href={`/inventario/${p.id}?almacen=${x.almacenId}`}>{x.almacen}</Link></td>
                  <td className="num">{cant(x.cantidad)}</td>
                  <td className="num">{pesos(x.costo)}</td>
                  <td className="num">{pesos(precio)}{x.precio != null && <span className="ml-1 text-xs text-sky-700">especial</span>}</td>
                  <td className="num">{precio > 0 ? `${Math.round(((precio - x.costo) / precio) * 100)} %` : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
