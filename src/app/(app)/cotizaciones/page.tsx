import Link from 'next/link';
import { Plus } from 'lucide-react';
import { and, desc, eq, gte, ilike, lt, or, sql, type SQL } from 'drizzle-orm';
import { db, schema } from '@/db';
import { estadoVisible } from '@/lib/cotizaciones';
import { fecha, hoyISO, numeroCotizacion, pesos } from '@/lib/formato';
import { puede } from '@/lib/permisos';
import { almacenesPermitidos, filtroAlmacenes, listaAlmacenes, requerirPermiso } from '@/lib/usuario';
import { Encabezado, Estado, Kpi, Paginacion, Vacio } from '@/components/ui';

export const metadata = { title: 'Cotizaciones' };
const POR_PAGINA = 30;

type Busqueda = { estado?: string; almacen?: string; q?: string; pagina?: string };

export default async function CotizacionesPage({ searchParams }: { searchParams: Promise<Busqueda> }) {
  const u = await requerirPermiso('verCotizaciones');
  const sp = await searchParams;
  const { cotizaciones: c, clientes, almacenes, facturas } = schema;
  const permitidos = await almacenesPermitidos(u);
  const almacenesLista = await listaAlmacenes(u);
  const pagina = Math.max(1, Number(sp.pagina) || 1);
  const estado = sp.estado ?? 'PENDIENTE';
  const hoy = hoyISO();

  const conds: (SQL | undefined)[] = [filtroAlmacenes(c.almacenId, permitidos)];
  if (sp.almacen) conds.push(eq(c.almacenId, Number(sp.almacen)));
  if (estado === 'PENDIENTE') conds.push(and(eq(c.estado, 'PENDIENTE'), gte(c.validaHasta, hoy)));
  else if (estado === 'VENCIDA') conds.push(and(eq(c.estado, 'PENDIENTE'), lt(c.validaHasta, hoy)));
  else if (estado === 'FACTURADA' || estado === 'ANULADA') conds.push(eq(c.estado, estado));
  if (sp.q?.trim()) {
    const q = sp.q.trim().replace(/^cot-?/i, '');
    conds.push(or(ilike(clientes.nombre, `%${q}%`), ilike(clientes.documento, `${q}%`), /^\d+$/.test(q) ? eq(c.numero, Number(q)) : undefined));
  }

  const filas = await db
    .select({
      id: c.id,
      numero: c.numero,
      creadoEn: c.creadoEn,
      validaHasta: c.validaHasta,
      estado: c.estado,
      total: c.total,
      cliente: clientes.nombre,
      almacen: almacenes.nombre,
      factura: sql<string | null>`(SELECT f.prefijo || '-' || f.numero FROM ${facturas} f WHERE f.cotizacion_id = "cotizaciones"."id" AND f.estado = 'EMITIDA' LIMIT 1)`,
      facturaId: sql<number | null>`(SELECT f.id FROM ${facturas} f WHERE f.cotizacion_id = "cotizaciones"."id" AND f.estado = 'EMITIDA' LIMIT 1)`,
    })
    .from(c)
    .innerJoin(clientes, eq(clientes.id, c.clienteId))
    .innerJoin(almacenes, eq(almacenes.id, c.almacenId))
    .where(and(...conds))
    .orderBy(desc(c.id))
    .limit(POR_PAGINA + 1)
    .offset((pagina - 1) * POR_PAGINA);
  const hayMas = filas.length > POR_PAGINA;

  // Indicadores de los últimos 30 días en los almacenes que ve el usuario.
  const [ind] = await db
    .select({
      hechas: sql<number>`COUNT(*)::int`,
      facturadas: sql<number>`COUNT(*) FILTER (WHERE ${c.estado} = 'FACTURADA')::int`,
      pendientes: sql<number>`COUNT(*) FILTER (WHERE ${c.estado} = 'PENDIENTE' AND ${c.validaHasta} >= ${hoy})::int`,
      valorPendiente: sql<number>`COALESCE(SUM(${c.total}) FILTER (WHERE ${c.estado} = 'PENDIENTE' AND ${c.validaHasta} >= ${hoy}), 0)::float`,
      valorFacturado: sql<number>`COALESCE(SUM(${c.total}) FILTER (WHERE ${c.estado} = 'FACTURADA'), 0)::float`,
    })
    .from(c)
    .where(and(filtroAlmacenes(c.almacenId, permitidos), gte(c.creadoEn, sql`now() - interval '30 days'`)));
  const cerradas = ind.hechas;
  const tasa = cerradas ? Math.round((ind.facturadas / cerradas) * 100) : 0;

  const pestañas = [
    ['PENDIENTE', 'Vigentes'],
    ['VENCIDA', 'Vencidas'],
    ['FACTURADA', 'Facturadas'],
    ['ANULADA', 'Anuladas'],
    ['TODAS', 'Todas'],
  ];
  const params = { estado, almacen: sp.almacen, q: sp.q };

  return (
    <>
      <Encabezado titulo="Cotizaciones" sub="Precios que se le prometen al cliente por un tiempo. No mueven inventario.">
        {puede(u.rol, 'cotizar') && <Link href="/cotizaciones/nueva" className="btn-primario"><Plus /> Nueva cotización</Link>}
      </Encabezado>

      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        <Kpi titulo="Vigentes por cerrar" valor={pesos(ind.valorPendiente)} nota={`${ind.pendientes} cotizaciones`} />
        <Kpi titulo="Convertidas en venta (30 días)" valor={`${tasa} %`} nota={`${ind.facturadas} de ${ind.hechas} cotizaciones`} tono={tasa >= 30 ? 'bien' : 'normal'} />
        <Kpi titulo="Vendido desde cotizaciones (30 días)" valor={pesos(ind.valorFacturado)} />
      </div>

      <div className="tarjeta">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-3">
          <div className="flex flex-wrap gap-1">
            {pestañas.map(([v, t]) => (
              <Link
                key={v}
                href={`?${new URLSearchParams(Object.entries({ ...params, estado: v }).filter(([, x]) => x) as [string, string][])}`}
                className={`rounded-lg px-3 py-1.5 text-sm ${estado === v ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
              >
                {t}
              </Link>
            ))}
          </div>
          <form className="flex gap-2">
            <input type="hidden" name="estado" value={estado} />
            {almacenesLista.length > 1 && (
              <select name="almacen" defaultValue={sp.almacen ?? ''} className="input w-48">
                <option value="">Todos los almacenes</option>
                {almacenesLista.map((a) => <option key={a.id} value={a.id}>{a.region} · {a.nombre}</option>)}
              </select>
            )}
            <input name="q" defaultValue={sp.q} placeholder="N° o cliente…" className="input w-48" />
            <button className="btn">Buscar</button>
          </form>
        </div>
        <div className="overflow-x-auto">
          <table className="tabla">
            <thead>
              <tr>
                <th>Número</th>
                <th>Fecha</th>
                <th>Cliente</th>
                {almacenesLista.length > 1 && <th>Almacén</th>}
                <th>Válida hasta</th>
                <th>Estado</th>
                <th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {filas.slice(0, POR_PAGINA).map((f) => {
                const ev = estadoVisible(f);
                return (
                  <tr key={f.id} className="hover:bg-slate-50">
                    <td><Link href={`/cotizaciones/${f.id}`} className="font-medium enlace">{numeroCotizacion(f.numero)}</Link></td>
                    <td>{fecha(f.creadoEn)}</td>
                    <td>{f.cliente}</td>
                    {almacenesLista.length > 1 && <td className="text-slate-600">{f.almacen}</td>}
                    <td className={ev === 'VENCIDA' ? 'text-red-600' : ''}>{fecha(f.validaHasta)}</td>
                    <td>
                      <Estado valor={ev} />
                      {f.factura && <Link href={`/facturas/${f.facturaId}`} className="ml-2 text-xs text-slate-500 hover:underline">→ {f.factura}</Link>}
                    </td>
                    <td className="num font-medium">{pesos(f.total)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!filas.length && <Vacio>No hay cotizaciones con estos filtros.</Vacio>}
        </div>
        <Paginacion pagina={pagina} hayMas={hayMas} params={params} />
      </div>
    </>
  );
}
