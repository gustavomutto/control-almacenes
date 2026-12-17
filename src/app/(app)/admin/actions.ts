'use server';

import bcrypt from 'bcryptjs';
import { revalidatePath } from 'next/cache';
import { and, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import { db, schema } from '@/db';
import { mensajeError } from '@/lib/documentos';
import { exigirPermiso, ErrorNegocio } from '@/lib/usuario';
import type { EstadoAccion } from '@/components/form-accion';

const si = (v: FormDataEntryValue | null) => v === 'on';
const texto = (max = 200) => z.string().trim().max(max).default('');

async function ejecutar(fn: () => Promise<string | void>, rutas: string[]): Promise<EstadoAccion> {
  try {
    await exigirPermiso('administrar');
    const ok = (await fn()) || 'Guardado.';
    rutas.forEach((r) => revalidatePath(r));
    return { ok };
  } catch (err) {
    const m = mensajeError(err);
    if (/unique|duplicate/i.test(String((err as Error)?.message))) return { error: 'Ya existe uno con ese nombre.' };
    return { error: m };
  }
}

// ── Regiones ──
export async function guardarRegion(_: EstadoAccion, f: FormData) {
  return ejecutar(async () => {
    const nombre = z.string().trim().min(2, 'Escribe el nombre de la región').parse(f.get('nombre'));
    const id = Number(f.get('id')) || null;
    if (id) await db.update(schema.regiones).set({ nombre, activo: si(f.get('activo')) }).where(eq(schema.regiones.id, id));
    else await db.insert(schema.regiones).values({ nombre });
    return id ? 'Región actualizada.' : 'Región creada.';
  }, ['/admin/almacenes']);
}

// ── Almacenes ──
const almacenSchema = z.object({
  nombre: z.string().trim().min(2, 'Escribe el nombre del almacén').max(100),
  regionId: z.coerce.number().int().positive('Escoge la región'),
  nit: texto(50),
  direccion: texto(),
  telefono: texto(50),
  prefijoFactura: z.string().trim().min(1).max(10).regex(/^[A-Za-z0-9]+$/, 'El prefijo solo lleva letras y números').transform((s) => s.toUpperCase()),
  piePagina: texto(500),
  diasValidezCotizacion: z.coerce.number().int().min(1).max(365),
});

export async function guardarAlmacen(_: EstadoAccion, f: FormData) {
  return ejecutar(async () => {
    const d = almacenSchema.parse(Object.fromEntries(f));
    const id = Number(f.get('id')) || null;
    const extra = { permiteNegativos: si(f.get('permiteNegativos')), activo: id ? si(f.get('activo')) : true };
    if (id) {
      await db.update(schema.almacenes).set({ ...d, ...extra }).where(eq(schema.almacenes.id, id));
      return 'Almacén actualizado.';
    }
    const [a] = await db.insert(schema.almacenes).values({ ...d, ...extra }).returning();
    await db.insert(schema.cajas).values({ almacenId: a.id, nombre: 'Caja 1' });
    return 'Almacén creado con su Caja 1.';
  }, ['/admin/almacenes']);
}

// ── Cajas ──
export async function crearCaja(_: EstadoAccion, f: FormData) {
  return ejecutar(async () => {
    const almacenId = Number(f.get('almacenId'));
    const nombre = z.string().trim().min(1, 'Escribe el nombre de la caja').max(50).parse(f.get('nombre'));
    await db.insert(schema.cajas).values({ almacenId, nombre });
    return 'Caja creada.';
  }, ['/admin/almacenes']);
}

export async function cambiarCaja(_: EstadoAccion, f: FormData) {
  return ejecutar(async () => {
    const id = Number(f.get('id'));
    const nombre = z.string().trim().min(1).max(50).parse(f.get('nombre'));
    await db.update(schema.cajas).set({ nombre, activo: si(f.get('activo')) }).where(eq(schema.cajas.id, id));
  }, ['/admin/almacenes']);
}

// ── Usuarios ──
const usuarioSchema = z
  .object({
    nombre: z.string().trim().min(2, 'Escribe el nombre').max(100),
    usuario: z.string().trim().toLowerCase().min(3, 'El usuario debe tener al menos 3 letras').max(50).regex(/^[a-z0-9._-]+$/, 'El usuario solo lleva letras, números, punto o guion'),
    rol: z.enum(['ADMIN', 'CONTADOR', 'CAJERO', 'VENTAS']),
    regionId: z.coerce.number().int().optional().transform((v) => v || null),
    almacenId: z.coerce.number().int().optional().transform((v) => v || null),
    clave: z.string().max(100).default(''),
  })
  .superRefine((d, ctx) => {
    if (d.rol === 'CAJERO' && !d.almacenId) ctx.addIssue({ code: 'custom', message: 'El cajero debe tener un almacén.' });
  });

export async function guardarUsuario(_: EstadoAccion, f: FormData) {
  return ejecutar(async () => {
    const d = usuarioSchema.parse(Object.fromEntries(f));
    const id = Number(f.get('id')) || null;
    const datos = {
      nombre: d.nombre,
      usuario: d.usuario,
      rol: d.rol,
      // Cada rol guarda solo lo que le aplica.
      almacenId: d.rol === 'CAJERO' ? d.almacenId : null,
      regionId: d.rol === 'CONTADOR' ? d.regionId : null,
    };
    const repetido = await db.query.usuarios.findFirst({
      where: id ? and(eq(schema.usuarios.usuario, d.usuario), ne(schema.usuarios.id, id)) : eq(schema.usuarios.usuario, d.usuario),
    });
    if (repetido) throw new ErrorNegocio('Ese nombre de usuario ya existe.');
    if (d.clave && d.clave.length < 8) throw new ErrorNegocio('La clave debe tener al menos 8 caracteres.');

    if (id) {
      const yo = await exigirPermiso('administrar');
      const activo = si(f.get('activo'));
      if (id === yo.id && (!activo || d.rol !== 'ADMIN')) throw new ErrorNegocio('No puedes quitarte a ti mismo el rol de administrador ni desactivarte.');
      await db
        .update(schema.usuarios)
        .set({ ...datos, activo, ...(d.clave ? { claveHash: await bcrypt.hash(d.clave, 10) } : {}) })
        .where(eq(schema.usuarios.id, id));
      return d.clave ? 'Usuario actualizado y clave cambiada.' : 'Usuario actualizado.';
    }
    if (!d.clave) throw new ErrorNegocio('Escribe una clave inicial.');
    await db.insert(schema.usuarios).values({ ...datos, claveHash: await bcrypt.hash(d.clave, 10) });
    return `Usuario «${d.usuario}» creado.`;
  }, ['/admin/usuarios']);
}
