import { db } from '@/db';
import { catalogoAlmacen } from '@/lib/documentos';
import { listaAlmacenes, puedeVerAlmacen, requerirPermiso } from '@/lib/usuario';
import { EditorDocumento } from '@/components/editor-documento';
import { Encabezado } from '@/components/ui';

export const metadata = { title: 'Nueva cotización' };

export default async function NuevaCotizacion({ searchParams }: { searchParams: Promise<{ almacen?: string }> }) {
  const u = await requerirPermiso('cotizar');
  const sp = await searchParams;
  const almacenes = await listaAlmacenes(u);
  const almacenId = u.rol === 'CAJERO' ? u.almacenId : Number(sp.almacen) || (almacenes.length === 1 ? almacenes[0].id : null);

  if (!almacenId || !(await puedeVerAlmacen(u, almacenId))) {
    return (
      <>
        <Encabezado titulo="Nueva cotización" sub="¿Desde qué almacén se cotiza? Los precios y existencias son los de ese almacén." />
        <form className="tarjeta flex max-w-md gap-2 p-4">
          <select name="almacen" className="input" required>
            {almacenes.map((a) => <option key={a.id} value={a.id}>{a.region} · {a.nombre}</option>)}
          </select>
          <button className="btn-primario">Seguir</button>
        </form>
      </>
    );
  }

  const almacen = await db.query.almacenes.findFirst({ where: (a, { eq }) => eq(a.id, almacenId) });
  const productos = await catalogoAlmacen(db, almacenId);
  const cf = await db.query.clientes.findFirst({ where: (c, { eq }) => eq(c.documento, '222222222222') });

  return (
    <>
      <Encabezado titulo="Nueva cotización" sub={almacen?.nombre} />
      <EditorDocumento
        modo="cotizacion"
        productos={productos}
        clienteInicial={cf ? { id: cf.id, nombre: cf.nombre, documento: cf.documento, tipoDocumento: cf.tipoDocumento, telefono: cf.telefono } : null}
        almacenId={almacenId}
        diasValidez={almacen?.diasValidezCotizacion}
      />
    </>
  );
}
