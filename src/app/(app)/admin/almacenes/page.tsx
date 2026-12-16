import Link from 'next/link';
import { sql } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requerirPermiso } from '@/lib/usuario';
import { FormAccion } from '@/components/form-accion';
import { Encabezado, Vacio } from '@/components/ui';
import { guardarAlmacen, guardarRegion } from '../actions';
import { CamposAlmacen } from './campos-almacen';

export const metadata = { title: 'Regiones y almacenes' };

export default async function AdminAlmacenes() {
  await requerirPermiso('administrar');
  const { regiones, almacenes, cajas, usuarios } = schema;
  const regs = await db.select().from(regiones).orderBy(regiones.nombre);
  const alms = await db
    .select({
      a: almacenes,
      cajas: sql<number>`(SELECT COUNT(*) FROM ${cajas} WHERE ${cajas.almacenId} = ${almacenes.id} AND ${cajas.activo})::int`,
      personal: sql<number>`(SELECT COUNT(*) FROM ${usuarios} WHERE ${usuarios.almacenId} = ${almacenes.id} AND ${usuarios.activo})::int`,
    })
    .from(almacenes)
    .orderBy(almacenes.nombre);

  return (
    <>
      <Encabezado titulo="Regiones y almacenes" sub="Cada región agrupa sus almacenes; cada almacén tiene sus cajas y su personal." />
      <div className="grid gap-5 xl:grid-cols-[360px_1fr]">
        <section className="tarjeta p-4">
          <h2 className="mb-3 font-semibold">Regiones</h2>
          <div className="space-y-2">
            {regs.map((r) => (
              <FormAccion key={r.id} accion={guardarRegion} boton="Guardar" className="flex items-center gap-2">
                <input type="hidden" name="id" value={r.id} />
                <input name="nombre" className="input" defaultValue={r.nombre} />
                <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="activo" defaultChecked={r.activo} />Activa</label>
              </FormAccion>
            ))}
          </div>
          <FormAccion accion={guardarRegion} boton="Crear región" className="mt-4 flex gap-2 border-t pt-4">
            <input name="nombre" className="input" placeholder="Nueva región (ej. Valledupar)" />
          </FormAccion>
        </section>

        <section className="space-y-5">
          {regs.map((r) => {
            const lista = alms.filter((x) => x.a.regionId === r.id);
            return (
              <div key={r.id} className="tarjeta">
                <h2 className="border-b px-4 py-3 font-semibold">{r.nombre}</h2>
                <table className="tabla">
                  <thead><tr><th>Almacén</th><th>Prefijo</th><th className="num">Cajas</th><th className="num">Personal</th><th></th></tr></thead>
                  <tbody>
                    {lista.map(({ a, cajas, personal }) => (
                      <tr key={a.id} className={a.activo ? '' : 'text-slate-400'}>
                        <td className="font-medium">{a.nombre}{!a.activo && ' (inactivo)'}</td>
                        <td>{a.prefijoFactura}</td>
                        <td className="num">{cajas}</td>
                        <td className="num">{personal}</td>
                        <td className="text-right"><Link href={`/admin/almacenes/${a.id}`} className="btn btn-chico">Configurar</Link></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!lista.length && <Vacio>Esta región no tiene almacenes.</Vacio>}
              </div>
            );
          })}
          {regs.length > 0 ? (
            <details className="tarjeta p-4">
              <summary className="cursor-pointer font-medium">+ Nuevo almacén</summary>
              <FormAccion accion={guardarAlmacen} boton="Crear almacén" className="mt-4">
                <CamposAlmacen regiones={regs} />
              </FormAccion>
            </details>
          ) : (
            <Vacio>Primero crea una región.</Vacio>
          )}
        </section>
      </div>
    </>
  );
}
