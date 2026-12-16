import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { estadoVisible } from '@/lib/cotizaciones';
import { fecha, fechaHora, numeroCotizacion } from '@/lib/formato';
import { puedeVerAlmacen, requerirPermiso } from '@/lib/usuario';
import { HojaImpresion } from '@/components/hoja-impresion';

export default async function ImprimirCotizacion({ params }: { params: Promise<{ id: string }> }) {
  const u = await requerirPermiso('verCotizaciones');
  const { id } = await params;
  const c = await db.query.cotizaciones.findFirst({ where: (x, { eq }) => eq(x.id, Number(id)) });
  if (!c || !(await puedeVerAlmacen(u, c.almacenId))) notFound();
  const [almacen, cliente, items] = await Promise.all([
    db.query.almacenes.findFirst({ where: (x, { eq }) => eq(x.id, c.almacenId) }),
    db.query.clientes.findFirst({ where: (x, { eq }) => eq(x.id, c.clienteId) }),
    db.select().from(schema.cotizacionItems).where(eq(schema.cotizacionItems.cotizacionId, c.id)).orderBy(schema.cotizacionItems.id),
  ]);
  const ev = estadoVisible(c);
  return (
    <HojaImpresion
      titulo="Cotización"
      numero={numeroCotizacion(c.numero)}
      fecha={fechaHora(c.creadoEn)}
      extra={[['Válida hasta', fecha(c.validaHasta)]]}
      almacen={almacen!}
      cliente={cliente!}
      items={items}
      totales={c}
      notas={[c.notas, 'Precios sujetos a disponibilidad de inventario al momento de facturar. Esta cotización no es una factura.'].filter(Boolean).join(' · ')}
      sello={ev === 'ANULADA' ? 'ANULADA' : ev === 'VENCIDA' ? 'VENCIDA' : undefined}
    />
  );
}
