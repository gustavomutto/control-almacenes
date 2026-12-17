import Link from 'next/link';
import { eq } from 'drizzle-orm';
import { ArrowLeftRight, Banknote, CreditCard, Download, HandCoins, Receipt, TrendingUp } from 'lucide-react';
import { db, schema } from '@/db';
import { rango } from '@/lib/fechas-filtro';
import { fecha, fechaHora, hoyISO, numeroFactura, pesos } from '@/lib/formato';
import { almacenesPermitidos, requerirPermiso } from '@/lib/usuario';
import { agrupar, atajos, totalizar, ultimasVentas, ventasPorCaja, ventasPorHora, type FilaCaja, type Totales } from '@/lib/ventas';
import { AutoRefresco } from '@/components/auto-refresco';
import { GraficaHoras } from '@/components/grafica-ventas';
import { Encabezado, Estado, Kpi, Vacio } from '@/components/ui';

export const metadata = { title: 'Ventas' };

const METODO: Record<string, string> = { EFECTIVO: 'Efectivo', TARJETA: 'Tarjeta', TRANSFERENCIA: 'Transferencia' };

export default async function Ventas({ searchParams }: { searchParams: Promise<{ desde?: string; hasta?: string; region?: string }> }) {
  const u = await requerirPermiso('ventas');
  const sp = await searchParams;
  const { desde, hasta } = rango(sp.desde, sp.hasta);
  const permitidos = await almacenesPermitidos(u);
  const regionId = Number(sp.region) || null;
  const hoy = hoyISO();
  const incluyeHoy = desde <= hoy && hoy <= hasta;

  const [filas, horas, ultimas, regiones] = await Promise.all([
    ventasPorCaja(permitidos, desde, hasta, regionId),
    ventasPorHora(permitidos, desde, hasta, regionId),
    ultimasVentas(permitidos, desde, hasta, regionId, 8),
    db.select({ id: schema.regiones.id, nombre: schema.regiones.nombre }).from(schema.regiones).where(eq(schema.regiones.activo, true)).orderBy(schema.regiones.nombre),
  ]);
  const t = totalizar(filas);
  const porRegion = agrupar(filas, (f) => f.region_id, (f) => f.region);
  const atajo = atajos().find((a) => a.desde === desde && a.hasta === hasta);
  const qs = (extra: Record<string, string>) => {
    const q = new URLSearchParams({ ...(regionId ? { region: String(regionId) } : {}), ...extra });
    return `?${q}`;
  };
  const titulo = atajo?.clave === 'hoy' ? 'Ventas de hoy' : 'Ventas';
  const textoRango = desde === hasta ? fecha(desde) : `${fecha(desde)} – ${fecha(hasta)}`;
  const ticket = t.facturas ? t.total / t.facturas : 0;

  return (
    <>
      <Encabezado titulo={titulo} sub={<>Dinero recibido en {regionId ? regiones.find((r) => r.id === regionId)?.nombre : 'todos los almacenes'} · {textoRango}</>}>
        {incluyeHoy && <AutoRefresco segundos={60} />}
        <a href={`/ventas/exportar${qs({ desde, hasta })}`} className="btn"><Download /> Descargar Excel</a>
      </Encabezado>

      {/* Filtros: una sola fila sobre los datos. */}
      <div className="tarjeta mb-6 flex flex-wrap items-center gap-3 p-3">
        <nav className="segmentado max-w-full overflow-x-auto" aria-label="Periodo">
          {atajos().map((a) => (
            <Link key={a.clave} href={qs({ desde: a.desde, hasta: a.hasta })} aria-current={atajo?.clave === a.clave ? 'true' : undefined}>{a.texto}</Link>
          ))}
        </nav>
        <form className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-1 sm:flex-wrap sm:items-center sm:justify-end">
          <input type="date" name="desde" defaultValue={desde} className="input sm:w-auto" aria-label="Desde" />
          <span className="hidden text-sm text-slate-400 sm:inline">a</span>
          <input type="date" name="hasta" defaultValue={hasta} className="input sm:w-auto" aria-label="Hasta" />
          <select name="region" defaultValue={regionId ?? ''} className="input sm:w-auto" aria-label="Región">
            <option value="">Todas las regiones</option>
            {regiones.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
          </select>
          <button className="btn-primario">Ver</button>
        </form>
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Kpi destacado titulo="Venta total" valor={pesos(t.total)} icono={TrendingUp} nota={`${plural(t.facturas, 'factura')} · ticket promedio ${pesos(ticket)}`} />
        <Kpi titulo="Efectivo" valor={pesos(t.efectivo)} icono={Banknote} tono="bien" nota={participacion(t.efectivo, t.total)} />
        <Kpi titulo="Tarjeta" valor={pesos(t.tarjeta)} icono={CreditCard} tono="marca" nota={participacion(t.tarjeta, t.total)} />
        <Kpi titulo="Transferencia" valor={pesos(t.transferencia)} icono={ArrowLeftRight} tono="marca" nota={participacion(t.transferencia, t.total)} />
        <Kpi titulo="Efectivo a entregar" valor={pesos(t.efectivo)} icono={HandCoins} tono="alerta" nota={t.anuladas ? `${t.anuladas} factura${t.anuladas === 1 ? '' : 's'} anulada${t.anuladas === 1 ? '' : 's'} (no suman)` : 'Lo cobrado en efectivo, sin la base'} />
      </div>

      {porRegion.length > 1 && (
        <div className="mb-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {porRegion.map((g) => {
            const r = totalizar(g.filas);
            const almacenes = agrupar(g.filas, (f) => f.almacen_id, (f) => f.almacen);
            return (
              <div key={g.id} className="tarjeta p-5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[13px] font-medium text-slate-500">Región</div>
                    <div className="text-base font-semibold text-slate-900">{g.nombre}</div>
                  </div>
                  <span className="chip bg-slate-50 text-slate-600 ring-slate-500/15">{almacenes.length} almacén{almacenes.length === 1 ? '' : 'es'}</span>
                </div>
                <div className="mt-3 text-2xl font-semibold tracking-tight tabular-nums">{pesos(r.total)}</div>
                <div className="mt-1 text-xs text-slate-500">{participacion(r.total, t.total, 'del total')} · {plural(r.facturas, 'factura')}</div>
                <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-slate-100 pt-3 text-xs">
                  <div><dt className="text-slate-500">Efectivo</dt><dd className="mt-0.5 font-medium tabular-nums text-slate-900">{pesos(r.efectivo)}</dd></div>
                  <div><dt className="text-slate-500">Tarjeta</dt><dd className="mt-0.5 font-medium tabular-nums text-slate-900">{pesos(r.tarjeta)}</dd></div>
                  <div><dt className="text-slate-500">Transf.</dt><dd className="mt-0.5 font-medium tabular-nums text-slate-900">{pesos(r.transferencia)}</dd></div>
                </dl>
              </div>
            );
          })}
        </div>
      )}

      <div className="tarjeta mb-6 overflow-hidden">
        <div className="tarjeta-cabeza">
          <div>
            <div className="tarjeta-titulo">Por almacén y caja</div>
            <div className="text-xs text-slate-500">Lo contado y la diferencia salen de los cierres de caja del periodo</div>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="tabla">
            <thead>
              <tr>
                <th>Almacén</th>
                <th>Caja</th>
                <th>Cajero(s)</th>
                <th className="num">Facturas</th>
                <th className="num">Venta total</th>
                <th className="num">Efectivo</th>
                <th className="num">Tarjeta</th>
                <th className="num">Transferencia</th>
                <th className="num">Contado</th>
                <th className="num">Diferencia</th>
              </tr>
            </thead>
            {porRegion.map((g) => (
              <tbody key={g.id}>
                <tr className="hover:bg-transparent">
                  <td colSpan={10} className="bg-slate-50/50 py-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">Región {g.nombre}</td>
                </tr>
                {agrupar(g.filas, (f) => f.almacen_id, (f) => f.almacen).map((a) => (
                  <FilasAlmacen key={a.id} nombre={a.nombre} filas={a.filas} />
                ))}
                {porRegion.length > 1 && <FilaTotal texto={`Total ${g.nombre}`} t={totalizar(g.filas)} tenue />}
              </tbody>
            ))}
            {filas.length > 0 && (
              <tfoot>
                <FilaTotal texto="Total general" t={t} />
              </tfoot>
            )}
          </table>
          {!filas.length && <Vacio icono={Receipt}>No hay cajas en esta selección.</Vacio>}
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-5">
        <div className="tarjeta xl:col-span-3">
          <div className="tarjeta-cabeza">
            <div className="tarjeta-titulo">Ventas por hora</div>
            <div className="text-xs text-slate-500">{textoRango}</div>
          </div>
          <div className="p-5">
            {t.total > 0 ? <GraficaHoras datos={horas} /> : <Vacio>Aún no hay ventas en este periodo.</Vacio>}
          </div>
        </div>
        <div className="tarjeta xl:col-span-2">
          <div className="tarjeta-cabeza">
            <div className="tarjeta-titulo">Últimas facturas</div>
            <Link href={`/facturas?desde=${desde}&hasta=${hasta}`} className="text-xs enlace">Ver todas</Link>
          </div>
          <ul className="divide-y divide-slate-100">
            {ultimas.map((f) => (
              <li key={f.id}>
                <Link href={`/facturas/${f.id}`} className="flex items-center gap-3 px-5 py-3 transition hover:bg-slate-50/70">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-sm font-medium text-slate-900">
                      <span className="font-mono text-[13px]">{numeroFactura(f.prefijo, f.numero)}</span>
                      {f.estado === 'ANULADA' && <Estado valor="ANULADA" />}
                    </div>
                    <div className="truncate text-xs text-slate-500">{f.almacen} · {f.caja} · {fechaHora(f.creado_en)}</div>
                  </div>
                  <div className="text-right">
                    <div className={`text-sm font-semibold tabular-nums ${f.estado === 'ANULADA' ? 'text-slate-400 line-through' : 'text-slate-900'}`}>{pesos(f.total)}</div>
                    <div className="text-xs text-slate-500">{f.metodo ? METODO[f.metodo] : ''}</div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
          {!ultimas.length && <Vacio icono={Receipt}>Sin facturas en este periodo.</Vacio>}
        </div>
      </div>
    </>
  );
}

const plural = (n: number, s: string) => `${n} ${s}${n === 1 ? '' : 's'}`;

function participacion(parte: number, total: number, sufijo = 'de la venta') {
  return total ? `${Math.round((parte / total) * 100)} % ${sufijo}` : '—';
}

function Diferencia({ valor, cerrados }: { valor: number | null; cerrados: number }) {
  if (!cerrados || valor == null) return <span className="text-slate-400">—</span>;
  if (valor === 0) return <span className="font-medium text-emerald-700">Cuadra</span>;
  return <span className={`font-medium whitespace-nowrap ${valor < 0 ? 'text-red-600' : 'text-amber-600'}`}>{valor > 0 ? 'Sobran' : 'Faltan'} {pesos(Math.abs(valor))}</span>;
}

function FilasAlmacen({ nombre, filas }: { nombre: string; filas: FilaCaja[] }) {
  return (
    <>
      {filas.map((f, i) => (
        <tr key={f.caja_id}>
          <td className="font-medium whitespace-nowrap text-slate-900">{i === 0 ? nombre : ''}</td>
          <td className="whitespace-nowrap">
            {f.caja}
            {f.abiertos > 0 && <span className="ml-2"><Estado valor="ABIERTA" /></span>}
          </td>
          <td className="max-w-48 truncate text-slate-500" title={f.cajeros ?? ''}>{f.cajeros ?? '—'}</td>
          <td className="num">
            {f.facturas}
            {f.anuladas > 0 && <span className="ml-1 text-xs text-red-500" title="Anuladas">(−{f.anuladas})</span>}
          </td>
          <td className="num font-semibold text-slate-900">{pesos(f.total)}</td>
          <td className="num">{pesos(f.efectivo)}</td>
          <td className="num">{pesos(f.tarjeta)}</td>
          <td className="num">{pesos(f.transferencia)}</td>
          <td className="num">{f.cerrados ? pesos(f.contado) : f.sin_contar ? <span className="text-xs text-amber-600">Sin contar</span> : <span className="text-slate-400">—</span>}</td>
          <td className="num"><Diferencia valor={f.diferencia} cerrados={f.cerrados} /></td>
        </tr>
      ))}
    </>
  );
}

function FilaTotal({ texto, t, tenue }: { texto: string; t: Totales; tenue?: boolean }) {
  const c = tenue ? 'bg-slate-50/40 font-medium text-slate-700' : '';
  return (
    <tr className="hover:bg-transparent">
      <td className={c} colSpan={3}>{texto}</td>
      <td className={`num ${c}`}>{t.facturas}</td>
      <td className={`num ${c}`}>{pesos(t.total)}</td>
      <td className={`num ${c}`}>{pesos(t.efectivo)}</td>
      <td className={`num ${c}`}>{pesos(t.tarjeta)}</td>
      <td className={`num ${c}`}>{pesos(t.transferencia)}</td>
      <td className={`num ${c}`}>{t.cerrados ? pesos(t.contado) : '—'}</td>
      <td className={`num ${c}`}><Diferencia valor={t.diferencia} cerrados={t.cerrados} /></td>
    </tr>
  );
}
