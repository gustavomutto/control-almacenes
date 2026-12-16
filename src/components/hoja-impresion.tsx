import { cant, pesos } from '@/lib/formato';
import { BotonImprimir } from './impresion';

type Props = {
  titulo: string;
  numero: string;
  fecha: string;
  almacen: { nombre: string; nit: string; direccion: string; telefono: string; piePagina: string };
  cliente: { nombre: string; tipoDocumento: string; documento: string; telefono?: string; direccion?: string };
  items: { id: number; descripcion: string; cantidad: number; precioUnit: number; descuentoPct: number; ivaPct: number; total: number }[];
  totales: { subtotal: number; descuento: number; iva: number; total: number };
  extra?: [string, string][];
  pagos?: [string, number][];
  notas?: string;
  sello?: string;
  ticket?: boolean;
};

/** Hoja imprimible. Formato carta por defecto; `ticket` para impresoras térmicas de 80 mm. */
export function HojaImpresion(p: Props) {
  return (
    <div className="min-h-screen bg-slate-100 py-6 print:bg-white print:py-0">
      <BotonImprimir />
      <div className={`relative mx-auto bg-white text-slate-900 shadow print:shadow-none ${p.ticket ? 'w-[80mm] p-3 text-[11px]' : 'max-w-[800px] p-10 text-sm'}`}>
        {p.sello && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="rotate-[-20deg] rounded-xl border-4 border-red-500 px-6 py-2 text-5xl font-bold text-red-500 opacity-40">{p.sello}</span>
          </div>
        )}
        <header className={`flex ${p.ticket ? 'flex-col items-center text-center' : 'items-start justify-between'} gap-2 border-b pb-3`}>
          <div>
            <div className="text-lg font-bold">{p.almacen.nombre}</div>
            {p.almacen.nit && <div>NIT {p.almacen.nit}</div>}
            {p.almacen.direccion && <div>{p.almacen.direccion}</div>}
            {p.almacen.telefono && <div>Tel. {p.almacen.telefono}</div>}
          </div>
          <div className={p.ticket ? '' : 'text-right'}>
            <div className="text-base font-semibold uppercase">{p.titulo}</div>
            <div className="text-lg font-bold">{p.numero}</div>
            <div>{p.fecha}</div>
            {p.extra?.map(([k, v]) => <div key={k}>{k}: {v}</div>)}
          </div>
        </header>
        <section className="border-b py-2">
          <div><b>Cliente:</b> {p.cliente.nombre}</div>
          <div>{p.cliente.tipoDocumento} {p.cliente.documento}{p.cliente.telefono ? ` · Tel. ${p.cliente.telefono}` : ''}</div>
          {p.cliente.direccion && <div>{p.cliente.direccion}</div>}
        </section>
        <table className="my-2 w-full">
          <thead>
            <tr className="border-b text-left">
              <th className="py-1">Descripción</th>
              <th className="py-1 text-right">Cant.</th>
              {!p.ticket && <th className="py-1 text-right">Precio</th>}
              {!p.ticket && <th className="py-1 text-right">IVA</th>}
              <th className="py-1 text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {p.items.map((i) => (
              <tr key={i.id} className="border-b border-dashed border-slate-200 align-top">
                <td className="py-1">
                  {i.descripcion}
                  {p.ticket && <div className="text-[10px] text-slate-500">{pesos(i.precioUnit)} c/u</div>}
                  {i.descuentoPct > 0 && <div className="text-[10px] text-slate-500">Desc. {i.descuentoPct}%</div>}
                </td>
                <td className="py-1 text-right tabular-nums">{cant(i.cantidad)}</td>
                {!p.ticket && <td className="py-1 text-right tabular-nums">{pesos(i.precioUnit)}</td>}
                {!p.ticket && <td className="py-1 text-right tabular-nums">{i.ivaPct}%</td>}
                <td className="py-1 text-right tabular-nums">{pesos(i.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex justify-end">
          <dl className={p.ticket ? 'w-full' : 'w-64'}>
            <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular-nums">{pesos(p.totales.subtotal)}</dd></div>
            {p.totales.descuento > 0 && <div className="flex justify-between"><dt>Descuento</dt><dd className="tabular-nums">− {pesos(p.totales.descuento)}</dd></div>}
            <div className="flex justify-between"><dt>IVA</dt><dd className="tabular-nums">{pesos(p.totales.iva)}</dd></div>
            <div className="mt-1 flex justify-between border-t pt-1 text-base font-bold"><dt>TOTAL</dt><dd className="tabular-nums">{pesos(p.totales.total)}</dd></div>
            {p.pagos?.map(([k, v]) => <div key={k} className="flex justify-between text-slate-600"><dt>{k}</dt><dd className="tabular-nums">{pesos(v)}</dd></div>)}
          </dl>
        </div>
        {p.notas && <p className="mt-3 border-t pt-2">{p.notas}</p>}
        {p.almacen.piePagina && <p className="mt-4 text-center text-xs text-slate-500">{p.almacen.piePagina}</p>}
      </div>
    </div>
  );
}
