import Link from 'next/link';
import { Plus } from 'lucide-react';
import { and, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { db, schema } from '@/db';
import { cant, pesos } from '@/lib/formato';
import { puede } from '@/lib/permisos';
import { almacenesPermitidos, filtroAlmacenes, listaAlmacenes, requerirPermiso } from '@/lib/usuario';
import { Encabezado, Kpi, Vacio } from '@/components/ui';

export const metadata = { title: 'Existencias' };

type Busqueda = { almacen?: string; q?: string; filtro?: string };

export default async function InventarioPage({ searchParams }: { searchParams: Promise<Busqueda> }) {
  const u = await requerirPermiso('verInventario');
  const sp = await searchParams;
  const verCostos = puede(u.rol, 'verCostos');
  const { existencias: e, productos: p } = schema;
  const almacenesLista = await listaAlmacenes(u);
  const permitidos = await almacenesPermitidos(u);
  const almacenId = u.rol === 'CAJERO' ? u.almacenId : sp.almacen ? Number(sp.almacen) : null;

  const conds: (SQL | undefined)[] = [eq(p.activo, true), filtroAlmacenes(e.almacenId, permitidos)];
  if (almacenId) conds.push(eq(e.almacenId, almacenId));
  if (sp.q?.trim()) conds.push(or(ilike(p.nombre, `%${sp.q.trim()}%`), ilike(p.codigo, `%${sp.q.trim()}%`)));

  // Un almacén: fila por producto. Varios: se suma lo de todos los almacenes que ve el usuario.
  const filas = await db
    .select({
      id: p.id,
      codigo: p.codigo,
      nombre: p.nombre,
      unidad: p.unidad,
      precio: sql<number>`MAX(COALESCE(${e.precioVenta}, ${p.precioVenta}))::float`,
      cantidad: sql<number>`SUM(${e.cantidad})::float`,
      minimo: sql<number>`SUM(${e.stockMinimo})::float`,
      // Almacenes donde este producto está en o bajo su mínimo (el mínimo es de cada almacén, no del total).
      bajoEn: sql<string[]>`COALESCE(ARRAY_AGG((SELECT "a"."nombre" FROM "almacenes" "a" WHERE "a"."id" = "existencias"."almacen_id") ORDER BY "existencias"."almacen_id") FILTER (WHERE ${e.cantidad} <= ${e.stockMinimo} AND ${p.controlaStock}), '{}')`,
      valor: sql<number>`SUM(${e.cantidad} * ${e.costoPromedio})::float`,
      costo: sql<number>`CASE WHEN SUM(${e.cantidad}) > 0 THEN SUM(${e.cantidad} * ${e.costoPromedio}) / SUM(${e.cantidad}) ELSE MAX(${e.costoPromedio}) END::float`,
    })
    .from(e)
    .innerJoin(p, eq(p.id, e.productoId))
    .where(and(...conds))
    .groupBy(p.id)
    .orderBy(p.nombre);

  const lista = filas.filter((f) =>
    sp.filtro === 'bajo' ? f.bajoEn.length > 0 : sp.filtro === 'agotado' ? f.cantidad <= 0 : true,
  );
  const valorTotal = lista.reduce((s, f) => s + Math.max(0, f.valor), 0);
  const unidades = lista.reduce((s, f) => s + f.cantidad, 0);
  // Cada producto cuenta una vez por almacén donde está bajo, igual que en el inicio.
  const bajos = filas.reduce((s, f) => s + f.bajoEn.length, 0);
  const nombreAlmacen = almacenId ? almacenesLista.find((a) => a.id === almacenId)?.nombre : 'Todos los almacenes';

  return (
    <>
      <Encabezado titulo="Existencias" sub={nombreAlmacen}>
        {puede(u.rol, 'entradas') && <Link href="/entradas/nueva" className="btn-primario"><Plus /> Entrada de mercancía</Link>}
      </Encabezado>

      <div className={`mb-5 grid gap-4 ${verCostos ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
        {verCostos && <Kpi titulo="Valor del inventario a costo" valor={pesos(valorTotal)} nota="existencias × costo promedio" />}
        <Kpi titulo="Productos" valor={lista.length} nota={`${cant(unidades)} unidades`} />
        <Kpi titulo="En o bajo el mínimo" valor={bajos} tono={bajos ? 'mal' : 'normal'} nota={almacenId ? 'productos' : 'producto por almacén'} />
      </div>

      <div className="tarjeta">
        <form className="flex flex-wrap items-end gap-2 border-b border-slate-200 p-3">
          {u.rol !== 'CAJERO' && (
            <div>
              <label className="etiqueta">Almacén</label>
              <select name="almacen" defaultValue={sp.almacen ?? ''} className="input">
                <option value="">Todos (consolidado)</option>
                {almacenesLista.map((a) => <option key={a.id} value={a.id}>{a.region} · {a.nombre}</option>)}
              </select>
            </div>
          )}
          <div>
            <label className="etiqueta">Mostrar</label>
            <select name="filtro" defaultValue={sp.filtro ?? ''} className="input">
              <option value="">Todo</option>
              <option value="bajo">En o bajo el mínimo</option>
              <option value="agotado">Agotados</option>
            </select>
          </div>
          <div><label className="etiqueta">Buscar</label><input name="q" defaultValue={sp.q} className="input" placeholder="Nombre o código" /></div>
          <button className="btn">Filtrar</button>
        </form>
        <div className="overflow-x-auto">
          <table className="tabla">
            <thead>
              <tr>
                <th>Código</th>
                <th>Producto</th>
                <th className="num">Existencias</th>
                <th className="num">Mínimo</th>
                <th className="num">Precio venta</th>
                {verCostos && <th className="num">Costo prom.</th>}
                {verCostos && <th className="num">Valor a costo</th>}
              </tr>
            </thead>
            <tbody>
              {lista.map((f) => (
                <tr key={f.id} className="hover:bg-slate-50">
                  <td className="font-mono text-xs text-slate-500">{f.codigo}</td>
                  <td>
                    {almacenId ? (
                      <Link href={`/inventario/${f.id}?almacen=${almacenId}`} className="enlace">{f.nombre}</Link>
                    ) : (
                      f.nombre
                    )}
                    {!almacenId && f.bajoEn.length > 0 && <div className="text-xs text-amber-600">Bajo el mínimo en {f.bajoEn.join(', ')}</div>}
                  </td>
                  <td className={`num font-medium ${f.cantidad <= 0 ? 'text-red-600' : f.bajoEn.length ? 'text-amber-600' : ''}`}>
                    {cant(f.cantidad)} <span className="text-xs font-normal text-slate-400">{f.unidad}</span>
                  </td>
                  <td className="num text-slate-500">{cant(f.minimo)}</td>
                  <td className="num">{pesos(f.precio)}</td>
                  {verCostos && <td className="num text-slate-600">{pesos(f.costo)}</td>}
                  {verCostos && <td className="num">{pesos(f.valor)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          {!lista.length && <Vacio>No hay productos con estos filtros.</Vacio>}
          {!almacenId && lista.length > 0 && <p className="p-3 text-xs text-slate-500">Escoge un almacén para ver el kardex de cada producto.</p>}
        </div>
      </div>
    </>
  );
}
