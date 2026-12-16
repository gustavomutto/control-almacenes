import Link from 'next/link';
import { Plus } from 'lucide-react';
import { and, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { db, schema } from '@/db';
import { entreFechas, rango } from '@/lib/fechas-filtro';
import { fechaHora, pesos } from '@/lib/formato';
import { puede } from '@/lib/permisos';
import { almacenesPermitidos, filtroAlmacenes, listaAlmacenes, requerirPermiso } from '@/lib/usuario';
import { Encabezado, Estado, Kpi, Paginacion, Vacio } from '@/components/ui';

export const metadata = { title: 'Facturas' };
const POR_PAGINA = 50;

type Busqueda = { desde?: string; hasta?: string; almacen?: string; estado?: string; q?: string; pagina?: string };

export default async function FacturasPage({ searchParams }: { searchParams: Promise<Busqueda> }) {
  const u = await requerirPermiso('verDocumentos');
  const sp = await searchParams;
  const verCostos = puede(u.rol, 'verCostos');
  const { facturas: f, clientes, almacenes, cajas, usuarios } = schema;
  const { desde, hasta } = rango(sp.desde, sp.hasta);
  const pagina = Math.max(1, Number(sp.pagina) || 1);
  const permitidos = await almacenesPermitidos(u);
  const almacenesLista = await listaAlmacenes(u);

  const conds: (SQL | undefined)[] = [filtroAlmacenes(f.almacenId, permitidos)];
  const q = sp.q?.trim();
  if (q) {
    // Buscar por número o cliente ignora las fechas: el cliente no siempre recuerda el día.
    const n = q.replace(/^[a-z]+-?/i, '');
    conds.push(or(ilike(clientes.nombre, `%${q}%`), ilike(clientes.documento, `${q}%`), /^\d+$/.test(n) ? eq(f.numero, Number(n)) : undefined));
  } else {
    conds.push(entreFechas(f.creadoEn, desde, hasta));
  }
  if (sp.almacen) conds.push(eq(f.almacenId, Number(sp.almacen)));
  if (sp.estado === 'EMITIDA' || sp.estado === 'ANULADA') conds.push(eq(f.estado, sp.estado));
  const where = and(...conds);

  const filas = await db
    .select({
      id: f.id,
      prefijo: f.prefijo,
      numero: f.numero,
      creadoEn: f.creadoEn,
      estado: f.estado,
      total: f.total,
      subtotal: f.subtotal,
      descuento: f.descuento,
      costoTotal: f.costoTotal,
      cliente: clientes.nombre,
      almacen: almacenes.nombre,
      caja: cajas.nombre,
      cajero: usuarios.nombre,
    })
    .from(f)
    .innerJoin(clientes, eq(clientes.id, f.clienteId))
    .innerJoin(almacenes, eq(almacenes.id, f.almacenId))
    .innerJoin(cajas, eq(cajas.id, f.cajaId))
    .innerJoin(usuarios, eq(usuarios.id, f.usuarioId))
    .where(where)
    .orderBy(desc(f.id))
    .limit(POR_PAGINA + 1)
    .offset((pagina - 1) * POR_PAGINA);

  const [tot] = await db
    .select({
      n: sql<number>`COUNT(*) FILTER (WHERE ${f.estado} = 'EMITIDA')::int`,
      total: sql<number>`COALESCE(SUM(${f.total}) FILTER (WHERE ${f.estado} = 'EMITIDA'), 0)::float`,
      base: sql<number>`COALESCE(SUM(${f.subtotal} - ${f.descuento}) FILTER (WHERE ${f.estado} = 'EMITIDA'), 0)::float`,
      costo: sql<number>`COALESCE(SUM(${f.costoTotal}) FILTER (WHERE ${f.estado} = 'EMITIDA'), 0)::float`,
    })
    .from(f)
    .innerJoin(clientes, eq(clientes.id, f.clienteId))
    .where(where);

  const params = { desde: sp.desde, hasta: sp.hasta, almacen: sp.almacen, estado: sp.estado, q: sp.q };
  const multi = almacenesLista.length > 1;

  return (
    <>
      <Encabezado titulo="Facturas" sub={q ? `Buscando «${q}» en todas las fechas` : desde === hasta ? `Del ${desde}` : `Del ${desde} al ${hasta}`}>
        {puede(u.rol, 'facturar') && <Link href="/facturar" className="btn-primario"><Plus /> Facturar</Link>}
      </Encabezado>

      <div className={`mb-5 grid gap-4 ${verCostos ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
        <Kpi titulo="Vendido" valor={pesos(tot.total)} nota={`${tot.n} facturas emitidas`} />
        {verCostos && <Kpi titulo="Costo de lo vendido" valor={pesos(tot.costo)} />}
        {verCostos ? (
          <Kpi titulo="Utilidad bruta (sin IVA)" valor={pesos(tot.base - tot.costo)} nota={tot.base ? `Margen ${Math.round(((tot.base - tot.costo) / tot.base) * 100)} %` : undefined} tono="bien" />
        ) : (
          <Kpi titulo="Promedio por factura" valor={pesos(tot.n ? tot.total / tot.n : 0)} />
        )}
      </div>

      <div className="tarjeta">
        <form className="flex flex-wrap items-end gap-2 border-b border-slate-200 p-3">
          <div><label className="etiqueta">Desde</label><input type="date" name="desde" defaultValue={desde} className="input" /></div>
          <div><label className="etiqueta">Hasta</label><input type="date" name="hasta" defaultValue={hasta} className="input" /></div>
          {multi && (
            <div>
              <label className="etiqueta">Almacén</label>
              <select name="almacen" defaultValue={sp.almacen ?? ''} className="input">
                <option value="">Todos</option>
                {almacenesLista.map((a) => <option key={a.id} value={a.id}>{a.region} · {a.nombre}</option>)}
              </select>
            </div>
          )}
          <div>
            <label className="etiqueta">Estado</label>
            <select name="estado" defaultValue={sp.estado ?? ''} className="input">
              <option value="">Todas</option>
              <option value="EMITIDA">Emitidas</option>
              <option value="ANULADA">Anuladas</option>
            </select>
          </div>
          <div><label className="etiqueta">Buscar</label><input name="q" defaultValue={sp.q} placeholder="N° o cliente" className="input" /></div>
          <button className="btn">Filtrar</button>
        </form>
        <div className="overflow-x-auto">
          <table className="tabla">
            <thead>
              <tr>
                <th>Número</th>
                <th>Fecha</th>
                <th>Cliente</th>
                {multi && <th>Almacén</th>}
                <th>Caja / cajero</th>
                <th>Estado</th>
                <th className="num">Total</th>
                {verCostos && <th className="num">Utilidad</th>}
              </tr>
            </thead>
            <tbody>
              {filas.slice(0, POR_PAGINA).map((x) => (
                <tr key={x.id} className={`hover:bg-slate-50 ${x.estado === 'ANULADA' ? 'text-slate-400' : ''}`}>
                  <td><Link href={`/facturas/${x.id}`} className="font-medium enlace">{x.prefijo}-{x.numero}</Link></td>
                  <td>{fechaHora(x.creadoEn)}</td>
                  <td>{x.cliente}</td>
                  {multi && <td>{x.almacen}</td>}
                  <td className="text-slate-600">{x.caja} · {x.cajero}</td>
                  <td><Estado valor={x.estado} /></td>
                  <td className={`num font-medium ${x.estado === 'ANULADA' ? 'line-through' : ''}`}>{pesos(x.total)}</td>
                  {verCostos && <td className="num text-emerald-700">{x.estado === 'EMITIDA' ? pesos(x.subtotal - x.descuento - x.costoTotal) : ''}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          {!filas.length && <Vacio>No hay facturas con estos filtros.</Vacio>}
        </div>
        <Paginacion pagina={pagina} hayMas={filas.length > POR_PAGINA} params={params} />
      </div>
    </>
  );
}
