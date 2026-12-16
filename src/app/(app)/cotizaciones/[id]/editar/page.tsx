import { notFound, redirect } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { catalogoAlmacen } from '@/lib/documentos';
import { numeroCotizacion } from '@/lib/formato';
import { puedeVerAlmacen, requerirPermiso } from '@/lib/usuario';
import { EditorDocumento } from '@/components/editor-documento';
import { Encabezado } from '@/components/ui';

export default async function EditarCotizacion({ params }: { params: Promise<{ id: string }> }) {
  const u = await requerirPermiso('cotizar');
  const { id } = await params;
  const cot = await db.query.cotizaciones.findFirst({ where: (c, { eq }) => eq(c.id, Number(id)) });
  if (!cot || !(await puedeVerAlmacen(u, cot.almacenId))) notFound();
  if (cot.estado !== 'PENDIENTE') redirect(`/cotizaciones/${cot.id}`);

  const [items, cl, almacen, productos] = await Promise.all([
    db.select().from(schema.cotizacionItems).where(eq(schema.cotizacionItems.cotizacionId, cot.id)),
    db.query.clientes.findFirst({ where: (c, { eq }) => eq(c.id, cot.clienteId) }),
    db.query.almacenes.findFirst({ where: (a, { eq }) => eq(a.id, cot.almacenId) }),
    catalogoAlmacen(db, cot.almacenId),
  ]);
  const activos = new Set(productos.map((p) => p.id));

  return (
    <>
      <Encabezado titulo={`Corregir ${numeroCotizacion(cot.numero)}`} sub={`${almacen?.nombre} · conserva su número; la validez se renueva desde hoy`} />
      <EditorDocumento
        modo="cotizacion"
        productos={productos}
        clienteInicial={cl ? { id: cl.id, nombre: cl.nombre, documento: cl.documento, tipoDocumento: cl.tipoDocumento, telefono: cl.telefono } : null}
        lineasIniciales={items.filter((i) => activos.has(i.productoId)).map((i) => ({ productoId: i.productoId, cantidad: i.cantidad, precioUnit: i.precioUnit, descuentoPct: i.descuentoPct }))}
        notasIniciales={cot.notas}
        editarCotizacionId={cot.id}
        almacenId={cot.almacenId}
        diasValidez={almacen?.diasValidezCotizacion}
      />
    </>
  );
}
