import { db, schema } from '@/db';
import { requerirPermiso } from '@/lib/usuario';
import { Encabezado } from '@/components/ui';
import { FormProducto } from '../formulario';

export const metadata = { title: 'Nuevo producto' };

export default async function NuevoProducto() {
  await requerirPermiso('catalogo');
  const categorias = await db.select().from(schema.categorias).orderBy(schema.categorias.nombre);
  return (
    <>
      <Encabezado volver={{ href: '/productos', texto: 'Catálogo' }} titulo="Nuevo producto" sub="Se crea una sola vez para todos los almacenes. Después cargas la cantidad y el costo de cada uno." />
      <div className="tarjeta max-w-4xl p-6"><FormProducto categorias={categorias} /></div>
    </>
  );
}
