import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { notFound } from 'next/navigation';
import { and, desc, eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { estadoVisible } from '@/lib/cotizaciones';
import { fecha, numeroCotizacion, pesos } from '@/lib/formato';
import { almacenesPermitidos, filtroAlmacenes, requerirPermiso } from '@/lib/usuario';
import { Encabezado, Estado, Vacio } from '@/components/ui';

export default async function ClienteDetalle({ params }: { params: Promise<{ id: string }> }) {
  const u = await requerirPermiso('clientes');
  const { id } = await params;
  const c = await db.query.clientes.findFirst({ where: (x, { eq }) => eq(x.id, Number(id)) });
  if (!c) notFound();
  const permitidos = await almacenesPermitidos(u);
  const { facturas: f, cotizaciones: q, almacenes: a } = schema;
  const [facts, cots] = await Promise.all([
    db.select({ f, almacen: a.nombre }).from(f).innerJoin(a, eq(a.id, f.almacenId))
      .where(and(eq(f.clienteId, c.id), filtroAlmacenes(f.almacenId, permitidos))).orderBy(desc(f.id)).limit(50),
    db.select({ q, almacen: a.nombre }).from(q).innerJoin(a, eq(a.id, q.almacenId))
      .where(and(eq(q.clienteId, c.id), filtroAlmacenes(q.almacenId, permitidos))).orderBy(desc(q.id)).limit(50),
  ]);
  const comprado = facts.filter((x) => x.f.estado === 'EMITIDA').reduce((s, x) => s + x.f.total, 0);
  return (
    <>
      <Encabezado titulo={c.nombre} sub={`${c.tipoDocumento} ${c.documento}${c.telefono ? ' · ' + c.telefono : ''}${c.email ? ' · ' + c.email : ''}`}>
        <Link href="/clientes" className="btn"><ChevronLeft /> Clientes</Link>
      </Encabezado>
      <p className="mb-4 text-sm text-slate-600">Comprado (últimas 50 facturas): <b>{pesos(comprado)}</b></p>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="tarjeta">
          <div className="tarjeta-cabeza"><h2 className="tarjeta-titulo">Facturas</h2></div>
          <table className="tabla">
            <tbody>
              {facts.map(({ f: x, almacen }) => (
                <tr key={x.id}>
                  <td><Link href={`/facturas/${x.id}`} className="enlace">{x.prefijo}-{x.numero}</Link></td>
                  <td>{fecha(x.creadoEn)}</td><td className="text-slate-500">{almacen}</td><td><Estado valor={x.estado} /></td>
                  <td className="num">{pesos(x.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!facts.length && <Vacio>Sin facturas.</Vacio>}
        </div>
        <div className="tarjeta">
          <div className="tarjeta-cabeza"><h2 className="tarjeta-titulo">Cotizaciones</h2></div>
          <table className="tabla">
            <tbody>
              {cots.map(({ q: x, almacen }) => (
                <tr key={x.id}>
                  <td><Link href={`/cotizaciones/${x.id}`} className="enlace">{numeroCotizacion(x.numero)}</Link></td>
                  <td>{fecha(x.creadoEn)}</td><td className="text-slate-500">{almacen}</td><td><Estado valor={estadoVisible(x)} /></td>
                  <td className="num">{pesos(x.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!cots.length && <Vacio>Sin cotizaciones.</Vacio>}
        </div>
      </div>
    </>
  );
}
