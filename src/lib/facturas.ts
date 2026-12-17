/** Emitir y anular facturas. Todo dentro de una transacción: o queda completo, o no queda nada. */
import 'server-only';
import { and, eq, inArray, isNull, ne } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '@/db';
import { armarLineas, documentoSchema } from './documentos';
import { tomarNumero } from './consecutivos';
import { moverInventario } from './inventario';
import { cerrarCajasVencidas } from './caja';
import { motivoFueraDeHorario } from './horario';
import { ErrorNegocio, puedeVerAlmacen, type UsuarioActual } from './usuario';

const { facturas, facturaItems, facturaPagos, turnosCaja, cajas, almacenes, cotizaciones } = schema;

export const facturaSchema = documentoSchema.extend({
  cotizacionId: z.coerce.number().int().positive().optional(),
  pagos: z
    .array(
      z.object({
        metodo: z.enum(['EFECTIVO', 'TARJETA', 'TRANSFERENCIA']),
        valor: z.coerce.number().min(0),
        referencia: z.string().max(100).default(''),
      }),
    )
    .min(1, 'Indica cómo paga el cliente'),
});

export type FacturaEntrada = z.infer<typeof facturaSchema>;

/** Turno de caja abierto del usuario, con su caja y almacén. */
export async function turnoAbierto(usuarioId: number) {
  await cerrarCajasVencidas();
  const [t] = await db
    .select({
      id: turnosCaja.id,
      cajaId: cajas.id,
      cajaNombre: cajas.nombre,
      almacenId: almacenes.id,
      almacenNombre: almacenes.nombre,
      baseInicial: turnosCaja.baseInicial,
      abiertoEn: turnosCaja.abiertoEn,
    })
    .from(turnosCaja)
    .innerJoin(cajas, eq(cajas.id, turnosCaja.cajaId))
    .innerJoin(almacenes, eq(almacenes.id, cajas.almacenId))
    .where(and(eq(turnosCaja.usuarioId, usuarioId), isNull(turnosCaja.cerradoEn)));
  return t ?? null;
}

export async function emitirFactura(u: UsuarioActual, datos: unknown) {
  const entrada = facturaSchema.parse(datos);
  const fuera = motivoFueraDeHorario();
  if (fuera) throw new ErrorNegocio(fuera);
  const turno = await turnoAbierto(u.id);
  if (!turno) throw new ErrorNegocio('Primero abre tu caja para poder facturar.');

  return db.transaction(async (tx) => {
    const [almacen] = await tx.select().from(almacenes).where(eq(almacenes.id, turno.almacenId));
    const { lineas, totales } = await armarLineas(tx, entrada);
    if (totales.total <= 0) throw new ErrorNegocio('La factura no puede quedar en cero.');

    // ── De cotización a factura: debe ser de este almacén y estar pendiente.
    if (entrada.cotizacionId) {
      const [cot] = await tx
        .select({ id: cotizaciones.id, almacenId: cotizaciones.almacenId, estado: cotizaciones.estado })
        .from(cotizaciones)
        .where(eq(cotizaciones.id, entrada.cotizacionId))
        .for('update');
      if (!cot || cot.almacenId !== turno.almacenId)
        throw new ErrorNegocio('Esa cotización no pertenece a este almacén.');
      if (cot.estado === 'FACTURADA') throw new ErrorNegocio('Esa cotización ya fue facturada.');
      if (cot.estado === 'ANULADA') throw new ErrorNegocio('Esa cotización está anulada.');
    }

    // ── Pagos: lo que paga el cliente debe cubrir el total; el cambio solo sale del efectivo.
    const pagado = entrada.pagos.reduce((s, p) => s + Math.round(p.valor), 0);
    const efectivo = entrada.pagos.filter((p) => p.metodo === 'EFECTIVO').reduce((s, p) => s + Math.round(p.valor), 0);
    if (pagado < totales.total) throw new ErrorNegocio('El pago no alcanza para cubrir el total.');
    const cambio = pagado - totales.total;
    if (cambio > efectivo) throw new ErrorNegocio('Solo se puede dar cambio de lo que se paga en efectivo.');

    const numero = await tomarNumero(tx, turno.almacenId, 'FACTURA');
    const [factura] = await tx
      .insert(facturas)
      .values({
        almacenId: turno.almacenId,
        cajaId: turno.cajaId,
        turnoId: turno.id,
        prefijo: almacen.prefijoFactura,
        numero,
        clienteId: entrada.clienteId,
        usuarioId: u.id,
        cotizacionId: entrada.cotizacionId ?? null,
        ...totales,
        recibido: pagado,
        cambio,
        notas: entrada.notas,
      })
      .returning({ id: facturas.id });

    // ── Cada línea descuenta inventario y guarda el costo del momento.
    let costoTotal = 0;
    for (const l of lineas) {
      let costoUnit = 0;
      if (l.controlaStock) {
        const r = await moverInventario(tx, {
          almacenId: turno.almacenId,
          productoId: l.productoId,
          delta: -l.cantidad,
          tipo: 'VENTA',
          facturaId: factura.id,
          usuarioId: u.id,
          permitirNegativo: almacen.permiteNegativos,
          nombreProducto: l.descripcion,
          nota: `${almacen.prefijoFactura}-${numero}`,
        });
        costoUnit = r.costoUnit;
      }
      costoTotal += Math.round(costoUnit * l.cantidad);
      await tx.insert(facturaItems).values({
        facturaId: factura.id,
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
        costoUnit,
      });
    }
    await tx.update(facturas).set({ costoTotal }).where(eq(facturas.id, factura.id));

    // El efectivo se guarda por lo que realmente queda en caja (lo recibido menos el cambio).
    let porDevolver = cambio;
    for (const p of entrada.pagos) {
      let valor = Math.round(p.valor);
      if (p.metodo === 'EFECTIVO' && porDevolver > 0) {
        const quita = Math.min(valor, porDevolver);
        valor -= quita;
        porDevolver -= quita;
      }
      if (valor > 0) {
        await tx.insert(facturaPagos).values({ facturaId: factura.id, metodo: p.metodo, valor, referencia: p.referencia });
      }
    }

    if (entrada.cotizacionId) {
      await tx.update(cotizaciones).set({ estado: 'FACTURADA' }).where(eq(cotizaciones.id, entrada.cotizacionId));
    }

    return { id: factura.id, numero: `${almacen.prefijoFactura}-${numero}`, cambio };
  });
}

/** Anular devuelve la mercancía al inventario al mismo costo con que salió. */
export async function anularFactura(u: UsuarioActual, facturaId: number, motivo: string) {
  motivo = motivo.trim();
  if (motivo.length < 5) throw new ErrorNegocio('Escribe el motivo de la anulación (mínimo 5 letras).');

  return db.transaction(async (tx) => {
    const [f] = await tx.select().from(facturas).where(eq(facturas.id, facturaId)).for('update');
    if (!f || !(await puedeVerAlmacen(u, f.almacenId))) throw new ErrorNegocio('La factura no existe.');
    if (f.estado === 'ANULADA') throw new ErrorNegocio('La factura ya estaba anulada.');

    const items = await tx.select().from(facturaItems).where(eq(facturaItems.facturaId, f.id));
    const prods = items.length
      ? await tx
          .select({ id: schema.productos.id, controlaStock: schema.productos.controlaStock })
          .from(schema.productos)
          .where(inArray(schema.productos.id, items.map((i) => i.productoId)))
      : [];
    const controla = new Map(prods.map((p) => [p.id, p.controlaStock]));
    for (const it of items) {
      if (!controla.get(it.productoId)) continue;
      await moverInventario(tx, {
        almacenId: f.almacenId,
        productoId: it.productoId,
        delta: it.cantidad,
        tipo: 'ANULACION_VENTA',
        costoUnit: it.costoUnit,
        facturaId: f.id,
        usuarioId: u.id,
        nota: `Anulación ${f.prefijo}-${f.numero}`,
      });
    }

    await tx
      .update(facturas)
      .set({ estado: 'ANULADA', anuladaPor: u.id, anuladaEn: new Date(), motivoAnulacion: motivo })
      .where(eq(facturas.id, f.id));

    // Si venía de una cotización y no hay otra factura viva de ella, la cotización vuelve a quedar pendiente.
    if (f.cotizacionId) {
      const otras = await tx
        .select({ id: facturas.id })
        .from(facturas)
        .where(and(eq(facturas.cotizacionId, f.cotizacionId), eq(facturas.estado, 'EMITIDA'), ne(facturas.id, f.id)));
      if (otras.length === 0) {
        await tx.update(cotizaciones).set({ estado: 'PENDIENTE' }).where(eq(cotizaciones.id, f.cotizacionId));
      }
    }
  });
}
