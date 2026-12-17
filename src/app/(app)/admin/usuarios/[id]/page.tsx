import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requerirPermiso } from '@/lib/usuario';
import { FormAccion } from '@/components/form-accion';
import { Encabezado } from '@/components/ui';
import { guardarUsuario } from '../../actions';
import { CamposUsuario } from '../campos-usuario';

export default async function EditarUsuario({ params }: { params: Promise<{ id: string }> }) {
  await requerirPermiso('administrar');
  const { id } = await params;
  const x = await db.query.usuarios.findFirst({ where: (u, { eq }) => eq(u.id, Number(id)) });
  if (!x) notFound();
  const { almacenes: a, regiones: r } = schema;
  const regs = await db.select({ id: r.id, nombre: r.nombre }).from(r).orderBy(r.nombre);
  const alms = await db.select({ id: a.id, nombre: a.nombre, region: r.nombre }).from(a).innerJoin(r, eq(r.id, a.regionId)).orderBy(r.nombre, a.nombre);
  const { claveHash: _c, ...u } = x;
  return (
    <>
      <Encabezado volver={{ href: '/admin/usuarios', texto: 'Usuarios' }} titulo={u.nombre} sub={<span className="font-mono">{u.usuario}</span>} />
      <div className="tarjeta max-w-3xl p-6">
        <FormAccion accion={guardarUsuario} boton="Guardar cambios">
          <CamposUsuario u={u} regiones={regs} almacenes={alms} />
        </FormAccion>
      </div>
    </>
  );
}
