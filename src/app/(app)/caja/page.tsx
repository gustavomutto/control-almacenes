import Link from 'next/link';
import { ArrowLeftRight, Banknote, Clock, CreditCard, ScanBarcode, TrendingUp } from 'lucide-react';
import { and, eq, isNull } from 'drizzle-orm';
import { db, schema } from '@/db';
import { resumenTurno, turnoPorContar } from '@/lib/caja';
import { estadoHorario, HORA_CIERRE, HORARIO_TEXTO, horaTexto, motivoFueraDeHorario } from '@/lib/horario';
import { turnoAbierto } from '@/lib/facturas';
import { fecha, fechaHora, pesos, ZONA } from '@/lib/formato';
import { filtroAlmacenes, almacenesPermitidos, requerirPermiso } from '@/lib/usuario';
import { Encabezado, Kpi } from '@/components/ui';
import { FormAbrir, FormCerrar, FormConteo } from './formularios';

const horaCorta = (d: string | Date) => new Intl.DateTimeFormat('es-CO', { timeZone: ZONA, hour: 'numeric', minute: '2-digit' }).format(new Date(d));

export const metadata = { title: 'Mi caja' };

export default async function CajaPage() {
  const u = await requerirPermiso('facturar');
  const turno = await turnoAbierto(u.id);

  if (!turno) {
    const { cajas, almacenes, turnosCaja, usuarios } = schema;
    const filas = await db
      .select({ id: cajas.id, nombre: cajas.nombre, almacen: almacenes.nombre, ocupada: usuarios.nombre })
      .from(cajas)
      .innerJoin(almacenes, eq(almacenes.id, cajas.almacenId))
      .leftJoin(turnosCaja, and(eq(turnosCaja.cajaId, cajas.id), isNull(turnosCaja.cerradoEn)))
      .leftJoin(usuarios, eq(usuarios.id, turnosCaja.usuarioId))
      .where(and(eq(cajas.activo, true), eq(almacenes.activo, true), filtroAlmacenes(cajas.almacenId, await almacenesPermitidos(u))))
      .orderBy(almacenes.nombre, cajas.nombre);
    const pendiente = await turnoPorContar(u.id);
    const horario = estadoHorario();
    return (
      <>
        <Encabezado titulo="Mi caja" sub={`Horario de facturación: ${HORARIO_TEXTO} · a las ${horaTexto(HORA_CIERRE)} las cajas se cierran solas`} />
        <div className="grid max-w-4xl gap-6 lg:grid-cols-2">
          {pendiente && (
            <div className="tarjeta border-amber-200 p-6">
              <div className="mb-1 flex items-center gap-2 text-sm font-semibold text-amber-700"><Clock className="size-4" /> Cierre automático · falta el conteo</div>
              <p className="mb-4 text-sm text-slate-600">
                {pendiente.almacen} · {pendiente.caja} se cerró a las {horaCorta(pendiente.cerrado_en)} del {fecha(pendiente.cerrado_en)}.
                Cuenta el efectivo del cajón y regístralo para saber si cuadró.
              </p>
              <dl className="mb-5 space-y-2 rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
                <div className="flex justify-between"><dt>Base inicial</dt><dd className="tabular-nums">{pesos(pendiente.base_inicial)}</dd></div>
                <div className="flex justify-between font-semibold text-slate-900"><dt>Efectivo esperado</dt><dd className="tabular-nums">{pesos(pendiente.efectivo_esperado)}</dd></div>
              </dl>
              <FormConteo turnoId={pendiente.id} />
            </div>
          )}
          <div className="tarjeta self-start p-6">
            {!filas.length ? (
              <p className="text-sm text-slate-600">Tu almacén no tiene cajas creadas. Pídele al administrador que cree una.</p>
            ) : horario === 'abierto' ? (
              <FormAbrir cajas={filas} />
            ) : (
              <div className="flex gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500"><Clock className="size-5" /></span>
                <div>
                  <div className="font-semibold text-slate-900">{horario === 'antes' ? 'Todavía no es hora de abrir' : 'La facturación de hoy terminó'}</div>
                  <p className="mt-1 text-sm text-slate-500">{motivoFueraDeHorario()}</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </>
    );
  }

  const r = await resumenTurno(turno.id);
  const esperado = turno.baseInicial + r.porMetodo.EFECTIVO;
  return (
    <>
      <Encabezado titulo={`${turno.almacenNombre} · ${turno.cajaNombre}`} sub={`Abierta desde ${fechaHora(turno.abiertoEn)} · se cierra automáticamente a las ${horaTexto(HORA_CIERRE)}`}>
        <Link href="/facturar" className="btn-primario"><ScanBarcode /> Ir a facturar</Link>
      </Encabezado>
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi destacado icono={TrendingUp} titulo="Vendido en el turno" valor={pesos(r.total)} nota={`${r.emitidas} facturas${r.anuladas ? ` · ${r.anuladas} anuladas` : ''}`} />
        <Kpi titulo="Efectivo" icono={Banknote} tono="bien" valor={pesos(r.porMetodo.EFECTIVO)} />
        <Kpi titulo="Tarjeta" icono={CreditCard} tono="marca" valor={pesos(r.porMetodo.TARJETA)} />
        <Kpi titulo="Transferencia" icono={ArrowLeftRight} tono="marca" valor={pesos(r.porMetodo.TRANSFERENCIA)} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="tarjeta p-5">
          <h2 className="mb-4 text-sm font-semibold text-slate-900">Cuánto debe haber en el cajón</h2>
          <dl className="space-y-2 text-sm text-slate-600">
            <div className="flex justify-between"><dt>Base inicial</dt><dd className="tabular-nums">{pesos(turno.baseInicial)}</dd></div>
            <div className="flex justify-between"><dt>+ Ventas en efectivo</dt><dd className="tabular-nums">{pesos(r.porMetodo.EFECTIVO)}</dd></div>
            <div className="flex justify-between border-t border-slate-200 pt-2 font-semibold text-slate-900"><dt>= Efectivo esperado</dt><dd className="tabular-nums">{pesos(esperado)}</dd></div>
          </dl>
          <p className="mt-3 text-xs text-slate-500">La tarjeta y la transferencia no están en el cajón: ya entraron al banco.</p>
        </div>
        <div className="tarjeta p-5">
          <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900"><Clock className="size-4 text-slate-400" /> Cierre automático a las {horaTexto(HORA_CIERRE)}</h2>
          <p className="text-sm text-slate-500">No tienes que cerrar la caja: el sistema la cierra sola a esa hora con el efectivo esperado. Después cuentas el cajón y registras lo contado aquí mismo.</p>
          <details className="desplegable mt-5 border-t border-slate-100 pt-4">
            <summary>Cerrar antes de la hora</summary>
            <div className="mt-4"><FormCerrar turnoId={turno.id} /></div>
          </details>
        </div>
      </div>
    </>
  );
}
