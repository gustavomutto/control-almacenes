import Link from 'next/link';
import { desc, ilike, or } from 'drizzle-orm';
import { db, schema } from '@/db';
import { requerirUsuario } from '@/lib/usuario';
import { Encabezado, Vacio } from '@/components/ui';
import { NuevoCliente } from './nuevo';

export const metadata = { title: 'Clientes' };

export default async function ClientesPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requerirUsuario();
  const { q } = await searchParams;
  const c = schema.clientes;
  const filas = await db
    .select()
    .from(c)
    .where(q?.trim() ? or(ilike(c.nombre, `%${q.trim()}%`), ilike(c.documento, `${q.trim()}%`), ilike(c.telefono, `%${q.trim()}%`)) : undefined)
    .orderBy(desc(c.id))
    .limit(200);
  return (
    <>
      <Encabezado titulo="Clientes" sub="Los clientes son compartidos por todos los almacenes." />
      <details className="tarjeta mb-5 p-4">
        <summary className="cursor-pointer font-medium">+ Nuevo cliente</summary>
        <div className="mt-4"><NuevoCliente /></div>
      </details>
      <div className="tarjeta">
        <form className="flex gap-2 border-b border-slate-200 p-3">
          <input name="q" defaultValue={q} className="input max-w-sm" placeholder="Nombre, documento o teléfono" />
          <button className="btn">Buscar</button>
        </form>
        <table className="tabla">
          <thead><tr><th>Documento</th><th>Nombre</th><th>Teléfono</th><th>Correo</th></tr></thead>
          <tbody>
            {filas.map((x) => (
              <tr key={x.id} className="hover:bg-slate-50">
                <td className="whitespace-nowrap">{x.tipoDocumento} {x.documento}</td>
                <td><Link href={`/clientes/${x.id}`} className="text-marca-600 hover:underline">{x.nombre}</Link></td>
                <td>{x.telefono}</td>
                <td>{x.email}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!filas.length && <Vacio>No hay clientes.</Vacio>}
      </div>
    </>
  );
}
