import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { fechaHora } from '@/lib/formato';
import { puedeVerAlmacen, requerirPermiso } from '@/lib/usuario';
import { HojaImpresion } from '@/components/hoja-impresion';

const METODO: Record<string, string> = { EFECTIVO: 'Efectivo', TARJETA: 'Tarjeta', TRANSFERENCIA: 'Transferencia' };

export default async function ImprimirFactura({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ticket?: string }> }) {
  const u = await requerirPermiso('verDocumentos');
  const { id } = await params;
  const { ticket } = await searchParams;
  const f = await db.query.facturas.findFirst({ where: (x, { eq }) => eq(x.id, Number(id)) });
  if (!f || !(await puedeVerAlmacen(u, f.almacenId))) notFound();
  const [almacen, cliente, items, pagos] = await Promise.all([
    db.query.almacenes.findFirst({ where: (x, { eq }) => eq(x.id, f.almacenId) }),
    db.query.clientes.findFirst({ where: (x, { eq }) => eq(x.id, f.clienteId) }),
    db.select().from(schema.facturaItems).where(eq(schema.facturaItems.facturaId, f.id)).orderBy(schema.facturaItems.id),
    db.select().from(schema.facturaPagos).where(eq(schema.facturaPagos.facturaId, f.id)),
  ]);
  const listaPagos: [string, number][] = pagos.map((p) => [METODO[p.metodo], p.valor]);
  if (f.cambio > 0) listaPagos.push(['Recibido', f.recibido], ['Cambio', f.cambio]);
  return (
    <HojaImpresion
      titulo="Factura de venta"
      numero={`${f.prefijo}-${f.numero}`}
      fecha={fechaHora(f.creadoEn)}
      almacen={almacen!}
      cliente={cliente!}
      items={items}
      totales={f}
      pagos={listaPagos}
      notas={f.notas}
      sello={f.estado === 'ANULADA' ? 'ANULADA' : undefined}
      ticket={ticket === '1'}
    />
  );
}
