import Link from 'next/link';
import { redirect } from 'next/navigation';
import { and, asc, eq, gte, sql } from 'drizzle-orm';
import {
  ArrowRight,
  Boxes,
  Building2,
  FileText,
  MapPinned,
  PackagePlus,
  Plus,
  ScanBarcode,
  TrendingUp,
  TriangleAlert,
  UserPlus,
  Users,
  Wallet,
  PiggyBank,
  Package,
} from 'lucide-react';
import { db, schema } from '@/db';
import { resumenTurno, turnoPorContar } from '@/lib/caja';
import { HORARIO_TEXTO } from '@/lib/horario';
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
  if (u.rol === 'VENTAS') redirect('/ventas');
  return puede(u.rol, 'verCostos') ? <PanelGerencial u={u} /> : <PanelCajero u={u} />;
}

const saludo = () => {
  const h = Number(new Intl.DateTimeFormat('es-CO', { timeZone: 'America/Bogota', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  return h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
};

async function PanelGerencial({ u }: { u: UsuarioActual }) {
  const hoy = hoyISO();
  const inicioMes = hoy.slice(0, 8) + '01';
  const permitidos = await almacenesPermitidos(u);
  const esAdmin = u.rol === 'ADMIN';
  const [vHoy, vMes, inv, dias, cot, conteos] = await Promise.all([
    ventasPorAlmacen(permitidos, hoy, hoy),
    ventasPorAlmacen(permitidos, inicioMes, hoy),
    inventarioValorizado(permitidos),
    ventasPorDia(permitidos, sumarDias(hoy, -29), hoy),
    cotizacionesVigentes(permitidos),
    contarEstructura(),
  ]);
  const suma = (xs: { [k: string]: unknown }[], k: string) => xs.reduce((s, x) => s + Number(x[k] || 0), 0);
  const hoyTotal = suma(vHoy, 'total');
  const mesBase = suma(vMes, 'base');
  const mesUtil = suma(vMes, 'utilidad');
  const invCosto = suma(inv, 'valor_costo');
  const bajoMinimo = suma(inv, 'bajo_minimo');

  const regiones = new Map<string, { id: number; nombre: string; hoy: number; mes: number; utilidad: number; base: number; inventario: number }[]>();
  for (const m of vMes) {
    const g = regiones.get(m.region) ?? [];
    g.push({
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
      <Encabezado titulo={`${saludo()}, ${u.nombre.split(' ')[0]}`} sub={esAdmin ? 'Resumen de la operación en todas las regiones' : u.regionNombre ? `Región ${u.regionNombre}` : 'Todas las regiones'}>
        <Link href="/ventas" className="btn"><TrendingUp /> Ventas de hoy</Link>
        {esAdmin ? <Link href="/productos/nuevo" className="btn-primario"><Plus /> Nuevo producto</Link> : <Link href="/reportes" className="btn-primario">Ver reportes</Link>}
      </Encabezado>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi destacado titulo="Vendido hoy" valor={pesos(hoyTotal)} icono={TrendingUp} nota={`${suma(vHoy, 'facturas')} factura(s) en ${vHoy.filter((v) => v.facturas > 0).length} de ${vHoy.length} almacenes`} />
        <Kpi titulo="Inventario a precio de costo" valor={pesos(invCosto)} icono={Boxes} tono="marca" nota={`${inv.length} almacenes · ${pesos(suma(inv, 'valor_venta'))} a precio de venta`} />
        <Kpi titulo="Utilidad del mes (sin IVA)" valor={pesos(mesUtil)} icono={PiggyBank} tono="bien" nota={mesBase ? `Margen ${Math.round((mesUtil / mesBase) * 100)} % sobre ${pesos(mesBase)}` : 'Sin ventas este mes'} />
        {esAdmin ? (
          <Kpi titulo="Alertas de stock mínimo" valor={bajoMinimo} icono={TriangleAlert} tono={bajoMinimo ? 'alerta' : 'normal'} nota={bajoMinimo ? <Link href="/inventario?filtro=bajo" className="enlace">Producto por almacén · revisar</Link> : 'Todo el inventario está sobre el mínimo'} />
        ) : (
          <Kpi titulo="Cotizaciones vigentes" valor={pesos(cot.valor)} icono={FileText} nota={`${cot.n} por cerrar`} />
        )}
      </div>

      {esAdmin && (
        <div className="mb-6 grid gap-4 lg:grid-cols-4">
          <Atajo href="/admin/almacenes" icono={MapPinned} titulo="Regiones" valor={conteos.regiones} texto="Crear o editar regiones" />
          <Atajo href="/admin/almacenes" icono={Building2} titulo="Almacenes" valor={conteos.almacenes} texto={`${conteos.cajas} cajas en total`} />
          <Atajo href="/admin/usuarios" icono={Users} titulo="Usuarios activos" valor={conteos.usuarios} texto="Asignar personal a almacenes" accionIcono={UserPlus} />
          <Atajo href="/productos" icono={Package} titulo="Productos" valor={conteos.productos} texto="Catálogo unificado" accionIcono={PackagePlus} />
        </div>
      )}

      <div className="mb-6 grid gap-6 xl:grid-cols-3">
        <div className="tarjeta xl:col-span-2">
          <div className="tarjeta-cabeza">
            <div className="tarjeta-titulo">Ventas de los últimos 30 días</div>
            <span className="text-xs text-slate-500">Total {pesos(suma(dias, 'total'))}</span>
          </div>
          <div className="p-5 pt-6"><GraficaVentas datos={dias} /></div>
        </div>
        <div className="tarjeta">
          <div className="tarjeta-cabeza"><div className="tarjeta-titulo">Inventario por almacén</div><span className="text-xs text-slate-500">a costo</span></div>
          <ul className="space-y-3.5 p-5">
            {[...inv].sort((a, b) => b.valor_costo - a.valor_costo).slice(0, 7).map((a) => (
              <li key={a.almacen_id}>
                <div className="mb-1 flex items-baseline justify-between gap-2 text-sm">
                  <Link href={`/inventario?almacen=${a.almacen_id}`} className="truncate font-medium text-slate-700 hover:text-marca-600">{a.almacen}</Link>
                  <span className="shrink-0 font-medium tabular-nums text-slate-900">{pesos(a.valor_costo)}</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                  <div className="h-full rounded-full bg-marca-500" style={{ width: `${invCosto ? (a.valor_costo / invCosto) * 100 : 0}%` }} />
                </div>
              </li>
            ))}
            {!inv.length && <Vacio>Sin almacenes.</Vacio>}
          </ul>
        </div>
      </div>

      <div className="tarjeta overflow-hidden">
        <div className="tarjeta-cabeza"><div className="tarjeta-titulo">Regiones y almacenes</div></div>
        <div className="overflow-x-auto">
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
              const t = g.reduce((s, a) => ({ hoy: s.hoy + a.hoy, mes: s.mes + a.mes, utilidad: s.utilidad + a.utilidad, base: s.base + a.base, inventario: s.inventario + a.inventario }), { hoy: 0, mes: 0, utilidad: 0, base: 0, inventario: 0 });
              return (
                <tbody key={region}>
                  <tr className="hover:bg-transparent">
                    <td className="bg-slate-50/60 font-semibold text-slate-900">{region}</td>
                    <td className="num bg-slate-50/60 font-semibold text-slate-900">{pesos(t.hoy)}</td>
                    <td className="num bg-slate-50/60 font-semibold text-slate-900">{pesos(t.mes)}</td>
                    <td className="num bg-slate-50/60 font-semibold text-slate-900">{pesos(t.utilidad)}</td>
                    <td className="num bg-slate-50/60 font-semibold text-slate-900">{t.base ? `${Math.round((t.utilidad / t.base) * 100)} %` : '—'}</td>
                    <td className="num bg-slate-50/60 font-semibold text-slate-900">{pesos(t.inventario)}</td>
                  </tr>
                  {g.map((a) => (
                    <tr key={a.id}>
                      <td className="pl-8">{a.nombre}</td>
                      <td className="num">{pesos(a.hoy)}</td>
                      <td className="num">{pesos(a.mes)}</td>
                      <td className="num">{pesos(a.utilidad)}</td>
                      <td className="num">{a.base ? `${Math.round((a.utilidad / a.base) * 100)} %` : '—'}</td>
                      <td className="num"><Link href={`/inventario?almacen=${a.id}`} className="hover:enlace">{pesos(a.inventario)}</Link></td>
                    </tr>
                  ))}
                </tbody>
              );
            })}
          </table>
          {!regiones.size && <Vacio icono={Building2} accion={esAdmin && <Link href="/admin/almacenes" className="btn-primario"><Plus /> Crear región y almacén</Link>}>Aún no hay almacenes.</Vacio>}
        </div>
      </div>
    </>
  );
}

function Atajo({ href, icono: Icono, titulo, valor, texto, accionIcono: Accion = ArrowRight }: { href: string; icono: React.ComponentType<{ className?: string }>; titulo: string; valor: number; texto: string; accionIcono?: React.ComponentType<{ className?: string }> }) {
  return (
    <Link href={href} className="tarjeta group flex items-center gap-4 p-4 transition hover:border-marca-200 hover:shadow-flota">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600 transition group-hover:bg-marca-50 group-hover:text-marca-600"><Icono className="size-5" /></span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2"><span className="text-xl font-semibold tabular-nums">{valor}</span><span className="text-sm font-medium text-slate-700">{titulo}</span></div>
        <div className="truncate text-xs text-slate-500">{texto}</div>
      </div>
      <Accion className="size-4 text-slate-300 transition group-hover:text-marca-500" />
    </Link>
  );
}

async function contarEstructura() {
  const r = await db.execute(sql`
    SELECT (SELECT COUNT(*) FROM regiones WHERE activo)::int AS regiones,
           (SELECT COUNT(*) FROM almacenes WHERE activo)::int AS almacenes,
           (SELECT COUNT(*) FROM cajas c JOIN almacenes a ON a.id = c.almacen_id WHERE c.activo AND a.activo)::int AS cajas,
           (SELECT COUNT(*) FROM usuarios WHERE activo)::int AS usuarios,
           (SELECT COUNT(*) FROM productos WHERE activo)::int AS productos`);
  return r.rows[0] as { regiones: number; almacenes: number; cajas: number; usuarios: number; productos: number };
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
  const turno = await turnoAbierto(u.id);
  const pendiente = turno ? null : await turnoPorContar(u.id);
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
      <Encabezado titulo={`${saludo()}, ${u.nombre.split(' ')[0]}`} sub={u.almacenNombre ?? ''}>
        <Link href="/cotizaciones/nueva" className="btn"><FileText /> Nueva cotización</Link>
        <Link href={turno ? '/facturar' : '/caja'} className="btn-primario"><ScanBarcode /> Facturar</Link>
      </Encabezado>
      <div className="grid gap-6 lg:grid-cols-3">
        {turno ? (
          <div className="relative overflow-hidden rounded-xl bg-gradient-to-br from-marca-600 to-marca-800 p-6 text-white shadow-suave">
            <div className="absolute -top-12 -right-12 size-40 rounded-full bg-white/10" aria-hidden />
            <div className="relative flex items-center gap-2 text-sm text-marca-100"><Wallet className="size-4" /> {turno.cajaNombre} · abierta</div>
            <div className="relative mt-4 text-[32px] leading-none font-semibold tracking-tight tabular-nums">{pesos(resumen?.total)}</div>
            <div className="relative mt-2 text-sm text-marca-100">{resumen?.emitidas} facturas en este turno</div>
            <dl className="relative mt-5 grid grid-cols-3 gap-2 border-t border-white/15 pt-4 text-xs">
              <div><dt className="text-marca-200">Efectivo</dt><dd className="mt-0.5 font-medium tabular-nums">{pesos(resumen?.porMetodo.EFECTIVO)}</dd></div>
              <div><dt className="text-marca-200">Tarjeta</dt><dd className="mt-0.5 font-medium tabular-nums">{pesos(resumen?.porMetodo.TARJETA)}</dd></div>
              <div><dt className="text-marca-200">Transf.</dt><dd className="mt-0.5 font-medium tabular-nums">{pesos(resumen?.porMetodo.TRANSFERENCIA)}</dd></div>
            </dl>
            <div className="relative mt-5 flex gap-2">
              <Link href="/facturar" className="btn border-white bg-white text-marca-700 hover:bg-marca-50">Facturar</Link>
              <Link href="/caja" className="btn border-white/25 bg-white/10 text-white shadow-none hover:border-white/40 hover:bg-white/15">Ver caja</Link>
            </div>
          </div>
        ) : (
          <div className="tarjeta flex flex-col items-start p-6">
            <span className="flex size-10 items-center justify-center rounded-lg bg-slate-100 text-slate-500"><Wallet className="size-5" /></span>
            <div className="mt-4 text-base font-semibold">Tu caja está cerrada</div>
            <p className="mt-1 mb-5 text-sm text-slate-500">
              {pendiente ? 'Se cerró automáticamente y falta registrar lo que contaste en el cajón.' : `Facturación de ${HORARIO_TEXTO}. Ábrela con la base de efectivo para empezar.`}
            </p>
            <Link href="/caja" className="btn-primario mt-auto">{pendiente ? 'Registrar conteo' : 'Abrir caja'}</Link>
          </div>
        )}
        <div className="tarjeta lg:col-span-2">
          <div className="tarjeta-cabeza">
            <div className="tarjeta-titulo">Cotizaciones por cerrar</div>
            <Link href="/cotizaciones" className="text-xs enlace">Ver todas</Link>
          </div>
          <table className="tabla">
            <tbody>
              {porVencer.map((x) => (
                <tr key={x.id}>
                  <td><Link className="enlace font-mono text-[13px]" href={`/cotizaciones/${x.id}`}>{numeroCotizacion(x.numero)}</Link></td>
                  <td className="font-medium text-slate-900">{x.cliente}</td>
                  <td className="text-slate-500">Vence {fecha(x.validaHasta)}</td>
                  <td className="num font-medium text-slate-900">{pesos(x.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!porVencer.length && <Vacio icono={FileText}>No hay cotizaciones vigentes.</Vacio>}
        </div>
      </div>
    </>
  );
}
