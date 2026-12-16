import { hoyISO, pesos, cant } from '@/lib/formato';
import { rango } from '@/lib/fechas-filtro';
import { embudoCotizaciones, inventarioValorizado, topProductos, ventasPorAlmacen } from '@/lib/reportes';
import { almacenesPermitidos, requerirPermiso } from '@/lib/usuario';
import { Encabezado, Kpi, Vacio } from '@/components/ui';

export const metadata = { title: 'Reportes' };

const margen = (util: number, base: number) => (base ? `${Math.round((util / base) * 100)} %` : '—');

export default async function Reportes({ searchParams }: { searchParams: Promise<{ desde?: string; hasta?: string }> }) {
  const u = await requerirPermiso('reportes');
  const sp = await searchParams;
  const hoy = hoyISO();
  const { desde, hasta } = rango(sp.desde ?? hoy.slice(0, 8) + '01', sp.hasta ?? hoy);
  const permitidos = await almacenesPermitidos(u);
  const [ventas, inv, top, embudo] = await Promise.all([
    ventasPorAlmacen(permitidos, desde, hasta),
    inventarioValorizado(permitidos),
    topProductos(permitidos, desde, hasta),
    embudoCotizaciones(permitidos, desde, hasta),
  ]);
  const t = ventas.reduce((s, v) => ({ total: s.total + v.total, base: s.base + v.base, iva: s.iva + v.iva, costo: s.costo + v.costo, util: s.util + v.utilidad, n: s.n + v.facturas }), { total: 0, base: 0, iva: 0, costo: 0, util: 0, n: 0 });
  const regiones = [...new Set(ventas.map((v) => v.region))];

  return (
    <>
      <Encabezado titulo="Reportes" sub={`Del ${desde} al ${hasta}`}>
        <form className="flex items-end gap-2">
          <input type="date" name="desde" defaultValue={desde} className="input" />
          <input type="date" name="hasta" defaultValue={hasta} className="input" />
          <button className="btn">Ver</button>
        </form>
      </Encabezado>

      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi titulo="Ventas (con IVA)" valor={pesos(t.total)} nota={`${t.n} facturas · IVA ${pesos(t.iva)}`} />
        <Kpi titulo="Costo de lo vendido" valor={pesos(t.costo)} />
        <Kpi titulo="Utilidad bruta" valor={pesos(t.util)} nota={`Margen ${margen(t.util, t.base)} sobre ventas sin IVA`} tono="bien" />
        <Kpi titulo="Ticket promedio" valor={pesos(t.n ? t.total / t.n : 0)} />
      </div>

      <section className="tarjeta mb-5 overflow-x-auto">
        <div className="tarjeta-cabeza"><h2 className="tarjeta-titulo">Ventas y utilidad por región y almacén</h2></div>
        <table className="tabla">
          <thead><tr><th>Región / almacén</th><th className="num">Facturas</th><th className="num">Ventas</th><th className="num">Sin IVA</th><th className="num">Costo</th><th className="num">Utilidad</th><th className="num">Margen</th></tr></thead>
          {regiones.map((r) => {
            const fs = ventas.filter((v) => v.region === r);
            const s = fs.reduce((a, v) => ({ n: a.n + v.facturas, total: a.total + v.total, base: a.base + v.base, costo: a.costo + v.costo, util: a.util + v.utilidad }), { n: 0, total: 0, base: 0, costo: 0, util: 0 });
            return (
              <tbody key={r}>
                <tr className="bg-slate-50 font-semibold"><td>{r}</td><td className="num">{s.n}</td><td className="num">{pesos(s.total)}</td><td className="num">{pesos(s.base)}</td><td className="num">{pesos(s.costo)}</td><td className="num">{pesos(s.util)}</td><td className="num">{margen(s.util, s.base)}</td></tr>
                {fs.map((v) => (
                  <tr key={v.almacen_id}><td className="pl-8">{v.almacen}</td><td className="num">{v.facturas}</td><td className="num">{pesos(v.total)}</td><td className="num">{pesos(v.base)}</td><td className="num">{pesos(v.costo)}</td><td className="num">{pesos(v.utilidad)}</td><td className="num">{margen(v.utilidad, v.base)}</td></tr>
                ))}
              </tbody>
            );
          })}
        </table>
      </section>

      <div className="grid gap-5 xl:grid-cols-2">
        <section className="tarjeta overflow-x-auto">
          <div className="tarjeta-cabeza"><h2 className="tarjeta-titulo">Inventario valorizado (hoy)</h2></div>
          <table className="tabla">
            <thead><tr><th>Almacén</th><th className="num">A costo</th><th className="num">A precio de venta</th><th className="num">Bajo mínimo</th></tr></thead>
            <tbody>
              {inv.map((i) => (
                <tr key={i.almacen_id}><td>{i.region} · {i.almacen}</td><td className="num">{pesos(i.valor_costo)}</td><td className="num text-slate-500">{pesos(i.valor_venta)}</td><td className={`num ${i.bajo_minimo ? 'text-amber-700' : ''}`}>{i.bajo_minimo}</td></tr>
              ))}
              <tr className="font-semibold"><td>Total</td><td className="num">{pesos(inv.reduce((s, i) => s + i.valor_costo, 0))}</td><td className="num text-slate-500">{pesos(inv.reduce((s, i) => s + i.valor_venta, 0))}</td><td /></tr>
            </tbody>
          </table>
        </section>

        <section className="tarjeta overflow-x-auto">
          <div className="tarjeta-cabeza"><h2 className="tarjeta-titulo">Cotizaciones: ¿cuántas se vuelven venta?</h2></div>
          <table className="tabla">
            <thead><tr><th>Almacén</th><th className="num">Hechas</th><th className="num">Facturadas</th><th className="num">Vigentes</th><th className="num">Vencidas</th><th className="num">Conversión</th></tr></thead>
            <tbody>
              {embudo.map((e) => (
                <tr key={e.almacen}>
                  <td>{e.almacen}</td><td className="num">{e.hechas}</td><td className="num">{e.facturadas}</td><td className="num">{e.vigentes}</td><td className="num text-slate-500">{e.vencidas}</td>
                  <td className="num font-medium">{e.hechas ? `${Math.round((e.facturadas / e.hechas) * 100)} %` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="px-4 pb-3 text-xs text-slate-500">Las vencidas son ventas que se perdieron o que hay que llamar a recuperar.</p>
        </section>
      </div>

      <section className="tarjeta mt-5 overflow-x-auto">
        <div className="tarjeta-cabeza"><h2 className="tarjeta-titulo">Productos más vendidos</h2></div>
        <table className="tabla">
          <thead><tr><th>Código</th><th>Producto</th><th className="num">Cantidad</th><th className="num">Venta sin IVA</th><th className="num">Costo</th><th className="num">Utilidad</th><th className="num">Margen</th></tr></thead>
          <tbody>
            {top.map((p) => (
              <tr key={p.id}><td className="font-mono text-xs">{p.codigo}</td><td>{p.nombre}</td><td className="num">{cant(p.cantidad)}</td><td className="num">{pesos(p.venta)}</td><td className="num">{pesos(p.costo)}</td><td className="num">{pesos(p.venta - p.costo)}</td><td className="num">{margen(p.venta - p.costo, p.venta)}</td></tr>
            ))}
          </tbody>
        </table>
        {!top.length && <Vacio>Sin ventas en estas fechas.</Vacio>}
      </section>
    </>
  );
}
