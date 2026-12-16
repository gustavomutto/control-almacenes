import Link from 'next/link';
import { and, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { Package, Plus, Search, Tags } from 'lucide-react';
import { db, schema } from '@/db';
import { cant, pesos } from '@/lib/formato';
import { requerirPermiso } from '@/lib/usuario';
import { Encabezado, Etiqueta, Vacio } from '@/components/ui';

export const metadata = { title: 'Catálogo' };

export default async function ProductosPage({ searchParams }: { searchParams: Promise<{ q?: string; inactivos?: string; categoria?: string }> }) {
  await requerirPermiso('catalogo');
  const sp = await searchParams;
  const { productos: p, categorias: c } = schema;
  const categorias = await db.select().from(c).orderBy(c.nombre);
  const conds: (SQL | undefined)[] = [sp.inactivos ? undefined : eq(p.activo, true)];
  if (sp.q?.trim()) conds.push(or(ilike(p.nombre, `%${sp.q.trim()}%`), ilike(p.codigo, `%${sp.q.trim()}%`), ilike(c.nombre, `%${sp.q.trim()}%`)));
  if (sp.categoria === 'sin') conds.push(sql`${p.categoriaId} IS NULL`);
  else if (Number(sp.categoria)) conds.push(eq(p.categoriaId, Number(sp.categoria)));
  const filas = await db
    .select({
      id: p.id, codigo: p.codigo, nombre: p.nombre, unidad: p.unidad, categoria: c.nombre, precio: p.precioVenta, iva: p.ivaPct, activo: p.activo, controlaStock: p.controlaStock,
      existencias: sql<number>`COALESCE((SELECT SUM(x.cantidad) FROM existencias x WHERE x.producto_id = "productos"."id"), 0)::float`,
      valor: sql<number>`COALESCE((SELECT SUM(GREATEST(x.cantidad, 0) * x.costo_promedio) FROM existencias x WHERE x.producto_id = "productos"."id"), 0)::float`,
      almacenes: sql<number>`(SELECT COUNT(*) FROM existencias x WHERE x.producto_id = "productos"."id" AND x.cantidad > 0)::int`,
    })
    .from(p)
    .leftJoin(c, eq(c.id, p.categoriaId))
    .where(and(...conds))
    .orderBy(p.nombre)
    .limit(500);
  const totalValor = filas.reduce((s, f) => s + f.valor, 0);

  return (
    <>
      <Encabezado titulo="Catálogo de productos" sub="Inventario unificado: un solo catálogo; cada almacén con su cantidad y costo.">
        <Link href="/productos/categorias" className="btn"><Tags /> Categorías</Link>
        <Link href="/productos/nuevo" className="btn-primario"><Plus /> Nuevo producto</Link>
      </Encabezado>
      <div className="tarjeta overflow-hidden">
        <form className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-3">
          <div className="relative w-full max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
            <input name="q" defaultValue={sp.q} className="input pl-9" placeholder="Buscar por nombre, código o categoría" />
          </div>
          <select name="categoria" defaultValue={sp.categoria ?? ''} className="input w-auto" aria-label="Categoría">
            <option value="">Todas las categorías</option>
            {categorias.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
            <option value="sin">Sin categoría</option>
          </select>
          <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" name="inactivos" defaultChecked={!!sp.inactivos} className="size-4 accent-marca-600" /> Ver inactivos</label>
          <button className="btn">Buscar</button>
          <span className="ml-auto text-sm text-slate-500">{filas.length} productos · {pesos(totalValor)} a costo</span>
        </form>
        <div className="overflow-x-auto">
          <table className="tabla">
            <thead><tr><th>Producto</th><th>Categoría</th><th className="num">Precio (sin IVA)</th><th className="num">IVA</th><th className="num">Existencias</th><th className="num">En almacenes</th><th className="num">Valor a costo</th></tr></thead>
            <tbody>
              {filas.map((f) => (
                <tr key={f.id} className={f.activo ? '' : 'opacity-50'}>
                  <td>
                    <Link href={`/productos/${f.id}`} className="font-medium text-slate-900 hover:text-marca-600">{f.nombre}</Link>
                    <div className="font-mono text-xs text-slate-500">{f.codigo} · {f.unidad}</div>
                  </td>
                  <td>{f.categoria ? <Etiqueta>{f.categoria}</Etiqueta> : <span className="text-xs text-amber-600">Sin categoría</span>}</td>
                  <td className="num font-medium text-slate-900">{pesos(f.precio)}</td>
                  <td className="num">{f.iva} %</td>
                  <td className="num">{f.controlaStock ? cant(f.existencias) : <span className="text-xs text-slate-400">Servicio</span>}</td>
                  <td className="num">{f.controlaStock ? f.almacenes : '—'}</td>
                  <td className="num">{f.controlaStock ? pesos(f.valor) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!filas.length && <Vacio icono={Package} accion={<Link href="/productos/nuevo" className="btn-primario"><Plus /> Crear el primero</Link>}>No hay productos.</Vacio>}
        </div>
      </div>
    </>
  );
}
