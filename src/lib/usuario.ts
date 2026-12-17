/** El usuario que está usando el sistema y lo que alcanza a ver. */
import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import { and, eq, inArray, type SQL, type AnyColumn } from 'drizzle-orm';
import { db, schema } from '@/db';
import { idSesion } from './sesion';
import { puede, type Permiso } from './permisos';
import type { Rol } from '@/db/schema';

const { usuarios, almacenes, regiones } = schema;

export type UsuarioActual = {
  id: number;
  nombre: string;
  usuario: string;
  rol: Rol;
  regionId: number | null;
  almacenId: number | null;
  almacenNombre: string | null;
  regionNombre: string | null;
};

/** Se lee de la base en cada petición: si desactivan al usuario o le cambian el rol, aplica ya. */
export const usuarioActual = cache(async (): Promise<UsuarioActual | null> => {
  const id = await idSesion();
  if (!id) return null;
  const [u] = await db
    .select({
      id: usuarios.id,
      nombre: usuarios.nombre,
      usuario: usuarios.usuario,
      rol: usuarios.rol,
      regionId: usuarios.regionId,
      almacenId: usuarios.almacenId,
      activo: usuarios.activo,
      almacenNombre: almacenes.nombre,
      regionNombre: regiones.nombre,
    })
    .from(usuarios)
    .leftJoin(almacenes, eq(almacenes.id, usuarios.almacenId))
    .leftJoin(regiones, eq(regiones.id, usuarios.regionId))
    .where(eq(usuarios.id, id));
  if (!u || !u.activo) return null;
  const { activo: _a, ...resto } = u;
  return resto;
});

export async function requerirUsuario(): Promise<UsuarioActual> {
  const u = await usuarioActual();
  if (!u) redirect('/login');
  return u;
}

/** Para páginas: si no tiene el permiso, lo manda a la pantalla de «sin permiso». */
export async function requerirPermiso(permiso: Permiso): Promise<UsuarioActual> {
  const u = await requerirUsuario();
  if (!puede(u.rol, permiso)) redirect('/sin-permiso');
  return u;
}

export class ErrorNegocio extends Error {}

/** Para acciones del servidor: lanza un error con mensaje claro. */
export async function exigirPermiso(permiso: Permiso): Promise<UsuarioActual> {
  const u = await usuarioActual();
  if (!u) throw new ErrorNegocio('Tu sesión terminó. Vuelve a iniciar sesión.');
  if (!puede(u.rol, permiso)) throw new ErrorNegocio('No tienes permiso para hacer esto.');
  return u;
}

/**
 * Almacenes que el usuario puede ver. `null` = todos.
 *   ADMIN, VENTAS → todos
 *   CONTADOR → los de su región, o todos si no tiene región
 *   CAJERO → solo el suyo
 */
export const almacenesPermitidos = cache(async (u: UsuarioActual): Promise<number[] | null> => {
  if (u.rol === 'ADMIN' || u.rol === 'VENTAS') return null;
  if (u.rol === 'CAJERO') return u.almacenId ? [u.almacenId] : [];
  if (u.regionId) {
    const filas = await db.select({ id: almacenes.id }).from(almacenes).where(eq(almacenes.regionId, u.regionId));
    return filas.map((f) => f.id);
  }
  return null;
});

/** Condición SQL para filtrar por los almacenes permitidos (undefined = sin filtro). */
export function filtroAlmacenes(columna: AnyColumn, permitidos: number[] | null): SQL | undefined {
  if (permitidos === null) return undefined;
  if (permitidos.length === 0) return eq(columna, -1);
  return inArray(columna, permitidos);
}

export async function puedeVerAlmacen(u: UsuarioActual, almacenId: number) {
  const p = await almacenesPermitidos(u);
  return p === null || p.includes(almacenId);
}

/** Almacenes activos que el usuario puede ver, con su región (para selectores y filtros). */
export async function listaAlmacenes(u: UsuarioActual) {
  const permitidos = await almacenesPermitidos(u);
  return db
    .select({ id: almacenes.id, nombre: almacenes.nombre, regionId: almacenes.regionId, region: regiones.nombre })
    .from(almacenes)
    .innerJoin(regiones, eq(regiones.id, almacenes.regionId))
    .where(and(eq(almacenes.activo, true), filtroAlmacenes(almacenes.id, permitidos)))
    .orderBy(regiones.nombre, almacenes.nombre);
}
