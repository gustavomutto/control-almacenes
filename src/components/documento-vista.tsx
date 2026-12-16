import { cant, pct, pesos } from '@/lib/formato';

type Item = {
  id: number;
  descripcion: string;
  cantidad: number;
  precioUnit: number;
  descuentoPct: number;
  ivaPct: number;
  total: number;
  costoUnit?: number;
};

/** Tabla de productos y totales de una factura o cotización (pantalla e impresión). */
export function DocumentoVista({
  items,
  totales,
  verCosto = false,
  compacto = false,
}: {
  items: Item[];
  totales: { subtotal: number; descuento: number; iva: number; total: number };
  verCosto?: boolean;
  compacto?: boolean;
}) {
  const hayDescuento = items.some((i) => i.descuentoPct > 0);
  const costo = items.reduce((s, i) => s + Math.round((i.costoUnit ?? 0) * i.cantidad), 0);
  const baseVenta = totales.subtotal - totales.descuento;
  return (
    <div>
      <table className={`tabla ${compacto ? 'text-xs' : ''}`}>
        <thead>
          <tr>
            <th>Descripción</th>
            <th className="num">Cant.</th>
            <th className="num">Precio</th>
            {hayDescuento && <th className="num">Desc.</th>}
            <th className="num">IVA</th>
            {verCosto && <th className="num">Costo u.</th>}
            <th className="num">Total</th>
          </tr>
        </thead>
        <tbody>
          {items.map((i) => (
            <tr key={i.id}>
              <td>{i.descripcion}</td>
              <td className="num">{cant(i.cantidad)}</td>
              <td className="num">{pesos(i.precioUnit)}</td>
              {hayDescuento && <td className="num">{i.descuentoPct ? pct(i.descuentoPct) : ''}</td>}
              <td className="num">{pct(i.ivaPct)}</td>
              {verCosto && <td className="num text-slate-500">{pesos(i.costoUnit)}</td>}
              <td className="num font-medium">{pesos(i.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex justify-end p-3">
        <dl className="w-64 space-y-1 text-sm">
          <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular-nums">{pesos(totales.subtotal)}</dd></div>
          {totales.descuento > 0 && <div className="flex justify-between"><dt>Descuento</dt><dd className="tabular-nums">− {pesos(totales.descuento)}</dd></div>}
          <div className="flex justify-between"><dt>IVA</dt><dd className="tabular-nums">{pesos(totales.iva)}</dd></div>
          <div className="flex justify-between border-t pt-1 text-base font-semibold"><dt>Total</dt><dd className="tabular-nums">{pesos(totales.total)}</dd></div>
          {verCosto && (
            <>
              <div className="flex justify-between pt-2 text-slate-500"><dt>Costo</dt><dd className="tabular-nums">{pesos(costo)}</dd></div>
              <div className="flex justify-between font-medium text-emerald-700">
                <dt>Utilidad (sin IVA)</dt>
                <dd className="tabular-nums">{pesos(baseVenta - costo)} {baseVenta > 0 && <span className="text-xs">({Math.round(((baseVenta - costo) / baseVenta) * 100)}%)</span>}</dd>
              </div>
            </>
          )}
        </dl>
      </div>
    </div>
  );
}
