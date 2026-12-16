/** Validación de lo que llega del navegador y armado de líneas con datos del catálogo. */
import 'server-only';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { schema, type Tx } from '@/db';
import { calcularLinea, sumarTotales, type LineaCalculada } from './calculos';
import { ErrorNegocio } from './usuario';

const { productos, existencias, clientes } = schema;

export const lineaSchema = z.object({
  productoId: z.coerce.number().int().positive(),
  cantidad: z.coerce.number().positive('La cantidad debe ser mayor que cero').max(1_000_000),
  precioUnit: z.coerce.number().min(0).max(10_000_000_000),
  descuentoPct: z.coerce.number().min(0).max(100).default(0),
});

export const documentoSchema = z.object({
  clienteId: z.coerce.number().int().positive('Escoge el cliente'),
  notas: z.string().max(1000).default(''),
  lineas: z.array(lineaSchema).min(1, 'Agrega al menos un producto').max(300),
});

export type DocumentoEntrada = z.infer<typeof documentoSchema>;

export type LineaArmada = LineaCalculada & {
  productoId: number;
  descripcion: string;
  controlaStock: boolean;
};

/**
 * Busca cada producto en el catálogo (debe estar activo), toma el nombre y el IVA del
 * catálogo —no del navegador— y recalcula cada línea.
 */
export async function armarLineas(tx: Tx, entrada: DocumentoEntrada) {
  const ids = [...new Set(entrada.lineas.map((l) => l.productoId))];
  const prods = await tx
    .select({
      id: productos.id,
      nombre: productos.nombre,
      ivaPct: productos.ivaPct,
      controlaStock: productos.controlaStock,
      activo: productos.activo,
    })
    .from(productos)
    .where(inArray(productos.id, ids));
  const porId = new Map(prods.map((p) => [p.id, p]));

  const lineas: LineaArmada[] = entrada.lineas.map((l) => {
    const p = porId.get(l.productoId);
    if (!p || !p.activo) throw new ErrorNegocio('Uno de los productos ya no está disponible en el catálogo.');
    return {
      ...calcularLinea({ cantidad: l.cantidad, precioUnit: l.precioUnit, descuentoPct: l.descuentoPct, ivaPct: p.ivaPct }),
      productoId: p.id,
      descripcion: p.nombre,
      controlaStock: p.controlaStock,
    };
  });

  const [cliente] = await tx.select({ id: clientes.id }).from(clientes).where(eq(clientes.id, entrada.clienteId));
  if (!cliente) throw new ErrorNegocio('El cliente no existe.');

  return { lineas, totales: sumarTotales(lineas) };
}

/** Productos activos con precio y existencias de un almacén (para buscar en Facturar/Cotizar). */
export async function catalogoAlmacen(tx: Tx, almacenId: number) {
  const filas = await tx
    .select({
      id: productos.id,
      codigo: productos.codigo,
      nombre: productos.nombre,
      unidad: productos.unidad,
      ivaPct: productos.ivaPct,
      controlaStock: productos.controlaStock,
      precioCatalogo: productos.precioVenta,
      precioAlmacen: existencias.precioVenta,
      existencias: existencias.cantidad,
    })
    .from(productos)
    .leftJoin(existencias, and(eq(existencias.productoId, productos.id), eq(existencias.almacenId, almacenId)))
    .where(eq(productos.activo, true))
    .orderBy(productos.nombre);
  return filas.map((f) => ({
    id: f.id,
    codigo: f.codigo,
    nombre: f.nombre,
    unidad: f.unidad,
    ivaPct: f.ivaPct,
    controlaStock: f.controlaStock,
    precio: f.precioAlmacen ?? f.precioCatalogo,
    existencias: f.existencias ?? 0,
  }));
}

export type ProductoVenta = Awaited<ReturnType<typeof catalogoAlmacen>>[number];

export function mensajeError(err: unknown): string {
  if (err instanceof ErrorNegocio) return err.message;
  if (err instanceof z.ZodError) return err.issues[0]?.message ?? 'Datos inválidos';
  console.error(err);
  return 'Ocurrió un error inesperado. Intenta de nuevo.';
}
