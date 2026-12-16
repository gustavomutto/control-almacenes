import Link from 'next/link';
import { Plus } from 'lucide-react';
import { and, desc, eq, type SQL } from 'drizzle-orm';
import { db, schema } from '@/db';
import { entreFechas, rango } from '@/lib/fechas-filtro';
import { fechaHora, pesos, sumarDias } from '@/lib/formato';
import { almacenesPermitidos, filtroAlmacenes, requerirPermiso } from '@/lib/usuario';
import { Encabezado, Vacio } from '@/components/ui';

export const metadata = { title: 'Entradas de mercancía' };

export default async function EntradasPage({ searchParams }: { searchParams: Promise<{ desde?: string; hasta?: string }> }) {
  const u = await requerirPermiso('entradas');
  const sp = await searchParams;
  const base = rango(sp.desde, sp.hasta);
  const desde = sp.desde ? base.desde : sumarDias(base.hasta, -30);
  const { entradas: en, almacenes, usuarios } = schema;
  const conds: (SQL | undefined)[] = [filtroAlmacenes(en.almacenId, await almacenesPermitidos(u)), entreFechas(en.creadoEn, desde, base.hasta)];
  const filas = await db
    .select({ e: en, almacen: almacenes.nombre, usuario: usuarios.nombre })
    .from(en)
    .innerJoin(almacenes, eq(almacenes.id, en.almacenId))
    .leftJoin(usuarios, eq(usuarios.id, en.usuarioId))
    .where(and(...conds))
    .orderBy(desc(en.id))
    .limit(200);
  return (
    <>
      <Encabezado titulo="Entradas de mercancía" sub={`Del ${desde} al ${base.hasta}`}>
        <Link href="/entradas/nueva" className="btn-primario"><Plus /> Nueva entrada</Link>
      </Encabezado>
      <div className="tarjeta">
        <form className="flex items-end gap-2 border-b border-slate-200 p-3">
          <div><label className="etiqueta">Desde</label><input type="date" name="desde" defaultValue={desde} className="input" /></div>
          <div><label className="etiqueta">Hasta</label><input type="date" name="hasta" defaultValue={base.hasta} className="input" /></div>
          <button className="btn">Filtrar</button>
        </form>
        <table className="tabla">
          <thead><tr><th>N°</th><th>Fecha</th><th>Almacén</th><th>Proveedor</th><th>Documento</th><th>Registró</th><th className="num">Total a costo</th></tr></thead>
          <tbody>
            {filas.map(({ e, almacen, usuario }) => (
              <tr key={e.id} className="hover:bg-slate-50">
                <td><Link href={`/entradas/${e.id}`} className="font-medium enlace">ENT-{e.numero}</Link></td>
                <td>{fechaHora(e.creadoEn)}</td>
                <td>{almacen}</td>
                <td>{e.proveedor}</td>
                <td>{e.documentoProveedor}</td>
                <td className="text-slate-500">{usuario}</td>
                <td className="num">{pesos(e.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!filas.length && <Vacio>No hay entradas en estas fechas.</Vacio>}
      </div>
    </>
  );
}
