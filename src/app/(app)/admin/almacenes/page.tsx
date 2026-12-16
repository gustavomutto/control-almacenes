import Link from 'next/link';
import { sql } from 'drizzle-orm';
import { MapPinned, Settings2 } from 'lucide-react';
import { db, schema } from '@/db';
import { requerirPermiso } from '@/lib/usuario';
import { FormAccion } from '@/components/form-accion';
import { Encabezado, Estado, Vacio } from '@/components/ui';
import { guardarAlmacen, guardarRegion } from '../actions';
import { CamposAlmacen } from './campos-almacen';

export const metadata = { title: 'Regiones y almacenes' };

export default async function AdminAlmacenes() {
  await requerirPermiso('administrar');
  const { regiones, almacenes } = schema;
  const regs = await db.select().from(regiones).orderBy(regiones.nombre);
  const alms = await db
    .select({
      a: almacenes,
      cajas: sql<number>`(SELECT COUNT(*) FROM cajas x WHERE x.almacen_id = "almacenes"."id" AND x.activo)::int`,
      personal: sql<number>`(SELECT COUNT(*) FROM usuarios x WHERE x.almacen_id = "almacenes"."id" AND x.activo)::int`,
    })
    .from(almacenes)
    .orderBy(almacenes.nombre);

  return (
    <>
      <Encabezado titulo="Regiones y almacenes" sub="Cada región agrupa sus almacenes; cada almacén tiene sus cajas y su personal." />
      <div className="grid gap-5 xl:grid-cols-[360px_1fr]">
        <section className="tarjeta self-start">
          <div className="tarjeta-cabeza">
            <div><h2 className="tarjeta-titulo">Regiones</h2><div className="text-xs text-slate-500">{regs.length} creadas</div></div>
            <MapPinned className="size-4 text-slate-400" />
          </div>
          <div className="space-y-2 p-4">
            {regs.map((r) => (
              <FormAccion key={r.id} accion={guardarRegion} boton="Guardar" secundario className="flex items-center gap-2">
                <input type="hidden" name="id" value={r.id} />
                <input name="nombre" className="input" defaultValue={r.nombre} />
                <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" name="activo" defaultChecked={r.activo} className="size-3.5 accent-marca-600" />Activa</label>
              </FormAccion>
            ))}
          </div>
          <FormAccion accion={guardarRegion} boton="Crear región" className="flex gap-2 border-t border-slate-100 bg-slate-50/50 p-4">
            <input name="nombre" className="input" placeholder="Nueva región (ej. Valledupar)" />
          </FormAccion>
        </section>

        <section className="space-y-5">
          {regs.map((r) => {
            const lista = alms.filter((x) => x.a.regionId === r.id);
            return (
              <div key={r.id} className={`tarjeta overflow-hidden ${r.activo ? '' : 'opacity-60'}`}>
                <div className="tarjeta-cabeza">
                  <div className="flex items-center gap-3">
                    <span className="flex size-8 items-center justify-center rounded-lg bg-marca-50 text-marca-600"><MapPinned className="size-4" /></span>
                    <div><h2 className="tarjeta-titulo">Región {r.nombre}</h2><div className="text-xs text-slate-500">{lista.length} almacén{lista.length === 1 ? '' : 'es'}</div></div>
                  </div>
                  {!r.activo && <Estado valor="INACTIVO" texto="Inactiva" />}
                </div>
                <table className="tabla">
                  <thead><tr><th>Almacén</th><th>Prefijo factura</th><th className="num">Cajas</th><th className="num">Personal</th><th>Estado</th><th></th></tr></thead>
                  <tbody>
                    {lista.map(({ a, cajas, personal }) => (
                      <tr key={a.id}>
                        <td><Link href={`/admin/almacenes/${a.id}`} className="font-medium text-slate-900 hover:text-marca-600">{a.nombre}</Link><div className="text-xs text-slate-500">{a.direccion}</div></td>
                        <td className="font-mono text-xs">{a.prefijoFactura}</td>
                        <td className="num">{cajas}</td>
                        <td className="num">{personal}</td>
                        <td><Estado valor={a.activo ? 'ACTIVO' : 'INACTIVO'} /></td>
                        <td className="text-right"><Link href={`/admin/almacenes/${a.id}`} className="btn btn-chico"><Settings2 /> Configurar</Link></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!lista.length && <Vacio>Esta región no tiene almacenes.</Vacio>}
              </div>
            );
          })}
          {regs.length > 0 ? (
            <details className="desplegable tarjeta p-5" open={!alms.length}>
              <summary>Nuevo almacén</summary>
              <FormAccion accion={guardarAlmacen} boton="Crear almacén" className="mt-4">
                <CamposAlmacen regiones={regs} />
              </FormAccion>
            </details>
          ) : (
            <div className="tarjeta"><Vacio icono={MapPinned}>Primero crea una región a la izquierda; después agregas sus almacenes.</Vacio></div>
          )}
        </section>
      </div>
    </>
  );
}
