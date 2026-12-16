'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { and, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '@/db';
import { mensajeError } from '@/lib/documentos';
import { fijarInventario, type FilaInventario } from '@/lib/entradas';
import { exigirPermiso, ErrorNegocio } from '@/lib/usuario';

const productoSchema = z.object({
  codigo: z.string().trim().min(1, 'Escribe el código').max(50).transform((s) => s.toUpperCase()),
  nombre: z.string().trim().min(2, 'Escribe el nombre').max(200),
  unidad: z.string().trim().min(1).max(20).default('UND'),
  categoria: z.string().trim().max(100).default(''),
  precioVenta: z.coerce.number().min(0, 'El precio no puede ser negativo'),
  ivaPct: z.coerce.number().refine((v) => [0, 5, 19].includes(v), 'IVA debe ser 0, 5 o 19'),
  controlaStock: z.preprocess((v) => v === 'on' || v === true, z.boolean()),
  activo: z.preprocess((v) => v === 'on' || v === true, z.boolean()),
});

type Estado = { error?: string; ok?: string } | undefined;

export async function accionGuardarProducto(_: Estado, form: FormData): Promise<Estado> {
  let nuevoId: number | null = null;
  try {
    await exigirPermiso('catalogo');
    const id = Number(form.get('id')) || null;
    const datos = productoSchema.parse(Object.fromEntries(form));
    const repetido = await db.query.productos.findFirst({
      where: id ? and(eq(schema.productos.codigo, datos.codigo), ne(schema.productos.id, id)) : eq(schema.productos.codigo, datos.codigo),
    });
    if (repetido) throw new ErrorNegocio(`El código ${datos.codigo} ya lo tiene «${repetido.nombre}».`);
    if (id) {
      await db.update(schema.productos).set(datos).where(eq(schema.productos.id, id));
    } else {
      const [p] = await db.insert(schema.productos).values(datos).returning({ id: schema.productos.id });
      nuevoId = p.id;
    }
    revalidatePath('/productos');
  } catch (err) {
    return { error: mensajeError(err) };
  }
  if (nuevoId) redirect(`/productos/${nuevoId}?nuevo=1`);
  return { ok: 'Cambios guardados.' };
}

/** Guarda la grilla de inventario por almacén de un producto (campos `cantidad_<almacenId>`, etc.). */
export async function accionFijarInventario(_: Estado, form: FormData): Promise<Estado> {
  try {
    const u = await exigirPermiso('entradas');
    const productoId = Number(form.get('productoId'));
    const ids = form.getAll('almacenId').map(Number).filter(Boolean);
    const num = (k: string) => {
      const t = String(form.get(k) ?? '').trim();
      return t === '' ? null : Number(t);
    };
    const filas: FilaInventario[] = ids.map((id) => ({
      almacenId: id,
      cantidad: num(`cantidad_${id}`) ?? 0,
      costo: num(`costo_${id}`) ?? 0,
      precioVenta: num(`precio_${id}`),
      stockMinimo: num(`minimo_${id}`) ?? 0,
    }));
    if (filas.some((f) => [f.cantidad, f.costo, f.stockMinimo, f.precioVenta ?? 0].some((v) => Number.isNaN(v)))) {
      throw new ErrorNegocio('Revisa los números: hay un valor que no se entiende.');
    }
    const r = await fijarInventario(u, productoId, filas, String(form.get('nota') ?? ''));
    revalidatePath(`/productos/${productoId}`);
    return { ok: r.cambios ? `Inventario guardado en ${r.cambios} almacén${r.cambios === 1 ? '' : 'es'}.` : 'No había cambios.' };
  } catch (err) {
    return { error: mensajeError(err) };
  }
}
