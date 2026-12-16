import Link from 'next/link';
import { ArrowLeftRight, Banknote, CreditCard, ScanBarcode, TrendingUp } from 'lucide-react';
import { and, eq, isNull } from 'drizzle-orm';
import { db, schema } from '@/db';
import { resumenTurno } from '@/lib/caja';
import { turnoAbierto } from '@/lib/facturas';
import { fechaHora, pesos } from '@/lib/formato';
import { filtroAlmacenes, almacenesPermitidos, requerirPermiso } from '@/lib/usuario';
import { Encabezado, Kpi } from '@/components/ui';
import { FormAbrir, FormCerrar } from './formularios';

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
    return (
      <>
        <Encabezado titulo="Mi caja" sub="Abre una caja para empezar a facturar" />
        <div className="tarjeta max-w-md p-6">
          {filas.length ? <FormAbrir cajas={filas} /> : <p className="text-sm text-slate-600">Tu almacén no tiene cajas creadas. Pídele al administrador que cree una.</p>}
        </div>
      </>
    );
  }

  const r = await resumenTurno(turno.id);
  const esperado = turno.baseInicial + r.porMetodo.EFECTIVO;
  return (
    <>
      <Encabezado titulo={`${turno.almacenNombre} · ${turno.cajaNombre}`} sub={`Abierta desde ${fechaHora(turno.abiertoEn)}`}>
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
          <h2 className="mb-4 text-sm font-semibold text-slate-900">Cerrar caja</h2>
          <FormCerrar turnoId={turno.id} />
        </div>
      </div>
    </>
  );
}
