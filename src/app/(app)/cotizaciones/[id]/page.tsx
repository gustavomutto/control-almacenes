import Link from 'next/link';
import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { estadoVisible } from '@/lib/cotizaciones';
import { turnoAbierto } from '@/lib/facturas';
import { fecha, fechaHora, numeroCotizacion } from '@/lib/formato';
import { puede } from '@/lib/permisos';
import { puedeVerAlmacen, requerirPermiso } from '@/lib/usuario';
import { DocumentoVista } from '@/components/documento-vista';
import { FormAnular } from '@/components/form-anular';
import { Aviso, Encabezado, Estado } from '@/components/ui';
import { accionAnularCotizacion } from './actions';

export default async function CotizacionDetalle({ params }: { params: Promise<{ id: string }> }) {
  const u = await requerirPermiso('verCotizaciones');
  const { id } = await params;
  const { cotizaciones, cotizacionItems, clientes, almacenes, usuarios, facturas } = schema;
  const [c] = await db
    .select({
      cot: cotizaciones,
      cliente: clientes,
      almacen: almacenes.nombre,
      vendedor: usuarios.nombre,
    })
    .from(cotizaciones)
    .innerJoin(clientes, eq(clientes.id, cotizaciones.clienteId))
    .innerJoin(almacenes, eq(almacenes.id, cotizaciones.almacenId))
    .innerJoin(usuarios, eq(usuarios.id, cotizaciones.usuarioId))
    .where(eq(cotizaciones.id, Number(id)));
  if (!c || !(await puedeVerAlmacen(u, c.cot.almacenId))) notFound();

  const items = await db.select().from(cotizacionItems).where(eq(cotizacionItems.cotizacionId, c.cot.id)).orderBy(cotizacionItems.id);
  const facturasHechas = await db
    .select({ id: facturas.id, prefijo: facturas.prefijo, numero: facturas.numero, estado: facturas.estado, creadoEn: facturas.creadoEn })
    .from(facturas)
    .where(eq(facturas.cotizacionId, c.cot.id));
  const ev = estadoVisible(c.cot);
  const pendiente = c.cot.estado === 'PENDIENTE';
  const turno = puede(u.rol, 'facturar') ? await turnoAbierto(u.id) : null;
  const puedeFacturarAqui = turno?.almacenId === c.cot.almacenId;

  return (
    <>
      <Encabezado titulo={`Cotización ${numeroCotizacion(c.cot.numero)}`} sub={`${c.almacen} · ${fechaHora(c.cot.creadoEn)} · ${c.vendedor}`}>
        <Link href={`/imprimir/cotizacion/${c.cot.id}`} target="_blank" className="btn">Imprimir</Link>
        {pendiente && puede(u.rol, 'cotizar') && <Link href={`/cotizaciones/${c.cot.id}/editar`} className="btn">Corregir</Link>}
        {pendiente && puedeFacturarAqui && <Link href={`/facturar?cotizacion=${c.cot.id}`} className="btn-primario">Facturar</Link>}
      </Encabezado>

      <div className="mb-4 space-y-2">
        {ev === 'VENCIDA' && <Aviso tipo="alerta">Venció el {fecha(c.cot.validaHasta)}. Puedes corregirla para renovar la validez, o facturarla revisando los precios.</Aviso>}
        {pendiente && puede(u.rol, 'facturar') && !puedeFacturarAqui && (
          <Aviso>Para facturar esta cotización abre una caja de <b>{c.almacen}</b>. <Link href="/caja" className="underline">Ir a mi caja</Link></Aviso>
        )}
        {c.cot.estado === 'ANULADA' && <Aviso tipo="error">Anulada el {fechaHora(c.cot.anuladaEn)}: {c.cot.motivoAnulacion}</Aviso>}
        {facturasHechas.map((f) => (
          <Aviso key={f.id} tipo={f.estado === 'EMITIDA' ? 'ok' : 'info'}>
            {f.estado === 'EMITIDA' ? 'Facturada en' : 'Se facturó (y luego se anuló) en'}{' '}
            <Link href={`/facturas/${f.id}`} className="font-medium underline">{f.prefijo}-{f.numero}</Link> el {fechaHora(f.creadoEn)}
          </Aviso>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
        <div className="tarjeta overflow-x-auto">
          <DocumentoVista items={items} totales={c.cot} />
        </div>
        <div className="space-y-4">
          <div className="tarjeta space-y-2 p-4 text-sm">
            <div className="flex justify-between"><span className="text-slate-500">Estado</span><Estado valor={ev} /></div>
            <div className="flex justify-between"><span className="text-slate-500">Válida hasta</span><span>{fecha(c.cot.validaHasta)}</span></div>
            <div className="border-t pt-2">
              <div className="font-medium">{c.cliente.nombre}</div>
              <div className="text-slate-500">{c.cliente.tipoDocumento} {c.cliente.documento}</div>
              {c.cliente.telefono && <div className="text-slate-500">Tel. {c.cliente.telefono}</div>}
            </div>
            {c.cot.notas && <div className="border-t pt-2 text-slate-600">{c.cot.notas}</div>}
          </div>
          {pendiente && puede(u.rol, 'cotizar') && (
            <FormAnular id={c.cot.id} accion={accionAnularCotizacion} texto="Anular cotización" ayuda="El cliente no la va a tomar. Queda en el historial como anulada." />
          )}
        </div>
      </div>
    </>
  );
}
