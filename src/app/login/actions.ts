'use server';

import bcrypt from 'bcryptjs';
import { eq, sql } from 'drizzle-orm';
import { redirect } from 'next/navigation';
import { db, schema } from '@/db';
import { borrarSesion, crearSesion } from '@/lib/sesion';

export type EstadoLogin = { error?: string } | undefined;

// Freno sencillo contra adivinar claves: 5 intentos fallidos por usuario → espera 5 minutos.
const fallos = new Map<string, { n: number; hasta: number }>();

export async function iniciarSesion(_: EstadoLogin, form: FormData): Promise<EstadoLogin> {
  const usuario = String(form.get('usuario') ?? '').trim().toLowerCase();
  const clave = String(form.get('clave') ?? '');
  const volver = String(form.get('volver') ?? '/');
  if (!usuario || !clave) return { error: 'Escribe tu usuario y tu clave.' };

  const f = fallos.get(usuario);
  if (f && f.n >= 5 && f.hasta > Date.now()) {
    return { error: 'Demasiados intentos fallidos. Espera unos minutos e intenta de nuevo.' };
  }

  const [u] = await db
    .select({ id: schema.usuarios.id, claveHash: schema.usuarios.claveHash, activo: schema.usuarios.activo, rol: schema.usuarios.rol })
    .from(schema.usuarios)
    .where(eq(sql`lower(${schema.usuarios.usuario})`, usuario));

  const ok = u ? await bcrypt.compare(clave, u.claveHash) : false;
  if (!u || !ok) {
    const prev = fallos.get(usuario);
    fallos.set(usuario, { n: (prev?.n ?? 0) + 1, hasta: Date.now() + 5 * 60_000 });
    return { error: 'Usuario o clave incorrectos.' };
  }
  if (!u.activo) return { error: 'Tu usuario está desactivado. Habla con el administrador.' };

  fallos.delete(usuario);
  await db.update(schema.usuarios).set({ ultimoIngreso: new Date() }).where(eq(schema.usuarios.id, u.id));
  await crearSesion(u.id);
  // Solo rutas internas (evita redirigir a otro sitio). El administrador de ventas empieza en su panel.
  const destino = volver.startsWith('/') && !volver.startsWith('//') ? volver : '/';
  redirect(destino === '/' && u.rol === 'VENTAS' ? '/ventas' : destino);
}

export async function cerrarSesion() {
  await borrarSesion();
  redirect('/login');
}
