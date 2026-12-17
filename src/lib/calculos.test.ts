import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calcularLinea, sumarTotales } from './calculos';

test('línea con IVA 19 %', () => {
  const l = calcularLinea({ cantidad: 2, precioUnit: 48000, descuentoPct: 0, ivaPct: 19 });
  assert.deepEqual([l.subtotal, l.descuento, l.iva, l.total], [96000, 0, 18240, 114240]);
});

test('descuento antes del IVA', () => {
  const l = calcularLinea({ cantidad: 1, precioUnit: 9000, descuentoPct: 10, ivaPct: 19 });
  assert.deepEqual([l.subtotal, l.descuento, l.iva, l.total], [9000, 900, 1539, 9639]);
});

test('valores fuera de rango se corrigen', () => {
  const l = calcularLinea({ cantidad: -3, precioUnit: 100, descuentoPct: 150, ivaPct: 19 });
  assert.equal(l.total, 0);
});

test('totales del documento', () => {
  const t = sumarTotales([
    calcularLinea({ cantidad: 2, precioUnit: 48000, descuentoPct: 0, ivaPct: 19 }),
    calcularLinea({ cantidad: 1, precioUnit: 32000, descuentoPct: 0, ivaPct: 0 }),
  ]);
  assert.deepEqual(t, { subtotal: 128000, descuento: 0, iva: 18240, total: 146240 });
});
