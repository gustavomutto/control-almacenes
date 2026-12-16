import Link from 'next/link';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { fechaHora } from '@/lib/formato';
import { NOMBRE_ROL } from '@/lib/permisos';
import { requerirPermiso } from '@/lib/usuario';
import { FormAccion } from '@/components/form-accion';
import { Encabezado, Estado, Etiqueta, iniciales } from '@/components/ui';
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
      <Encabezado titulo="Usuarios" sub="Quién entra al sistema, a qué almacén pertenece y qué puede ver" />
      <details className="desplegable tarjeta mb-6 p-5" open={!!sp.almacen}>
        <summary>Nuevo usuario</summary>
        <FormAccion accion={guardarUsuario} boton="Crear usuario" className="mt-4">
          <CamposUsuario regiones={regs} almacenes={alms} almacenInicial={Number(sp.almacen) || undefined} />
        </FormAccion>
      </details>
      <div className="tarjeta overflow-x-auto">
        <table className="tabla">
          <thead><tr><th>Usuario</th><th>Rol</th><th>Almacén / alcance</th><th>Último ingreso</th><th>Estado</th></tr></thead>
          <tbody>
            {filas.map(({ u: x, almacen, region }) => (
              <tr key={x.id} className={x.activo ? '' : 'opacity-60'}>
                <td>
                  <Link href={`/admin/usuarios/${x.id}`} className="group flex items-center gap-3">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600 group-hover:bg-marca-50 group-hover:text-marca-700">{iniciales(x.nombre)}</span>
                    <span><span className="block font-medium text-slate-900 group-hover:text-marca-600">{x.nombre}</span><span className="font-mono text-xs text-slate-500">{x.usuario}</span></span>
                  </Link>
                </td>
                <td><Etiqueta tono={x.rol === 'ADMIN' || x.rol === 'VENTAS' ? 'marca' : 'normal'}>{NOMBRE_ROL[x.rol]}</Etiqueta></td>
                <td className="text-slate-600">{almacen ?? (region ? `Región ${region}` : x.rol === 'CAJERO' ? '—' : 'Todos los almacenes')}</td>
                <td className="text-slate-500">{fechaHora(x.ultimoIngreso) || 'Nunca'}</td>
                <td><Estado valor={x.activo ? 'ACTIVO' : 'INACTIVO'} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
