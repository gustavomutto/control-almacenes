import Link from 'next/link';
import { notFound } from 'next/navigation';
import { and, eq } from 'drizzle-orm';
import { History } from 'lucide-react';
import { db, schema } from '@/db';
import { pesos } from '@/lib/formato';
import { requerirPermiso } from '@/lib/usuario';
import { Aviso, Encabezado, Estado, Etiqueta, Vacio } from '@/components/ui';
import { FormProducto } from '../formulario';
import { GrillaInventario } from '../grilla-inventario';

export default async function ProductoDetalle({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ nuevo?: string }> }) {
  await requerirPermiso('catalogo');
  const { id } = await params;
  const { nuevo } = await searchParams;
  const p = await db.query.productos.findFirst({ where: (x, { eq }) => eq(x.id, Number(id)) });
  if (!p) notFound();
  const { existencias: e, almacenes: a, regiones: r } = schema;
  const categorias = await db.select().from(schema.categorias).orderBy(schema.categorias.nombre);
  const categoria = categorias.find((c) => c.id === p.categoriaId)?.nombre;
  const filas = await db
    .select({ almacenId: a.id, almacen: a.nombre, region: r.nombre, cantidad: e.cantidad, costo: e.costoPromedio, precio: e.precioVenta, minimo: e.stockMinimo })
    .from(a)
    .innerJoin(r, eq(r.id, a.regionId))
    .leftJoin(e, and(eq(e.almacenId, a.id), eq(e.productoId, p.id)))
    .where(eq(a.activo, true))
    .orderBy(r.nombre, a.nombre);
  const grilla = filas.map((f) => ({ ...f, cantidad: f.cantidad ?? 0, costo: f.costo ?? 0, minimo: f.minimo ?? 0 }));

  return (
    <>
      <Encabezado
        volver={{ href: '/productos', texto: 'Catálogo' }}
        titulo={p.nombre}
        sub={<span className="inline-flex flex-wrap items-center gap-2"><span className="font-mono">{p.codigo}</span><Etiqueta>{p.unidad}</Etiqueta>{categoria ? <Etiqueta tono="marca">{categoria}</Etiqueta> : <Etiqueta>Sin categoría</Etiqueta>}<Estado valor={p.activo ? 'ACTIVO' : 'INACTIVO'} /></span>}
      >
        <span className="text-sm text-slate-500">Precio general <span className="font-semibold text-slate-900 tabular-nums">{pesos(p.precioVenta)}</span> + IVA {p.ivaPct} %</span>
      </Encabezado>

      {nuevo && <div className="mb-5"><Aviso tipo="ok">Producto creado. Ahora escribe la cantidad y el costo que tiene cada almacén y guarda.</Aviso></div>}

      <div className="tarjeta mb-6 overflow-hidden">
        <div className="tarjeta-cabeza">
          <div>
            <div className="tarjeta-titulo">Inventario por almacén</div>
            <div className="text-xs text-slate-500">Un solo producto para todos; cada almacén con su cantidad, costo y precio</div>
          </div>
          {filas[0] && <Link href={`/inventario/${p.id}?almacen=${filas[0].almacenId}`} className="btn btn-chico"><History /> Kardex</Link>}
        </div>
        {grilla.length ? (
          <GrillaInventario productoId={p.id} precioGeneral={p.precioVenta} filas={grilla} controlaStock={p.controlaStock} />
        ) : (
          <Vacio accion={<Link href="/admin/almacenes" className="btn-primario">Crear almacenes</Link>}>Todavía no hay almacenes.</Vacio>
        )}
      </div>

      <div className="tarjeta">
        <div className="tarjeta-cabeza"><div className="tarjeta-titulo">Datos del producto</div></div>
        <div className="p-5"><FormProducto producto={p} categorias={categorias} /></div>
      </div>
    </>
  );
}
