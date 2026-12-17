import { sql } from 'drizzle-orm';
import { Tags } from 'lucide-react';
import { db, schema } from '@/db';
import { requerirPermiso } from '@/lib/usuario';
import { FormAccion } from '@/components/form-accion';
import { Encabezado, Vacio } from '@/components/ui';
import { accionGuardarCategoria } from '../actions';

export const metadata = { title: 'Categorías' };

export default async function Categorias() {
  await requerirPermiso('catalogo');
  const filas = await db
    .select({
      c: schema.categorias,
      productos: sql<number>`(SELECT COUNT(*) FROM productos x WHERE x.categoria_id = "categorias"."id" AND x.activo)::int`,
    })
    .from(schema.categorias)
    .orderBy(schema.categorias.nombre);
  const [sin] = (await db.execute<{ n: number }>(sql`SELECT COUNT(*)::int AS n FROM productos WHERE categoria_id IS NULL AND activo`)).rows;

  return (
    <>
      <Encabezado volver={{ href: '/productos', texto: 'Catálogo' }} titulo="Categorías" sub="Las que se escogen al crear un producto. Una categoría inactiva ya no se ofrece, pero sus productos la conservan." />
      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="tarjeta overflow-hidden">
          <div className="tarjeta-cabeza">
            <h2 className="tarjeta-titulo">{filas.length} categorías</h2>
            {sin.n > 0 && <a href="/productos?categoria=sin" className="text-xs enlace">{sin.n} producto{sin.n === 1 ? '' : 's'} sin categoría</a>}
          </div>
          <ul className="divide-y divide-slate-100">
            {filas.map(({ c, productos }) => (
              <li key={c.id} className={`flex flex-wrap items-center gap-3 px-5 py-3 ${c.activo ? '' : 'bg-slate-50/60'}`}>
                <FormAccion accion={accionGuardarCategoria} boton="Guardar" secundario className="flex flex-1 flex-wrap items-center gap-3">
                  <input type="hidden" name="id" value={c.id} />
                  <input name="nombre" className="input max-w-xs flex-1" defaultValue={c.nombre} aria-label="Nombre de la categoría" />
                  <a href={`/productos?categoria=${c.id}`} className="w-24 text-sm text-slate-500 hover:text-marca-600">{productos} producto{productos === 1 ? '' : 's'}</a>
                  <label className="flex items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" name="activo" defaultChecked={c.activo} />Activa</label>
                </FormAccion>
              </li>
            ))}
          </ul>
          {!filas.length && <Vacio icono={Tags}>Aún no hay categorías. Crea la primera a la derecha.</Vacio>}
        </div>
        <div className="tarjeta self-start p-5">
          <h2 className="mb-4 text-sm font-semibold text-slate-900">Nueva categoría</h2>
          <FormAccion accion={accionGuardarCategoria} boton="Crear categoría" className="space-y-4">
            <div>
              <label className="etiqueta" htmlFor="nombre">Nombre</label>
              <input id="nombre" name="nombre" className="input" placeholder="Ej.: Cielos rasos, Herramientas…" required />
            </div>
          </FormAccion>
          <p className="mt-4 text-xs text-slate-500">También puedes crearla al vuelo desde el formulario del producto con «+ Nueva categoría…».</p>
        </div>
      </div>
    </>
  );
}
