/* Pruebas de cuentas por pagar y del costo promedio al anular compras.
   BORRAN la base que se les dé: usar solo una vacía y desechable.
     DATABASE_URL_PRUEBA=postgres://… npm test */
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

if (!process.env.DATABASE_URL_PRUEBA) throw new Error('Falta DATABASE_URL_PRUEBA (una base desechable: las pruebas la borran).');
if (!/prueba/i.test(new URL(process.env.DATABASE_URL_PRUEBA).pathname)) throw new Error('Por seguridad, el nombre de esa base tiene que contener «prueba».');
process.env.DATABASE_URL = process.env.DATABASE_URL_PRUEBA;
const pool = require('../src/db/pool');
const kardex = require('../src/lib/kardex');
const compras = require('../src/lib/compras');
const pp = require('../src/lib/porpagar');
const { resumenCajas } = require('../src/lib/cajas');
const { hoyISO } = require('../src/lib/fecha');
const { sumarDias } = require('../src/lib/historial');

const hoy = hoyISO();
let alm, prod, prov, n;

before(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  const esquema = fs.readFileSync(path.join(__dirname, '../src/db/schema.sql'), 'utf8');
  await pool.query(esquema);
  await pool.query(esquema); // cada despliegue la vuelve a correr
});
after(() => pool.end());
beforeEach(async () => {
  await pool.query('TRUNCATE almacenes, proveedores, pagos_proveedor, bitacora RESTART IDENTITY CASCADE');
  alm = (await pool.query("INSERT INTO almacenes (nombre) VALUES ('Uno') RETURNING id")).rows[0].id;
  prod = (await pool.query("INSERT INTO productos (almacen_id, nombre, precio_costo, existencias) VALUES ($1,'Tubo',100,10) RETURNING id", [alm])).rows[0].id;
  prov = await compras.crearProveedor(pool, { nombre: 'Plásticos' });
  n = 0;
});

const comprar = (o = {}) =>
  kardex.registrarMovimiento(pool, {
    almacenId: alm,
    tipo: 'entrada',
    motivo: kardex.MOTIVO_COMPRA,
    lineas: [{ producto_id: prod, cantidad: o.cantidad || 10, costo_unit: o.costo === undefined ? 200 : o.costo }],
    compra: { proveedorId: prov.id, factura: o.factura || `F-${++n}`, condiciones: o.sin ? null : pp.leerCondiciones({ forma: 'credito', vence: sumarDias(hoy, 30), total: 2380, ...o.cond }) },
    confirmado: o.confirmado,
  });
const pagar = (valor, o = {}) => pp.registrarPago(pool, { proveedorId: prov.id, valor, metodo: 'Transferencia', fecha: hoy, ...o });
const anular = (id) => kardex.anularDocumento(pool, { docId: id, almacenIds: [alm] });
const producto = async () => (await pool.query('SELECT precio_costo::float8 AS costo, existencias::float8 AS hay FROM productos WHERE id = $1', [prod])).rows[0];
const saldo = async () => (await pp.resumen(pool)).total;

test('la deuda es el total de la factura y baja con los pagos', async () => {
  const c = await comprar();
  assert.equal(await saldo(), 2380);
  await pagar(1000, { docId: c.id });
  assert.equal(await saldo(), 1380);
  await assert.rejects(pagar(1380.01, { docId: c.id }), /mayor que el saldo/);
  await pagar(1380, { docId: c.id });
  assert.equal((await pp.facturas(pool))[0].estado, 'pagada');
  await assert.rejects(pagar(1, { docId: c.id }), /no tiene saldo/);
});

test('un pago repartido cubre primero la que vence antes, y anularlo devuelve la deuda', async () => {
  const tarde = await comprar({ cond: { vence: sumarDias(hoy, 20), total: 500 } });
  const pronto = await comprar({ cond: { vence: sumarDias(hoy, 2), total: 300 } });
  const p = await pagar(400);
  const f = Object.fromEntries((await pp.facturas(pool)).map((x) => [x.id, x.saldo]));
  assert.deepEqual([f[pronto.id], f[tarde.id]], [0, 400]);
  await pp.anularPago(pool, { pagoId: p.id });
  assert.equal(await saldo(), 800);
  await assert.rejects(pp.anularPago(pool, { pagoId: p.id }), /ya anulado/);
});

test('dos pagos al mismo tiempo no pasan el saldo', async () => {
  const c = await comprar({ cond: { total: 1000 } });
  const r = await Promise.allSettled([1, 2, 3].map(() => pagar(600, { docId: c.id })));
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(await saldo(), 400);
});

test('estados por vencimiento y compras sin total o por definir', async () => {
  const ids = [];
  for (const cond of [{ vence: sumarDias(hoy, -1) }, { vence: hoy }, { vence: sumarDias(hoy, 8) }, { total: '' }]) ids.push((await comprar({ cond })).id);
  ids.push((await comprar({ sin: true })).id);
  await comprar({ cond: { forma: 'contado' } });
  const e = Object.fromEntries((await pp.facturas(pool)).map((f) => [f.id, f.estado]));
  assert.deepEqual(ids.map((i) => e[i]), ['vencida', 'semana', 'al_dia', 'sin_valor', 'por_definir']);
  assert.equal(Object.keys(e).length, 5);
  const r = await pp.resumen(pool);
  assert.deepEqual([r.total, r.vencidas, r.vencenSemana, r.sinValor, r.porDefinir], [7140, 1, 1, 1, 1]);
});

test('una compra anterior no es deuda hasta marcarla a crédito', async () => {
  const c = await comprar({ sin: true });
  await pool.query('UPDATE inventario_docs SET forma_compra = NULL WHERE id = $1', [c.id]);
  assert.equal((await pp.facturas(pool)).length, 0);
  await pp.ponerCondiciones(pool, { docId: c.id, forma: 'credito', vence: hoy, total: 900 });
  assert.equal(await saldo(), 900);
});

test('con pagos no se puede bajar el total, pasar a contado ni anular la compra', async () => {
  const c = await comprar();
  const p = await pagar(1000);
  const poner = (o) => pp.ponerCondiciones(pool, { docId: c.id, forma: 'credito', vence: hoy, total: 2380, ...o });
  await assert.rejects(poner({ total: 999 }), /menor que lo ya pagado/);
  await assert.rejects(poner({ total: '' }), /menor que lo ya pagado/);
  await assert.rejects(poner({ forma: 'contado' }), /ya tiene pagos/);
  await assert.rejects(anular(c.id), /tiene pagos/);
  await pp.anularPago(pool, { pagoId: p.id });
  await anular(c.id);
  assert.equal(await saldo(), 0);
  assert.equal((await producto()).hay, 10);
});

test('validaciones', async () => {
  assert.throws(() => pp.leerCondiciones({ forma: 'credito', vence: '' }), /vencimiento/);
  assert.throws(() => pp.leerCondiciones({ forma: 'credito', vence: '2026-02-31' }), /vencimiento/);
  assert.throws(() => pp.leerCondiciones({ forma: 'contado', total: '-5' }), /mayor que cero/);
  await comprar();
  await assert.rejects(pagar(0), /valor/);
  await assert.rejects(pagar('abc'), /valor/);
  await assert.rejects(pagar(5, { metodo: 'x' }), /cómo se pagó/);
  await assert.rejects(pagar(5, { fecha: sumarDias(hoy, 1) }), /futura/);
});

test('avisa si la factura del proveedor ya está registrada', async () => {
  const c = await comprar({ factura: 'FE-1' });
  await assert.rejects(comprar({ factura: ' fe-1 ' }), (e) => e.aviso === true && /ya está registrada/.test(e.message));
  assert.equal((await producto()).hay, 20);
  await comprar({ factura: 'FE-1', confirmado: true });
  assert.equal((await producto()).hay, 30);
  await anular(c.id);
});

test('anular una compra devuelve el costo promedio, aunque ya se haya vendido', async () => {
  const c = await comprar();
  assert.equal((await producto()).costo, 150);
  await pool.query('UPDATE productos SET existencias = existencias - 5 WHERE id = $1', [prod]);
  assert.deepEqual((await anular(c.id)).costosPorRevisar, []);
  assert.deepEqual(await producto(), { costo: 100, hay: 5 });
});

test('lo mismo cuando los costos se pusieron después', async () => {
  const c = await comprar({ costo: '' });
  assert.equal((await producto()).costo, 100);
  const { lineas } = await compras.cargarCompra(pool, c.id);
  await compras.ponerCostos(pool, { docId: c.id, costos: { [lineas[0].id]: 200 } });
  assert.equal((await producto()).costo, 150);
  await anular(c.id);
  assert.equal((await producto()).costo, 100);
});

test('si el costo cambió después, no lo toca y avisa', async () => {
  const a = await comprar();
  const b = await comprar({ costo: 150 }); // queda igual en 150: el valor solo no basta para saberlo
  assert.deepEqual((await anular(a.id)).costosPorRevisar, ['Tubo']);
  assert.equal((await producto()).costo, 150);
  await anular(b.id);
  const c = await comprar();
  await pool.query('UPDATE productos SET precio_costo = 777 WHERE id = $1', [prod]);
  assert.deepEqual((await anular(c.id)).costosPorRevisar, ['Tubo']);
  assert.equal((await producto()).costo, 777);
});

test('anuladas de la última a la primera, el costo vuelve al inicial', async () => {
  const a = await comprar();
  const b = await comprar({ costo: 300 });
  await anular(b.id);
  assert.equal((await producto()).costo, 150);
  await anular(a.id);
  assert.equal((await producto()).costo, 100);
});

test('los pagos a proveedores no cambian las cajas', async () => {
  await comprar();
  const antes = await resumenCajas(pool, { desde: hoy, hasta: hoy });
  await pagar(1000, { metodo: 'Efectivo' });
  assert.deepEqual((await resumenCajas(pool, { desde: hoy, hasta: hoy })).totales, antes.totales);
});
