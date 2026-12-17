import { and, desc, eq, type SQL } from 'drizzle-orm';
import { db, schema } from '@/db';
import { entreFechas, rango } from '@/lib/fechas-filtro';
import { fechaHora, pesos, sumarDias } from '@/lib/formato';
import { HORA_CIERRE, horaTexto } from '@/lib/horario';
import { almacenesPermitidos, filtroAlmacenes, requerirPermiso } from '@/lib/usuario';
import { Encabezado, Estado, Etiqueta, Vacio } from '@/components/ui';
import { cerrarCajasVencidas, resumenTurno } from '@/lib/caja';

export const metadata = { title: 'Cierres de caja' };

export default async function CierresCaja({ searchParams }: { searchParams: Promise<{ desde?: string; hasta?: string }> }) {
  const u = await requerirPermiso('ventas');
  const sp = await searchParams;
  await cerrarCajasVencidas();
  const base = rango(sp.desde, sp.hasta);
  const desde = sp.desde ? base.desde : sumarDias(base.hasta, -7);
  const { turnosCaja: t, cajas, almacenes, usuarios } = schema;
  const conds: (SQL | undefined)[] = [filtroAlmacenes(cajas.almacenId, await almacenesPermitidos(u)), entreFechas(t.abiertoEn, desde, base.hasta)];
  const filas = await db
    .select({ t, caja: cajas.nombre, almacen: almacenes.nombre, cajero: usuarios.nombre })
    .from(t)
    .innerJoin(cajas, eq(cajas.id, t.cajaId))
    .innerJoin(almacenes, eq(almacenes.id, cajas.almacenId))
    .innerJoin(usuarios, eq(usuarios.id, t.usuarioId))
    .where(and(...conds))
    .orderBy(desc(t.id))
    .limit(200);
  const resumenes = await Promise.all(filas.map((f) => resumenTurno(f.t.id)));

  return (
    <>
      <Encabezado titulo="Cierres de caja" sub={`Turnos abiertos del ${desde} al ${base.hasta} · las cajas se cierran solas a las ${horaTexto(HORA_CIERRE)}`}>
        <form className="flex items-end gap-2">
          <input type="date" name="desde" defaultValue={desde} className="input" />
          <input type="date" name="hasta" defaultValue={base.hasta} className="input" />
          <button className="btn">Ver</button>
        </form>
      </Encabezado>
      <div className="tarjeta overflow-x-auto">
        <table className="tabla">
          <thead>
            <tr><th>Almacén · caja</th><th>Cajero</th><th>Abrió</th><th>Cerró</th><th className="num">Ventas</th><th className="num">Efectivo</th><th className="num">Tarjeta + transf.</th><th className="num">Esperado</th><th className="num">Contado</th><th className="num">Diferencia</th></tr>
          </thead>
          <tbody>
            {filas.map((f, i) => {
              const r = resumenes[i];
              const dif = f.t.diferencia;
              return (
                <tr key={f.t.id}>
                  <td className="whitespace-nowrap"><span className="font-medium text-slate-900">{f.almacen}</span> · {f.caja}</td>
                  <td className="whitespace-nowrap">{f.cajero}</td>
                  <td className="whitespace-nowrap">{fechaHora(f.t.abiertoEn)}</td>
                  <td className="whitespace-nowrap">
                    {f.t.cerradoEn ? fechaHora(f.t.cerradoEn) : <Estado valor="ABIERTA" />}
                    {f.t.cierreAutomatico && <span className="ml-2"><Etiqueta>Automático</Etiqueta></span>}
                  </td>
                  <td className="num">{pesos(r.total)}</td>
                  <td className="num">{pesos(r.porMetodo.EFECTIVO)}</td>
                  <td className="num">{pesos(r.porMetodo.TARJETA + r.porMetodo.TRANSFERENCIA)}</td>
                  <td className="num">{f.t.efectivoEsperado != null ? pesos(f.t.efectivoEsperado) : pesos(f.t.baseInicial + r.porMetodo.EFECTIVO)}</td>
                  <td className="num">{f.t.efectivoContado != null ? pesos(f.t.efectivoContado) : f.t.cerradoEn ? <span className="text-xs text-amber-600">Sin contar</span> : '—'}</td>
                  <td className={`num font-medium ${dif == null ? '' : dif === 0 ? 'text-emerald-700' : dif < 0 ? 'text-red-600' : 'text-amber-600'}`}>
                    {dif == null ? '—' : dif === 0 ? 'Cuadra' : `${dif > 0 ? 'Sobra' : 'Falta'} ${pesos(Math.abs(dif))}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!filas.length && <Vacio>No hay turnos en estas fechas.</Vacio>}
      </div>
    </>
  );
}
