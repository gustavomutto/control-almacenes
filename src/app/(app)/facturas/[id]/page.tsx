import Link from 'next/link';
import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { fechaHora, numeroCotizacion, pesos } from '@/lib/formato';
import { puede } from '@/lib/permisos';
import { puedeVerAlmacen, requerirPermiso } from '@/lib/usuario';
import { DocumentoVista } from '@/components/documento-vista';
import { FormAnular } from '@/components/form-anular';
import { Aviso, Encabezado, Estado } from '@/components/ui';
import { accionAnularFactura } from './actions';

const METODO: Record<string, string> = { EFECTIVO: 'Efectivo', TARJETA: 'Tarjeta', TRANSFERENCIA: 'Transferencia' };

export default async function FacturaDetalle({ params }: { params: Promise<{ id: string }> }) {
  const u = await requerirPermiso('verDocumentos');
  const { id } = await params;
  const { facturas, facturaItems, facturaPagos, clientes, almacenes, cajas, usuarios, cotizaciones } = schema;
  const [r] = await db
    .select({ f: facturas, cliente: clientes, almacen: almacenes.nombre, caja: cajas.nombre, cajero: usuarios.nombre, cotNumero: cotizaciones.numero })
    .from(facturas)
    .innerJoin(clientes, eq(clientes.id, facturas.clienteId))
    .innerJoin(almacenes, eq(almacenes.id, facturas.almacenId))
    .innerJoin(cajas, eq(cajas.id, facturas.cajaId))
    .innerJoin(usuarios, eq(usuarios.id, facturas.usuarioId))
    .leftJoin(cotizaciones, eq(cotizaciones.id, facturas.cotizacionId))
    .where(eq(facturas.id, Number(id)));
  if (!r || !(await puedeVerAlmacen(u, r.f.almacenId))) notFound();

  const verCostos = puede(u.rol, 'verCostos');
  const items = await db
    .select({
      id: facturaItems.id,
      descripcion: facturaItems.descripcion,
      cantidad: facturaItems.cantidad,
      precioUnit: facturaItems.precioUnit,
      descuentoPct: facturaItems.descuentoPct,
      ivaPct: facturaItems.ivaPct,
      total: facturaItems.total,
      // El costo solo sale de la base si el rol lo puede ver.
      ...(verCostos ? { costoUnit: facturaItems.costoUnit } : {}),
    })
    .from(facturaItems)
    .where(eq(facturaItems.facturaId, r.f.id))
    .orderBy(facturaItems.id);
  const pagos = await db.select().from(facturaPagos).where(eq(facturaPagos.facturaId, r.f.id));
  const anulador = r.f.anuladaPor ? await db.query.usuarios.findFirst({ where: (x, { eq }) => eq(x.id, r.f.anuladaPor!) }) : null;

  return (
    <>
      <Encabezado titulo={`Factura ${r.f.prefijo}-${r.f.numero}`} sub={`${r.almacen} · ${r.caja} · ${r.cajero} · ${fechaHora(r.f.creadoEn)}`}>
        <Link href={`/imprimir/factura/${r.f.id}`} target="_blank" className="btn">Imprimir</Link>
      </Encabezado>
      <div className="mb-4 space-y-2">
        {r.f.estado === 'ANULADA' && (
          <Aviso tipo="error">Anulada el {fechaHora(r.f.anuladaEn)} por {anulador?.nombre}: {r.f.motivoAnulacion}. La mercancía volvió al inventario.</Aviso>
        )}
        {r.cotNumero && (
          <Aviso>Viene de la cotización <Link className="font-medium underline" href={`/cotizaciones/${r.f.cotizacionId}`}>{numeroCotizacion(r.cotNumero)}</Link>.</Aviso>
        )}
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
        <div className="tarjeta overflow-x-auto">
          <DocumentoVista items={items} totales={r.f} verCosto={verCostos} />
        </div>
        <div className="space-y-4">
          <div className="tarjeta space-y-2 p-4 text-sm">
            <div className="flex justify-between"><span className="text-slate-500">Estado</span><Estado valor={r.f.estado} /></div>
            <div className="border-t pt-2">
              <div className="font-medium">{r.cliente.nombre}</div>
              <div className="text-slate-500">{r.cliente.tipoDocumento} {r.cliente.documento}</div>
            </div>
            <div className="space-y-1 border-t pt-2">
              {pagos.map((p) => (
                <div key={p.id} className="flex justify-between">
                  <span>{METODO[p.metodo]} {p.referencia && <span className="text-xs text-slate-400">({p.referencia})</span>}</span>
                  <span className="tabular-nums">{pesos(p.valor)}</span>
                </div>
              ))}
              {r.f.cambio > 0 && (
                <div className="flex justify-between text-slate-500"><span>Recibido {pesos(r.f.recibido)} · cambio</span><span className="tabular-nums">{pesos(r.f.cambio)}</span></div>
              )}
            </div>
            {r.f.notas && <div className="border-t pt-2 text-slate-600">{r.f.notas}</div>}
          </div>
          {r.f.estado === 'EMITIDA' && puede(u.rol, 'anularFactura') && (
            <FormAnular id={r.f.id} accion={accionAnularFactura} texto="Anular factura" ayuda="La mercancía vuelve al inventario y la venta deja de contar. Si venía de una cotización, esta vuelve a quedar pendiente." />
          )}
        </div>
      </div>
    </>
  );
}
