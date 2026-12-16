import Link from 'next/link';
import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { NOMBRE_ROL } from '@/lib/permisos';
import { requerirPermiso } from '@/lib/usuario';
import { FormAccion } from '@/components/form-accion';
import { Encabezado } from '@/components/ui';
import { cambiarCaja, crearCaja, guardarAlmacen } from '../../actions';
import { CamposAlmacen } from '../campos-almacen';

export default async function ConfigAlmacen({ params }: { params: Promise<{ id: string }> }) {
  await requerirPermiso('administrar');
  const { id } = await params;
  const a = await db.query.almacenes.findFirst({ where: (x, { eq }) => eq(x.id, Number(id)) });
  if (!a) notFound();
  const regs = await db.select().from(schema.regiones).orderBy(schema.regiones.nombre);
  const cajas = await db.select().from(schema.cajas).where(eq(schema.cajas.almacenId, a.id)).orderBy(schema.cajas.nombre);
  const personal = await db.select().from(schema.usuarios).where(eq(schema.usuarios.almacenId, a.id)).orderBy(schema.usuarios.nombre);
  return (
    <>
      <Encabezado titulo={a.nombre} sub="Datos que salen en las facturas, cajas y personal">
        <Link href="/admin/almacenes" className="btn">← Almacenes</Link>
      </Encabezado>
      <section className="tarjeta mb-5 p-4">
        <FormAccion accion={guardarAlmacen} boton="Guardar almacén"><CamposAlmacen a={a} regiones={regs} /></FormAccion>
      </section>
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="tarjeta p-4">
          <h2 className="mb-3 font-semibold">Cajas</h2>
          <div className="space-y-2">
            {cajas.map((c) => (
              <FormAccion key={c.id} accion={cambiarCaja} boton="Guardar" className="flex items-center gap-2">
                <input type="hidden" name="id" value={c.id} />
                <input name="nombre" className="input" defaultValue={c.nombre} />
                <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="activo" defaultChecked={c.activo} />Activa</label>
              </FormAccion>
            ))}
          </div>
          <FormAccion accion={crearCaja} boton="Agregar caja" className="mt-4 flex gap-2 border-t pt-4">
            <input type="hidden" name="almacenId" value={a.id} />
            <input name="nombre" className="input" placeholder={`Caja ${cajas.length + 1}`} />
          </FormAccion>
        </section>
        <section className="tarjeta p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">Personal</h2>
            <Link href={`/admin/usuarios?almacen=${a.id}`} className="btn btn-chico">+ Usuario</Link>
          </div>
          <ul className="divide-y text-sm">
            {personal.map((p) => (
              <li key={p.id} className="flex justify-between py-2">
                <Link href={`/admin/usuarios/${p.id}`} className="text-marca-600 hover:underline">{p.nombre}</Link>
                <span className="text-slate-500">{p.usuario} · {NOMBRE_ROL[p.rol]}{!p.activo && ' · inactivo'}</span>
              </li>
            ))}
            {!personal.length && <li className="py-2 text-slate-500">Sin personal asignado.</li>}
          </ul>
        </section>
      </div>
    </>
  );
}
