import Link from 'next/link';
import { and, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import { db, schema } from '@/db';
import { pesos } from '@/lib/formato';
import { requerirPermiso } from '@/lib/usuario';
import { Aviso, Encabezado, Vacio } from '@/components/ui';
import { FormProducto } from './formulario';

export const metadata = { title: 'Catálogo' };

export default async function ProductosPage({ searchParams }: { searchParams: Promise<{ q?: string; inactivos?: string; creado?: string }> }) {
  await requerirPermiso('catalogo');
  const sp = await searchParams;
  const { productos: p, existencias: e } = schema;
  const conds: (SQL | undefined)[] = [sp.inactivos ? undefined : eq(p.activo, true)];
  if (sp.q?.trim()) conds.push(or(ilike(p.nombre, `%${sp.q.trim()}%`), ilike(p.codigo, `%${sp.q.trim()}%`), ilike(p.categoria, `%${sp.q.trim()}%`)));
  const filas = await db
    .select({
      id: p.id, codigo: p.codigo, nombre: p.nombre, unidad: p.unidad, categoria: p.categoria, precio: p.precioVenta, iva: p.ivaPct, activo: p.activo, controlaStock: p.controlaStock,
      existencias: sql<number>`COALESCE((SELECT SUM(${e.cantidad}) FROM ${e} WHERE ${e.productoId} = ${p.id}), 0)::float`,
    })
    .from(p)
    .where(and(...conds))
    .orderBy(p.nombre)
    .limit(500);
  return (
    <>
      <Encabezado titulo="Catálogo de productos" sub="Un solo catálogo para todos los almacenes; cada almacén tiene sus existencias y costo." />
      {sp.creado && <div className="mb-4"><Aviso tipo="ok">Producto creado. Para que tenga existencias registra una entrada de mercancía.</Aviso></div>}
      <details className="tarjeta mb-5 p-4" open={!filas.length}>
        <summary className="cursor-pointer font-medium">+ Nuevo producto</summary>
        <div className="mt-4"><FormProducto /></div>
      </details>
      <div className="tarjeta">
        <form className="flex items-end gap-2 border-b border-slate-200 p-3">
          <input name="q" defaultValue={sp.q} className="input max-w-xs" placeholder="Buscar nombre, código o categoría" />
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="inactivos" defaultChecked={!!sp.inactivos} /> Ver inactivos</label>
          <button className="btn">Buscar</button>
        </form>
        <div className="overflow-x-auto">
          <table className="tabla">
            <thead><tr><th>Código</th><th>Nombre</th><th>Categoría</th><th>Unidad</th><th className="num">Precio</th><th className="num">IVA</th><th className="num">Existencias (todos)</th></tr></thead>
            <tbody>
              {filas.map((f) => (
                <tr key={f.id} className={`hover:bg-slate-50 ${f.activo ? '' : 'text-slate-400 line-through'}`}>
                  <td className="font-mono text-xs">{f.codigo}</td>
                  <td><Link href={`/productos/${f.id}`} className="text-marca-600 hover:underline">{f.nombre}</Link></td>
                  <td className="text-slate-500">{f.categoria}</td>
                  <td>{f.unidad}</td>
                  <td className="num">{pesos(f.precio)}</td>
                  <td className="num">{f.iva}%</td>
                  <td className="num">{f.controlaStock ? f.existencias.toLocaleString('es-CO') : <span className="text-xs text-slate-400">servicio</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!filas.length && <Vacio>No hay productos.</Vacio>}
        </div>
      </div>
    </>
  );
}
