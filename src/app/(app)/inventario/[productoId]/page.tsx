import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { notFound } from 'next/navigation';
import { and, desc, eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { cant, fechaHora, pesos } from '@/lib/formato';
import { puede } from '@/lib/permisos';
import { puedeVerAlmacen, requerirPermiso } from '@/lib/usuario';
import { Encabezado, Kpi, Vacio } from '@/components/ui';
import { FormAjuste, FormConfig } from './formularios';

const TIPO: Record<string, string> = { ENTRADA: 'Entrada', VENTA: 'Venta', ANULACION_VENTA: 'Anulación de venta', AJUSTE: 'Ajuste' };

export default async function Kardex({ params, searchParams }: { params: Promise<{ productoId: string }>; searchParams: Promise<{ almacen?: string }> }) {
  const u = await requerirPermiso('verInventario');
  const { productoId } = await params;
  const sp = await searchParams;
  const almacenId = u.rol === 'CAJERO' ? u.almacenId! : Number(sp.almacen);
  if (!almacenId || !(await puedeVerAlmacen(u, almacenId))) notFound();
  const verCostos = puede(u.rol, 'verCostos');
  const { existencias, movimientos, usuarios } = schema;

  const prod = await db.query.productos.findFirst({ where: (p, { eq }) => eq(p.id, Number(productoId)) });
  if (!prod) notFound();
  const almacen = await db.query.almacenes.findFirst({ where: (a, { eq }) => eq(a.id, almacenId) });
  const [ex] = await db.select().from(existencias).where(and(eq(existencias.almacenId, almacenId), eq(existencias.productoId, prod.id)));
  const movs = await db
    .select({ m: movimientos, usuario: usuarios.nombre })
    .from(movimientos)
    .leftJoin(usuarios, eq(usuarios.id, movimientos.usuarioId))
    .where(and(eq(movimientos.almacenId, almacenId), eq(movimientos.productoId, prod.id)))
    .orderBy(desc(movimientos.id))
    .limit(200);

  return (
    <>
      <Encabezado titulo={prod.nombre} sub={`${prod.codigo} · ${almacen?.nombre}`}>
        <Link href={`/inventario?almacen=${almacenId}`} className="btn"><ChevronLeft /> Existencias</Link>
      </Encabezado>
      <div className={`mb-5 grid gap-4 ${verCostos ? 'sm:grid-cols-4' : 'sm:grid-cols-2'}`}>
        <Kpi titulo="Existencias" valor={`${cant(ex?.cantidad)} ${prod.unidad}`} />
        <Kpi titulo="Precio de venta" valor={pesos(ex?.precioVenta ?? prod.precioVenta)} nota={ex?.precioVenta != null ? 'Precio especial del almacén' : 'Precio del catálogo'} />
        {verCostos && <Kpi titulo="Costo promedio" valor={pesos(ex?.costoPromedio)} />}
        {verCostos && <Kpi titulo="Valor a costo" valor={pesos((ex?.cantidad ?? 0) * (ex?.costoPromedio ?? 0))} />}
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_280px]">
        <div className="tarjeta overflow-x-auto">
          <div className="border-b border-slate-200 px-4 py-3 font-semibold">Kardex (últimos 200 movimientos)</div>
          <table className="tabla">
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Movimiento</th>
                <th>Detalle</th>
                <th className="num">Cantidad</th>
                {verCostos && <th className="num">Costo u.</th>}
                <th className="num">Saldo</th>
                <th>Usuario</th>
              </tr>
            </thead>
            <tbody>
              {movs.map(({ m, usuario }) => (
                <tr key={m.id}>
                  <td className="whitespace-nowrap">{fechaHora(m.creadoEn)}</td>
                  <td>{TIPO[m.tipo]}</td>
                  <td className="text-slate-600">
                    {m.facturaId ? <Link href={`/facturas/${m.facturaId}`} className="hover:underline">{m.nota}</Link> : m.nota}
                  </td>
                  <td className={`num font-medium ${m.cantidad < 0 ? 'text-red-600' : 'text-emerald-700'}`}>{m.cantidad > 0 ? '+' : ''}{cant(m.cantidad)}</td>
                  {verCostos && <td className="num text-slate-500">{pesos(m.costoUnit)}</td>}
                  <td className="num">{cant(m.saldo)}</td>
                  <td className="text-slate-500">{usuario}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!movs.length && <Vacio>Este producto no ha tenido movimientos en este almacén.</Vacio>}
        </div>
        {puede(u.rol, 'entradas') && (
          <div className="space-y-4">
            <div className="tarjeta p-4"><FormAjuste almacenId={almacenId} productoId={prod.id} actual={ex?.cantidad ?? 0} /></div>
            <div className="tarjeta p-4"><FormConfig almacenId={almacenId} productoId={prod.id} precio={ex?.precioVenta ?? null} minimo={ex?.stockMinimo ?? 0} precioCatalogo={prod.precioVenta} /></div>
          </div>
        )}
      </div>
    </>
  );
}
