/**
 * Cotizaciones.
 *
 * Una cotización es una promesa de precio por un tiempo limitado. NO mueve inventario ni
 * caja: sirve para que el cliente decida. Su ciclo de vida:
 *
 *   PENDIENTE ──(se factura)──► FACTURADA
 *       │  └──(pasa la fecha «válida hasta»)──► se muestra VENCIDA (se puede renovar o facturar revisando precios)
 *       └──(se anula, con motivo)──► ANULADA
 *
 *   Si la factura que salió de una cotización se anula, la cotización vuelve a PENDIENTE.
 *
 * Mientras está pendiente se puede corregir (el cliente negocia) y conserva su número.
 */
import 'server-only';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '@/db';
import { armarLineas, documentoSchema } from './documentos';
import { tomarNumero } from './consecutivos';
import { hoyISO, sumarDias } from './formato';
import { ErrorNegocio, puedeVerAlmacen, type UsuarioActual } from './usuario';

const { cotizaciones, cotizacionItems, almacenes } = schema;

export const cotizacionSchema = documentoSchema.extend({
  almacenId: z.coerce.number().int().positive().optional(),
  diasValidez: z.coerce.number().int().min(1).max(365).optional(),
});

export type EstadoVisible = 'PENDIENTE' | 'VENCIDA' | 'FACTURADA' | 'ANULADA';

export function estadoVisible(c: { estado: 'PENDIENTE' | 'FACTURADA' | 'ANULADA'; validaHasta: string }): EstadoVisible {
  if (c.estado === 'PENDIENTE' && c.validaHasta < hoyISO()) return 'VENCIDA';
  return c.estado;
}

async function almacenDeCotizacion(u: UsuarioActual, almacenId?: number) {
  const id = u.rol === 'CAJERO' ? u.almacenId : almacenId;
  if (!id) throw new ErrorNegocio('Escoge el almacén de la cotización.');
  if (!(await puedeVerAlmacen(u, id))) throw new ErrorNegocio('No puedes cotizar en ese almacén.');
  const [a] = await db.select().from(almacenes).where(eq(almacenes.id, id));
  if (!a || !a.activo) throw new ErrorNegocio('El almacén no existe o está inactivo.');
  return a;
}

export async function crearCotizacion(u: UsuarioActual, datos: unknown) {
  const entrada = cotizacionSchema.parse(datos);
  const almacen = await almacenDeCotizacion(u, entrada.almacenId);
  const dias = entrada.diasValidez ?? almacen.diasValidezCotizacion;

  return db.transaction(async (tx) => {
    const { lineas, totales } = await armarLineas(tx, entrada);
    const numero = await tomarNumero(tx, almacen.id, 'COTIZACION');
    const [c] = await tx
      .insert(cotizaciones)
      .values({
        almacenId: almacen.id,
        numero,
        clienteId: entrada.clienteId,
        usuarioId: u.id,
        validaHasta: sumarDias(hoyISO(), dias),
        notas: entrada.notas,
        ...totales,
      })
      .returning({ id: cotizaciones.id });
    await tx.insert(cotizacionItems).values(lineas.map((l) => itemDe(c.id, l)));
    return { id: c.id, numero };
  });
}

/** Corrige una cotización pendiente (o vencida): reemplaza sus líneas y renueva la validez. */
export async function actualizarCotizacion(u: UsuarioActual, cotizacionId: number, datos: unknown) {
  const entrada = cotizacionSchema.parse(datos);
  return db.transaction(async (tx) => {
    const [c] = await tx.select().from(cotizaciones).where(eq(cotizaciones.id, cotizacionId)).for('update');
    if (!c || !(await puedeVerAlmacen(u, c.almacenId))) throw new ErrorNegocio('La cotización no existe.');
    if (c.estado !== 'PENDIENTE') throw new ErrorNegocio('Solo se pueden corregir cotizaciones pendientes.');
    const [almacen] = await tx.select().from(almacenes).where(eq(almacenes.id, c.almacenId));
    const dias = entrada.diasValidez ?? almacen.diasValidezCotizacion;

    const { lineas, totales } = await armarLineas(tx, entrada);
    await tx.delete(cotizacionItems).where(eq(cotizacionItems.cotizacionId, c.id));
    await tx.insert(cotizacionItems).values(lineas.map((l) => itemDe(c.id, l)));
    await tx
      .update(cotizaciones)
      .set({ clienteId: entrada.clienteId, notas: entrada.notas, validaHasta: sumarDias(hoyISO(), dias), ...totales })
      .where(eq(cotizaciones.id, c.id));
    return { id: c.id, numero: c.numero };
  });
}

export async function anularCotizacion(u: UsuarioActual, cotizacionId: number, motivo: string) {
  motivo = motivo.trim();
  if (motivo.length < 3) throw new ErrorNegocio('Escribe por qué se anula.');
  const [c] = await db.select().from(cotizaciones).where(eq(cotizaciones.id, cotizacionId));
  if (!c || !(await puedeVerAlmacen(u, c.almacenId))) throw new ErrorNegocio('La cotización no existe.');
  if (c.estado !== 'PENDIENTE') throw new ErrorNegocio('Solo se anulan cotizaciones pendientes.');
  await db
    .update(cotizaciones)
    .set({ estado: 'ANULADA', anuladaEn: new Date(), motivoAnulacion: motivo })
    .where(and(eq(cotizaciones.id, c.id), eq(cotizaciones.estado, 'PENDIENTE')));
}

function itemDe(cotizacionId: number, l: Awaited<ReturnType<typeof armarLineas>>['lineas'][number]) {
  return {
    cotizacionId,
    productoId: l.productoId,
    descripcion: l.descripcion,
    cantidad: l.cantidad,
    precioUnit: l.precioUnit,
    descuentoPct: l.descuentoPct,
    ivaPct: l.ivaPct,
    subtotal: l.subtotal,
    descuento: l.descuento,
    iva: l.iva,
    total: l.total,
  };
}
