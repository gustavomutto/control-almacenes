import { and, eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { listaAlmacenes, puedeVerAlmacen, requerirPermiso } from '@/lib/usuario';
import { Encabezado } from '@/components/ui';
import { FormEntrada } from './formulario';

export const metadata = { title: 'Nueva entrada' };

export default async function NuevaEntrada({ searchParams }: { searchParams: Promise<{ almacen?: string }> }) {
  const u = await requerirPermiso('entradas');
  const sp = await searchParams;
  const almacenes = await listaAlmacenes(u);
  const almacenId = Number(sp.almacen) || (almacenes.length === 1 ? almacenes[0].id : 0);
  if (!almacenId || !(await puedeVerAlmacen(u, almacenId))) {
    return (
      <>
        <Encabezado titulo="Entrada de mercancía" sub="¿A qué almacén llega la mercancía?" />
        <form className="tarjeta flex max-w-md gap-2 p-4">
          <select name="almacen" className="input" required>
            {almacenes.map((a) => <option key={a.id} value={a.id}>{a.region} · {a.nombre}</option>)}
          </select>
          <button className="btn-primario">Seguir</button>
        </form>
      </>
    );
  }
  const { productos: p, existencias: e } = schema;
  const prods = await db
    .select({ id: p.id, codigo: p.codigo, nombre: p.nombre, unidad: p.unidad, costo: e.costoPromedio })
    .from(p)
    .leftJoin(e, and(eq(e.productoId, p.id), eq(e.almacenId, almacenId)))
    .where(and(eq(p.activo, true), eq(p.controlaStock, true)))
    .orderBy(p.nombre);
  const nombre = almacenes.find((a) => a.id === almacenId)?.nombre;
  return (
    <>
      <Encabezado titulo="Entrada de mercancía" sub={`${nombre} · el costo que escribas actualiza el costo promedio`} />
      <FormEntrada almacenId={almacenId} productos={prods.map((x) => ({ ...x, costo: x.costo ?? 0 }))} />
    </>
  );
}
