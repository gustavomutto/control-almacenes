'use server';

/** Acciones del servidor que usan las pantallas de Facturar, Cotizar y Clientes. */
import { ilike, or, sql } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { db, schema } from '@/db';
import { mensajeError } from '@/lib/documentos';
import { emitirFactura } from '@/lib/facturas';
import { actualizarCotizacion, crearCotizacion } from '@/lib/cotizaciones';
import { exigirPermiso, usuarioActual, ErrorNegocio } from '@/lib/usuario';

export type Resultado<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export async function guardarFactura(datos: unknown): Promise<Resultado<{ id: number; numero: string; cambio: number }>> {
  try {
    const u = await exigirPermiso('facturar');
    const r = await emitirFactura(u, datos);
    // Sin revalidatePath: refrescaría esta misma pantalla y taparía el aviso de «factura emitida».
    // Las demás páginas son dinámicas y se leen frescas al entrar.
    return { ok: true, ...r };
  } catch (err) {
    return { ok: false, error: mensajeError(err) };
  }
}

export async function guardarCotizacion(datos: unknown, cotizacionId?: number): Promise<Resultado<{ id: number; numero: number }>> {
  try {
    const u = await exigirPermiso('cotizar');
    const r = cotizacionId ? await actualizarCotizacion(u, cotizacionId, datos) : await crearCotizacion(u, datos);
    revalidatePath('/cotizaciones');
    return { ok: true, ...r };
  } catch (err) {
    return { ok: false, error: mensajeError(err) };
  }
}

export type ClienteBusqueda = { id: number; nombre: string; documento: string; tipoDocumento: string; telefono: string };

export async function buscarClientes(texto: string): Promise<ClienteBusqueda[]> {
  if (!(await usuarioActual())) return [];
  const t = texto.trim();
  const { clientes } = schema;
  const q = db
    .select({ id: clientes.id, nombre: clientes.nombre, documento: clientes.documento, tipoDocumento: clientes.tipoDocumento, telefono: clientes.telefono })
    .from(clientes);
  if (!t) return q.orderBy(clientes.id).limit(8);
  return q
    .where(or(ilike(clientes.nombre, `%${t}%`), ilike(clientes.documento, `${t}%`)))
    .orderBy(sql`${clientes.nombre}`)
    .limit(10);
}

const clienteSchema = z.object({
  tipoDocumento: z.enum(['CC', 'NIT', 'CE', 'PAS', 'TI']),
  documento: z.string().trim().min(3, 'Escribe el número de documento').max(30),
  nombre: z.string().trim().min(2, 'Escribe el nombre').max(200),
  telefono: z.string().trim().max(50).default(''),
  email: z.union([z.literal(''), z.email('Correo no válido')]).default(''),
  direccion: z.string().trim().max(200).default(''),
});

export async function crearCliente(datos: unknown): Promise<Resultado<{ cliente: ClienteBusqueda }>> {
  try {
    if (!(await usuarioActual())) throw new ErrorNegocio('Tu sesión terminó.');
    const c = clienteSchema.parse(datos);
    const ya = await db.query.clientes.findFirst({ where: (cl, { eq }) => eq(cl.documento, c.documento) });
    if (ya) throw new ErrorNegocio(`Ya existe un cliente con ese documento: ${ya.nombre}.`);
    const [nuevo] = await db.insert(schema.clientes).values(c).returning();
    return {
      ok: true,
      cliente: { id: nuevo.id, nombre: nuevo.nombre, documento: nuevo.documento, tipoDocumento: nuevo.tipoDocumento, telefono: nuevo.telefono },
    };
  } catch (err) {
    return { ok: false, error: mensajeError(err) };
  }
}
