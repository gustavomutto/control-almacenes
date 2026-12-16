import Link from 'next/link';
import { and, asc, eq, gte, sql } from 'drizzle-orm';
import { db, schema } from '@/db';
import { resumenTurno } from '@/lib/caja';
import { turnoAbierto } from '@/lib/facturas';
import { fecha, hoyISO, numeroCotizacion, pesos, sumarDias } from '@/lib/formato';
import { puede } from '@/lib/permisos';
import { inventarioValorizado, ventasPorAlmacen, ventasPorDia } from '@/lib/reportes';
import { almacenesPermitidos, requerirUsuario, type UsuarioActual } from '@/lib/usuario';
import { GraficaVentas } from '@/components/grafica-ventas';
import { Encabezado, Kpi, Vacio } from '@/components/ui';

export const metadata = { title: 'Inicio' };

export default async function Inicio() {
  const u = await requerirUsuario();
  return puede(u.rol, 'verCostos') ? <PanelGerencial u={u} /> : <PanelCajero u={u} />;
}

async function PanelGerencial({ u }: { u: UsuarioActual }) {
  const hoy = hoyISO();
  const inicioMes = hoy.slice(0, 8) + '01';
  const permitidos = await almacenesPermitidos(u);
  const [vHoy, vMes, inv, dias, cot] = await Promise.all([
    ventasPorAlmacen(permitidos, hoy, hoy),
    ventasPorAlmacen(permitidos, inicioMes, hoy),
    inventarioValorizado(permitidos),
    ventasPorDia(permitidos, sumarDias(hoy, -29), hoy),
    cotizacionesVigentes(permitidos),
  ]);
  const suma = (xs: { [k: string]: unknown }[], k: string) => xs.reduce((s, x) => s + Number(x[k] || 0), 0);
  const hoyTotal = suma(vHoy, 'total');
  const mesBase = suma(vMes, 'base');
  const mesUtil = suma(vMes, 'utilidad');
  const invCosto = suma(inv, 'valor_costo');

  // Agrupa por región para la tabla.
  const regiones = new Map<string, { almacenes: { id: number; nombre: string; hoy: number; mes: number; utilidad: number; base: number; inventario: number }[] }>();
  for (const m of vMes) {
    const g = regiones.get(m.region) ?? { almacenes: [] };
    g.almacenes.push({
      id: m.almacen_id,
      nombre: m.almacen,
      hoy: vHoy.find((h) => h.almacen_id === m.almacen_id)?.total ?? 0,
      mes: m.total,
      utilidad: m.utilidad,
      base: m.base,
      inventario: inv.find((i) => i.almacen_id === m.almacen_id)?.valor_costo ?? 0,
    });
    regiones.set(m.region, g);
  }

  return (
    <>
      <Encabezado titulo={`Hola, ${u.nombre.split(' ')[0]}`} sub={u.regionNombre ? `Región ${u.regionNombre}` : 'Todas las regiones'}>
        <Link href="/reportes" className="btn">Ver reportes</Link>
      </Encabezado>
      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi titulo="Vendido hoy" valor={pesos(hoyTotal)} nota={`${suma(vHoy, 'facturas')} facturas`} />
        <Kpi titulo="Utilidad del mes (sin IVA)" valor={pesos(mesUtil)} nota={mesBase ? `Margen ${Math.round((mesUtil / mesBase) * 100)} % · ventas ${pesos(suma(vMes, 'total'))}` : 'Sin ventas este mes'} tono="bien" />
        <Kpi titulo="Inventario a precio de costo" valor={pesos(invCosto)} nota={`${inv.length} almacenes`} />
        <Kpi titulo="Cotizaciones vigentes" valor={pesos(cot.valor)} nota={`${cot.n} por cerrar`} />
      </div>

      <div className="tarjeta mb-5 p-4">
        <div className="mb-6 text-sm font-semibold">Ventas de los últimos 30 días</div>
        <GraficaVentas datos={dias} />
      </div>

      <div className="tarjeta overflow-x-auto">
        <table className="tabla">
          <thead>
            <tr>
              <th>Región / almacén</th>
              <th className="num">Hoy</th>
              <th className="num">Mes</th>
              <th className="num">Utilidad mes</th>
              <th className="num">Margen</th>
              <th className="num">Inventario a costo</th>
            </tr>
          </thead>
          {[...regiones.entries()].map(([region, g]) => {
            const t = g.almacenes.reduce((s, a) => ({ hoy: s.hoy + a.hoy, mes: s.mes + a.mes, utilidad: s.utilidad + a.utilidad, base: s.base + a.base, inventario: s.inventario + a.inventario }), { hoy: 0, mes: 0, utilidad: 0, base: 0, inventario: 0 });
            return (
              <tbody key={region}>
                <tr className="bg-slate-50 font-semibold">
                  <td>{region}</td>
                  <td className="num">{pesos(t.hoy)}</td>
                  <td className="num">{pesos(t.mes)}</td>
                  <td className="num">{pesos(t.utilidad)}</td>
                  <td className="num">{t.base ? `${Math.round((t.utilidad / t.base) * 100)} %` : '—'}</td>
                  <td className="num">{pesos(t.inventario)}</td>
                </tr>
                {g.almacenes.map((a) => (
                  <tr key={a.id}>
                    <td className="pl-8">{a.nombre}</td>
                    <td className="num">{pesos(a.hoy)}</td>
                    <td className="num">{pesos(a.mes)}</td>
                    <td className="num">{pesos(a.utilidad)}</td>
                    <td className="num">{a.base ? `${Math.round((a.utilidad / a.base) * 100)} %` : '—'}</td>
                    <td className="num"><Link href={`/inventario?almacen=${a.id}`} className="hover:underline">{pesos(a.inventario)}</Link></td>
                  </tr>
                ))}
              </tbody>
            );
          })}
        </table>
        {!regiones.size && <Vacio>Aún no hay almacenes. Créalos en «Regiones y almacenes».</Vacio>}
      </div>
    </>
  );
}

async function cotizacionesVigentes(permitidos: number[] | null) {
  const c = schema.cotizaciones;
  const [r] = await db
    .select({ n: sql<number>`COUNT(*)::int`, valor: sql<number>`COALESCE(SUM(${c.total}), 0)::float` })
    .from(c)
    .where(and(eq(c.estado, 'PENDIENTE'), gte(c.validaHasta, hoyISO()), permitidos === null ? undefined : permitidos.length ? sql`${c.almacenId} IN (${sql.join(permitidos.map((x) => sql`${x}`), sql`, `)})` : sql`FALSE`));
  return r;
}

async function PanelCajero({ u }: { u: UsuarioActual }) {
  const turno = puede(u.rol, 'facturar') ? await turnoAbierto(u.id) : null;
  const resumen = turno ? await resumenTurno(turno.id) : null;
  const { cotizaciones: c, clientes } = schema;
  const porVencer = u.almacenId
    ? await db
        .select({ id: c.id, numero: c.numero, total: c.total, validaHasta: c.validaHasta, cliente: clientes.nombre })
        .from(c)
        .innerJoin(clientes, eq(clientes.id, c.clienteId))
        .where(and(eq(c.almacenId, u.almacenId), eq(c.estado, 'PENDIENTE'), gte(c.validaHasta, hoyISO())))
        .orderBy(asc(c.validaHasta))
        .limit(8)
    : [];

  return (
    <>
      <Encabezado titulo={`Hola, ${u.nombre.split(' ')[0]}`} sub={u.almacenNombre ?? ''} />
      <div className="mb-5 grid gap-4 md:grid-cols-3">
        <div className="tarjeta p-5 md:col-span-1">
          {turno ? (
            <>
              <div className="text-xs font-medium text-slate-500 uppercase">Caja abierta</div>
              <div className="text-lg font-semibold">{turno.cajaNombre}</div>
              <div className="mt-2 text-2xl font-semibold tabular-nums">{pesos(resumen?.total)}</div>
              <div className="text-xs text-slate-500">{resumen?.emitidas} facturas en este turno</div>
              <div className="mt-4 flex gap-2">
                <Link href="/facturar" className="btn-primario">Facturar</Link>
                <Link href="/caja" className="btn">Ver caja</Link>
              </div>
            </>
          ) : (
            <>
              <div className="text-xs font-medium text-slate-500 uppercase">Caja cerrada</div>
              <p className="my-2 text-sm text-slate-600">Abre tu caja para empezar a facturar.</p>
              <Link href="/caja" className="btn-primario">Abrir caja</Link>
            </>
          )}
        </div>
        <div className="tarjeta md:col-span-2">
          <div className="flex items-center justify-between border-b px-4 py-3">
            <span className="font-semibold">Cotizaciones por cerrar</span>
            <Link href="/cotizaciones/nueva" className="btn btn-chico">+ Cotizar</Link>
          </div>
          <table className="tabla">
            <tbody>
              {porVencer.map((x) => (
                <tr key={x.id}>
                  <td><Link className="text-marca-600 hover:underline" href={`/cotizaciones/${x.id}`}>{numeroCotizacion(x.numero)}</Link></td>
                  <td>{x.cliente}</td>
                  <td className="text-slate-500">vence {fecha(x.validaHasta)}</td>
                  <td className="num">{pesos(x.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!porVencer.length && <Vacio>No hay cotizaciones vigentes.</Vacio>}
        </div>
      </div>
    </>
  );
}
