import Link from 'next/link';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { fechaHora } from '@/lib/formato';
import { NOMBRE_ROL } from '@/lib/permisos';
import { requerirPermiso } from '@/lib/usuario';
import { FormAccion } from '@/components/form-accion';
import { Encabezado } from '@/components/ui';
import { guardarUsuario } from '../actions';
import { CamposUsuario } from './campos-usuario';

export const metadata = { title: 'Usuarios' };

export default async function AdminUsuarios({ searchParams }: { searchParams: Promise<{ almacen?: string }> }) {
  await requerirPermiso('administrar');
  const sp = await searchParams;
  const { usuarios: u, almacenes: a, regiones: r } = schema;
  const filas = await db
    .select({ u, almacen: a.nombre, region: r.nombre })
    .from(u)
    .leftJoin(a, eq(a.id, u.almacenId))
    .leftJoin(r, eq(r.id, u.regionId))
    .orderBy(u.rol, u.nombre);
  const regs = await db.select({ id: r.id, nombre: r.nombre }).from(r).where(eq(r.activo, true)).orderBy(r.nombre);
  const alms = await db.select({ id: a.id, nombre: a.nombre, region: r.nombre }).from(a).innerJoin(r, eq(r.id, a.regionId)).where(eq(a.activo, true)).orderBy(r.nombre, a.nombre);
  return (
    <>
      <Encabezado titulo="Usuarios" sub="Quién entra al sistema y qué puede ver" />
      <details className="tarjeta mb-5 p-4" open={!!sp.almacen}>
        <summary className="cursor-pointer font-medium">+ Nuevo usuario</summary>
        <FormAccion accion={guardarUsuario} boton="Crear usuario" className="mt-4">
          <CamposUsuario regiones={regs} almacenes={alms} almacenInicial={Number(sp.almacen) || undefined} />
        </FormAccion>
      </details>
      <div className="tarjeta overflow-x-auto">
        <table className="tabla">
          <thead><tr><th>Nombre</th><th>Usuario</th><th>Rol</th><th>Dónde</th><th>Último ingreso</th><th>Estado</th></tr></thead>
          <tbody>
            {filas.map(({ u: x, almacen, region }) => (
              <tr key={x.id} className={x.activo ? '' : 'text-slate-400'}>
                <td><Link href={`/admin/usuarios/${x.id}`} className="text-marca-600 hover:underline">{x.nombre}</Link></td>
                <td className="font-mono text-xs">{x.usuario}</td>
                <td>{NOMBRE_ROL[x.rol]}</td>
                <td>{almacen ?? (region ? `Región ${region}` : 'Todo')}</td>
                <td className="text-slate-500">{fechaHora(x.ultimoIngreso) || 'Nunca'}</td>
                <td>{x.activo ? 'Activo' : 'Inactivo'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
