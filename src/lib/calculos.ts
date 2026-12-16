/**
 * Cálculo de líneas y totales. Lo usan la pantalla (para mostrar) y el servidor (para guardar):
 * el servidor siempre recalcula, nunca confía en los totales que manda el navegador.
 *
 * Por línea:  bruto = cantidad × precio
 *             descuento = bruto × descuento% ;  base = bruto − descuento
 *             iva = base × iva% ;               total = base + iva
 * Todo se redondea a pesos enteros en cada línea.
 */
export type LineaEntrada = {
  cantidad: number;
  precioUnit: number;
  descuentoPct: number;
  ivaPct: number;
};

export type LineaCalculada = LineaEntrada & {
  subtotal: number;
  descuento: number;
  iva: number;
  total: number;
};

export type Totales = { subtotal: number; descuento: number; iva: number; total: number };

const peso = (v: number) => Math.round(v);

export function calcularLinea(l: LineaEntrada): LineaCalculada {
  const cantidad = Math.max(0, Number(l.cantidad) || 0);
  const precioUnit = Math.max(0, Number(l.precioUnit) || 0);
  const descuentoPct = Math.min(100, Math.max(0, Number(l.descuentoPct) || 0));
  const ivaPct = Math.min(100, Math.max(0, Number(l.ivaPct) || 0));
  const subtotal = peso(cantidad * precioUnit);
  const descuento = peso((subtotal * descuentoPct) / 100);
  const iva = peso(((subtotal - descuento) * ivaPct) / 100);
  return { cantidad, precioUnit, descuentoPct, ivaPct, subtotal, descuento, iva, total: subtotal - descuento + iva };
}

export function sumarTotales(lineas: LineaCalculada[]): Totales {
  return lineas.reduce<Totales>(
    (t, l) => ({
      subtotal: t.subtotal + l.subtotal,
      descuento: t.descuento + l.descuento,
      iva: t.iva + l.iva,
      total: t.total + l.total,
    }),
    { subtotal: 0, descuento: 0, iva: 0, total: 0 },
  );
}
