/** Entradas de mercancía (compras) y ajustes por conteo físico. */
import 'server-only';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '@/db';
import { tomarNumero } from './consecutivos';
import { moverInventario } from './inventario';
import { ErrorNegocio, puedeVerAlmacen, type UsuarioActual } from './usuario';

const { entradas, entradaItems, existencias, productos } = schema;

export const entradaSchema = z.object({
  almacenId: z.coerce.number().int().positive('Escoge el almacén'),
  proveedor: z.string().max(200).default(''),
  documentoProveedor: z.string().max(100).default(''),
  nota: z.string().max(500).default(''),
  lineas: z
    .array(
      z.object({
        productoId: z.coerce.number().int().positive(),
        cantidad: z.coerce.number().positive('La cantidad debe ser mayor que cero'),
        costoUnit: z.coerce.number().min(0, 'El costo no puede ser negativo'),
      }),
    )
    .min(1, 'Agrega al menos un producto'),
});

export async function registrarEntrada(u: UsuarioActual, datos: unknown) {
  const e = entradaSchema.parse(datos);
  if (!(await puedeVerAlmacen(u, e.almacenId))) throw new ErrorNegocio('No puedes registrar entradas en ese almacén.');

  return db.transaction(async (tx) => {
    const numero = await tomarNumero(tx, e.almacenId, 'ENTRADA');
    const total = e.lineas.reduce((s, l) => s + Math.round(l.cantidad * l.costoUnit), 0);
    const [ent] = await tx
      .insert(entradas)
      .values({
        almacenId: e.almacenId,
        numero,
        proveedor: e.proveedor,
        documentoProveedor: e.documentoProveedor,
        nota: e.nota,
        total,
        usuarioId: u.id,
      })
      .returning({ id: entradas.id });
    for (const l of e.lineas) {
      await moverInventario(tx, {
        almacenId: e.almacenId,
        productoId: l.productoId,
        delta: l.cantidad,
        tipo: 'ENTRADA',
        costoUnit: l.costoUnit,
        entradaId: ent.id,
        usuarioId: u.id,
        nota: `Entrada ${numero}${e.proveedor ? ' · ' + e.proveedor : ''}`,
      });
      await tx.insert(entradaItems).values({
        entradaId: ent.id,
        productoId: l.productoId,
        cantidad: l.cantidad,
        costoUnit: l.costoUnit,
        total: Math.round(l.cantidad * l.costoUnit),
      });
    }
    return { id: ent.id, numero };
  });
}

/** Deja la existencia igual a lo contado; la diferencia queda en el kardex como AJUSTE. */
export async function ajustarExistencia(u: UsuarioActual, almacenId: number, productoId: number, contado: number, nota: string) {
  if (!(await puedeVerAlmacen(u, almacenId))) throw new ErrorNegocio('No puedes ajustar ese almacén.');
  if (!(contado >= 0)) throw new ErrorNegocio('La cantidad contada no puede ser negativa.');
  if (nota.trim().length < 3) throw new ErrorNegocio('Escribe el motivo del ajuste.');
  return db.transaction(async (tx) => {
    const [p] = await tx.select({ nombre: productos.nombre }).from(productos).where(eq(productos.id, productoId));
    if (!p) throw new ErrorNegocio('El producto no existe.');
    const [ex] = await tx
      .select({ cantidad: existencias.cantidad })
      .from(existencias)
      .where(and(eq(existencias.almacenId, almacenId), eq(existencias.productoId, productoId)));
    const delta = Math.round((contado - (ex?.cantidad ?? 0)) * 1000) / 1000;
    if (delta === 0) return { delta };
    await moverInventario(tx, {
      almacenId,
      productoId,
      delta,
      tipo: 'AJUSTE',
      usuarioId: u.id,
      permitirNegativo: true,
      nota: nota.trim(),
    });
    return { delta };
  });
}

export type FilaInventario = {
  almacenId: number;
  cantidad: number;
  costo: number;
  /** Precio especial de ese almacén; null = usa el precio general del catálogo. */
  precioVenta: number | null;
  stockMinimo: number;
};

/**
 * Inventario unificado: el administrador fija, para un producto, la cantidad, el costo unitario,
 * el precio especial y el mínimo de cada almacén. Lo que cambie de cantidad o costo queda en el
 * kardex como AJUSTE (con su nota), así se sabe quién cargó qué y cuándo.
 */
export async function fijarInventario(u: UsuarioActual, productoId: number, filas: FilaInventario[], nota: string) {
  for (const f of filas) {
    if (!(f.cantidad >= 0)) throw new ErrorNegocio('Las cantidades no pueden ser negativas.');
    if (!(f.costo >= 0)) throw new ErrorNegocio('El costo no puede ser negativo.');
    if (f.precioVenta !== null && !(f.precioVenta >= 0)) throw new ErrorNegocio('El precio no puede ser negativo.');
    if (!(f.stockMinimo >= 0)) throw new ErrorNegocio('El mínimo no puede ser negativo.');
  }
  const motivo = nota.trim() || 'Carga de inventario';
  return db.transaction(async (tx) => {
    const [p] = await tx.select({ nombre: productos.nombre, controlaStock: productos.controlaStock }).from(productos).where(eq(productos.id, productoId));
    if (!p) throw new ErrorNegocio('El producto no existe.');
    let cambios = 0;
    for (const f of filas) {
      if (!(await puedeVerAlmacen(u, f.almacenId))) throw new ErrorNegocio('No puedes cambiar ese almacén.');
      await tx
        .insert(existencias)
        .values({ almacenId: f.almacenId, productoId })
        .onConflictDoNothing({ target: [existencias.almacenId, existencias.productoId] });
      const [ex] = await tx
        .select({ cantidad: existencias.cantidad, costo: existencias.costoPromedio, precio: existencias.precioVenta, minimo: existencias.stockMinimo })
        .from(existencias)
        .where(and(eq(existencias.almacenId, f.almacenId), eq(existencias.productoId, productoId)))
        .for('update');
      const costo = Math.round(f.costo * 100) / 100;
      const delta = Math.round((f.cantidad - ex.cantidad) * 1000) / 1000;
      const cambiaCosto = Math.abs(costo - ex.costo) >= 0.01;
      const cambiaConfig = (f.precioVenta ?? null) !== (ex.precio ?? null) || f.stockMinimo !== ex.minimo;
      if (!delta && !cambiaCosto && !cambiaConfig) continue;
      cambios++;

      if (delta) {
        await moverInventario(tx, {
          almacenId: f.almacenId,
          productoId,
          delta,
          tipo: 'AJUSTE',
          costoUnit: delta > 0 ? costo : undefined,
          usuarioId: u.id,
          permitirNegativo: true,
          nota: motivo,
        });
      } else if (cambiaCosto) {
        // Solo cambió el costo: renglón informativo en el kardex (cantidad 0).
        await tx.insert(schema.movimientos).values({
          almacenId: f.almacenId,
          productoId,
          tipo: 'AJUSTE',
          cantidad: 0,
          costoUnit: costo,
          saldo: ex.cantidad,
          nota: `${motivo} · costo ${ex.costo} → ${costo}`,
          usuarioId: u.id,
        });
      }
      // El costo que escribió el administrador es el que queda.
      await tx
        .update(existencias)
        .set({ costoPromedio: costo, precioVenta: f.precioVenta, stockMinimo: f.stockMinimo })
        .where(and(eq(existencias.almacenId, f.almacenId), eq(existencias.productoId, productoId)));
    }
    return { cambios };
  });
}
