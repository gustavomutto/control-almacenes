import Link from 'next/link';
import { Plus } from 'lucide-react';
import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { NOMBRE_ROL } from '@/lib/permisos';
import { requerirPermiso } from '@/lib/usuario';
import { FormAccion } from '@/components/form-accion';
import { Encabezado, Etiqueta, Vacio, iniciales } from '@/components/ui';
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
      <Encabezado volver={{ href: '/admin/almacenes', texto: 'Regiones y almacenes' }} titulo={a.nombre} sub="Datos que salen en las facturas, cajas y personal" />
      <section className="tarjeta mb-6 p-5">
        <FormAccion accion={guardarAlmacen} boton="Guardar almacén"><CamposAlmacen a={a} regiones={regs} /></FormAccion>
      </section>
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="tarjeta self-start">
          <div className="tarjeta-cabeza"><h2 className="tarjeta-titulo">Cajas</h2><span className="text-xs text-slate-500">{cajas.filter((c) => c.activo).length} activas</span></div>
          <div className="space-y-2 p-4">
            {cajas.map((c) => (
              <FormAccion key={c.id} accion={cambiarCaja} boton="Guardar" secundario className="flex items-center gap-2">
                <input type="hidden" name="id" value={c.id} />
                <input name="nombre" className="input" defaultValue={c.nombre} />
                <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" name="activo" defaultChecked={c.activo} className="size-3.5 accent-marca-600" />Activa</label>
              </FormAccion>
            ))}
          </div>
          <FormAccion accion={crearCaja} boton="Agregar caja" className="flex gap-2 border-t border-slate-100 bg-slate-50/50 p-4">
            <input type="hidden" name="almacenId" value={a.id} />
            <input name="nombre" className="input" placeholder={`Caja ${cajas.length + 1}`} />
          </FormAccion>
        </section>
        <section className="tarjeta self-start">
          <div className="tarjeta-cabeza">
            <h2 className="tarjeta-titulo">Personal</h2>
            <Link href={`/admin/usuarios?almacen=${a.id}`} className="btn btn-chico"><Plus /> Asignar usuario</Link>
          </div>
          <ul className="divide-y divide-slate-100 text-sm">
            {personal.map((p) => (
              <li key={p.id} className={`flex items-center gap-3 px-5 py-3 ${p.activo ? '' : 'opacity-50'}`}>
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-600">{iniciales(p.nombre)}</span>
                <div className="min-w-0 flex-1">
                  <Link href={`/admin/usuarios/${p.id}`} className="font-medium text-slate-900 hover:text-marca-600">{p.nombre}</Link>
                  <div className="font-mono text-xs text-slate-500">{p.usuario}</div>
                </div>
                <Etiqueta>{NOMBRE_ROL[p.rol]}</Etiqueta>
              </li>
            ))}
          </ul>
          {!personal.length && <Vacio>Sin personal asignado.</Vacio>}
        </section>
      </div>
    </>
  );
}
