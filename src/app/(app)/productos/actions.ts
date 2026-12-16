'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { and, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '@/db';
import { mensajeError } from '@/lib/documentos';
import { fijarInventario, type FilaInventario } from '@/lib/entradas';
import { exigirPermiso, ErrorNegocio } from '@/lib/usuario';

const productoSchema = z.object({
  codigo: z.string().trim().min(1, 'Escribe el código').max(50).transform((s) => s.toUpperCase()),
  nombre: z.string().trim().min(2, 'Escribe el nombre').max(200),
  unidad: z.string().trim().min(1).max(20).default('UND'),
  categoriaId: z.string().default(''),
  categoriaNueva: z.string().trim().max(60).default(''),
  precioVenta: z.coerce.number().min(0, 'El precio no puede ser negativo'),
  ivaPct: z.coerce.number().refine((v) => [0, 5, 19].includes(v), 'IVA debe ser 0, 5 o 19'),
  controlaStock: z.preprocess((v) => v === 'on' || v === true, z.boolean()),
  activo: z.preprocess((v) => v === 'on' || v === true, z.boolean()),
});

type Estado = { error?: string; ok?: string } | undefined;

/** La categoría escogida en la lista, o la nueva que escribieron (si ya existe con ese nombre, se usa esa). */
async function resolverCategoria(id: string, nueva: string): Promise<number> {
  if (id === 'nueva') {
    if (nueva.length < 2) throw new ErrorNegocio('Escribe el nombre de la categoría nueva.');
    return crearOBuscarCategoria(nueva);
  }
  const n = Number(id);
  if (!n) throw new ErrorNegocio('Escoge la categoría del producto.');
  const c = await db.query.categorias.findFirst({ where: eq(schema.categorias.id, n) });
  if (!c) throw new ErrorNegocio('Esa categoría no existe.');
  return c.id;
}

const normalizar = (s: string) => s.trim().replace(/\s+/g, ' ');

async function crearOBuscarCategoria(nombre: string) {
  const limpio = normalizar(nombre);
  const [ya] = await db.select().from(schema.categorias).where(sql`lower(${schema.categorias.nombre}) = lower(${limpio})`);
  if (ya) {
    if (!ya.activo) await db.update(schema.categorias).set({ activo: true }).where(eq(schema.categorias.id, ya.id));
    return ya.id;
  }
  const [c] = await db.insert(schema.categorias).values({ nombre: limpio }).returning({ id: schema.categorias.id });
  return c.id;
}

export async function accionGuardarCategoria(_: Estado, form: FormData): Promise<Estado> {
  try {
    await exigirPermiso('catalogo');
    const id = Number(form.get('id')) || null;
    const nombre = normalizar(String(form.get('nombre') ?? ''));
    if (nombre.length < 2) throw new ErrorNegocio('Escribe el nombre de la categoría.');
    if (nombre.length > 60) throw new ErrorNegocio('El nombre es muy largo.');
    const [repetida] = await db.select().from(schema.categorias).where(sql`lower(${schema.categorias.nombre}) = lower(${nombre})`);
    if (repetida && repetida.id !== id) throw new ErrorNegocio(`Ya existe la categoría «${repetida.nombre}».`);
    if (id) {
      await db.update(schema.categorias).set({ nombre, activo: form.get('activo') === 'on' }).where(eq(schema.categorias.id, id));
    } else {
      await db.insert(schema.categorias).values({ nombre });
    }
    revalidatePath('/productos/categorias');
    return { ok: id ? 'Guardada.' : `Categoría «${nombre}» creada.` };
  } catch (err) {
    return { error: mensajeError(err) };
  }
}

export async function accionGuardarProducto(_: Estado, form: FormData): Promise<Estado> {
  let nuevoId: number | null = null;
  try {
    await exigirPermiso('catalogo');
    const id = Number(form.get('id')) || null;
    const { categoriaId: catTxt, categoriaNueva, ...resto } = productoSchema.parse(Object.fromEntries(form));
    const datos = { ...resto, categoriaId: await resolverCategoria(catTxt, categoriaNueva) };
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
