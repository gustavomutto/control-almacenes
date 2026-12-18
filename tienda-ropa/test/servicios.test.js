'use strict';
// Prueba de punta a punta de la lógica (sin ventanas): node test/servicios.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { BaseDatos } = require('../src/db');
const { migrar } = require('../src/esquema');
const { crearApi } = require('../src/api');
const { diaLocal } = require('../src/util');

const JPG = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z';

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tienda-'));
  const archivo = path.join(dir, 'tienda.db');
  const db = await BaseDatos.abrir(archivo);
  migrar(db);
  const api = crearApi({ db, carpetaImagenes: path.join(dir, 'imagenes') });
  const ok = async (nombre, datos) => {
    const r = await api.llamar(nombre, datos);
    if (!r.ok) throw new Error(`${nombre}: ${r.error}`);
    return r.datos;
  };
  const falla = async (nombre, datos, patron) => {
    const r = await api.llamar(nombre, datos);
    assert.ok(!r.ok, `${nombre} debía fallar`);
    if (patron) assert.match(r.error, patron);
    return r;
  };
  const hoy = diaLocal();

  // Primer uso y permisos
  assert.strictEqual((await ok('config.publica')).primerUso, true);
  await falla('productos.listar', {}, /sesión/);
  await ok('usuarios.primerUso', { tienda_nombre: 'Moda Valle', nombre: 'Ana', usuario: 'ana', pin: '1234' });
  assert.strictEqual((await ok('config.publica')).tienda_nombre, 'Moda Valle');
  await ok('usuarios.guardar', { nombre: 'Luis', usuario: 'luis', rol: 'vendedor', pin: '5555' });

  // Foto y producto con tallas y colores
  const foto = await ok('imagenes.guardar', { datos: JPG, miniatura: JPG });
  assert.ok(fs.existsSync(path.join(dir, 'imagenes', foto.nombre)));
  await falla('imagenes.guardar', { datos: Buffer.from('hola').toString('base64') }, /no es válida/);
  const cats = await ok('categorias.listar');
  const camisa = await ok('productos.guardar', {
    nombre: 'Camisa Oxford', referencia: 'CAM-01', categoria_id: cats[0].id, precio: 89900, costo: 40000, imagen: foto.nombre,
    variantes: [
      { talla: 'S', color: 'Blanco', stock_inicial: 3 },
      { talla: 'M', color: 'Blanco', stock_inicial: 5 },
      { talla: 'L', color: 'Azul', stock_inicial: 2, precio_propio: 95000 },
    ],
  });
  assert.strictEqual(camisa.stock, 10);
  assert.strictEqual(camisa.variantes.length, 3);
  assert.ok(camisa.variantes.every((v) => v.codigo), 'cada talla recibe código de barras');
  assert.strictEqual(camisa.variantes[2].precio, 95000);
  await falla('productos.guardar', { nombre: 'Otra', referencia: 'cam-01', precio: 1 }, /referencia/);
  const gorra = await ok('productos.guardar', { nombre: 'Gorra plana', precio: 35000, costo: 15000, variantes: [{ talla: '', color: 'Negro', stock_inicial: 4, codigo: '7701234567890' }] });
  const porCodigo = await ok('productos.porCodigo', { codigo: '7701234567890' });
  assert.strictEqual(porCodigo.variante_id, gorra.variantes[0].id);

  // Sin caja no se vende
  const vS = camisa.variantes[0].id; const vM = camisa.variantes[1].id; const vL = camisa.variantes[2].id;
  await falla('ventas.crear', { items: [{ variante_id: vS, cantidad: 1 }], pagos: [{ forma: 'Efectivo', valor: 89900 }] }, /caja está cerrada/);
  await ok('caja.abrir', { base: 100000 });

  // Venta 1: dos camisas, efectivo con cambio
  const v1 = await ok('ventas.crear', {
    items: [{ variante_id: vS, cantidad: 1 }, { variante_id: vL, cantidad: 1 }],
    pagos: [{ forma: 'Efectivo', valor: 200000 }], cliente: { nombre: 'María Pérez', documento: '123', guardar: true },
  });
  assert.strictEqual(v1.total, 89900 + 95000);
  assert.strictEqual(v1.cambio, 200000 - 184900);
  assert.deepStrictEqual(v1.pagos, [{ forma: 'Efectivo', valor: 184900 }]);
  assert.strictEqual(v1.iva, 184900 - Math.round(184900 / 1.19));
  assert.strictEqual(v1.numero_texto, 'FV-1');
  assert.ok(v1.cliente_id);
  assert.strictEqual(v1.costo_total, 80000);

  // No vende más de lo que hay
  await falla('ventas.crear', { items: [{ variante_id: vL, cantidad: 5 }], pagos: [{ forma: 'Efectivo', valor: 999999 }] }, /suficientes/);
  // Pagos con tarjeta no pueden pasarse del total
  await falla('ventas.crear', { items: [{ variante_id: vM, cantidad: 1 }], pagos: [{ forma: 'Nequi', valor: 100000 }] }, /suman más/);
  await falla('ventas.crear', { items: [{ variante_id: vM, cantidad: 1 }], pagos: [{ forma: 'Efectivo', valor: 1000 }] }, /Falta por pagar/);

  // Venta 2: mixto con descuento general
  const v2 = await ok('ventas.crear', {
    items: [{ variante_id: vM, cantidad: 2, descuento: 9900 }, { variante_id: gorra.variantes[0].id, cantidad: 1 }],
    descuento: 5000, pagos: [{ forma: 'Nequi', valor: 100000 }, { forma: 'Efectivo', valor: 100000 }],
  });
  const esperado = 89900 * 2 - 9900 + 35000 - 5000;
  assert.strictEqual(v2.total, esperado);
  assert.strictEqual(v2.numero, 2);

  // Gastos y estado de caja
  await ok('caja.movimiento', { tipo: 'gasto', concepto: 'Bolsas', valor: 12000 });
  let est = await ok('caja.estado');
  const efectivoV2 = esperado - 100000;
  assert.strictEqual(est.resumen.ventasEfectivo, 184900 + efectivoV2);
  assert.strictEqual(est.resumen.efectivoEsperado, 100000 + 184900 + efectivoV2 - 12000);

  // Devolución de la camisa L de la venta 1 (vuelve al inventario y sale de la caja)
  const itemL = v1.items.find((i) => i.variante_id === vL);
  const dev = await ok('ventas.devolver', { venta_id: v1.id, items: [{ venta_item_id: itemL.id, cantidad: 1 }], forma: 'Efectivo', motivo: 'Talla' });
  assert.strictEqual(dev.devoluciones[0].valor, 95000);
  await falla('ventas.devolver', { venta_id: v1.id, items: [{ venta_item_id: itemL.id, cantidad: 1 }] }, /solo se pueden devolver 0/);
  est = await ok('caja.estado');
  assert.strictEqual(est.resumen.efectivoEsperado, 100000 + 184900 + efectivoV2 - 12000 - 95000);
  await falla('ventas.anular', { id: v1.id, motivo: 'x' }, /devoluciones/);

  // Anular la venta 2 devuelve el stock
  await ok('ventas.anular', { id: v2.id, motivo: 'Error al facturar' });
  const camisa2 = await ok('productos.obtener', { id: camisa.id });
  assert.deepStrictEqual(camisa2.variantes.map((v) => v.stock), [2, 5, 2]);

  // Facturas del día
  const dia = await ok('ventas.listar', { desde: hoy, hasta: hoy });
  assert.strictEqual(dia.totales.facturas, 1);
  assert.strictEqual(dia.totales.anuladas, 1);
  assert.strictEqual(dia.totales.neto, 184900 - 95000);
  assert.strictEqual((await ok('ventas.listar', { texto: 'FV-2' })).ventas[0].id, v2.id);

  // Inventario: entrada con costo promedio, ajuste y salida
  await ok('inventario.entrada', { items: [{ variante_id: vM, cantidad: 9, costo: 50000 }], proveedor: 'Textiles SAS' });
  const camisa3 = await ok('productos.obtener', { id: camisa.id });
  // Había 9 unidades a 40.000 y entran 9 a 50.000
  assert.strictEqual(camisa3.costo, 45000);
  await ok('inventario.ajuste', { items: [{ variante_id: vS, contado: 1 }] });
  await ok('inventario.salida', { items: [{ variante_id: vS, cantidad: 1 }], motivo: 'Manchada' });
  const movs = await ok('inventario.movimientos', { desde: hoy, hasta: hoy, variante_id: vS });
  assert.deepStrictEqual(movs.map((m) => m.saldo), [0, 1, 2, 3]);
  assert.strictEqual(movs[2].referencia, 'FV-1', 'el kardex muestra la factura');
  assert.strictEqual(movs[2].producto_referencia, 'CAM-01');

  // Reporte
  const rep = await ok('reportes.resumen', { desde: hoy, hasta: hoy });
  assert.strictEqual(rep.kpi.facturas, 1);
  assert.strictEqual(rep.kpi.ventasNetas, 89900);
  assert.strictEqual(rep.kpi.costo, 40000);
  assert.strictEqual(rep.kpi.ganancia, Math.round(184900 / 1.19) - Math.round(95000 * Math.round(184900 / 1.19) / 184900) - 40000);
  assert.strictEqual(rep.top[0].unidades, 1);

  // Cierre de caja con conteo de billetes
  const esperadoCaja = (await ok('caja.estado')).resumen.efectivoEsperado;
  const cierre = await ok('caja.cerrar', { conteo: { billetes_100000: 1, billetes_50000: 1, billetes_20000: 1, monedas_500: 3 }, nota: 'ok' });
  assert.strictEqual(cierre.caja.efectivo_contado, 171500);
  assert.strictEqual(cierre.caja.diferencia, 171500 - esperadoCaja);
  assert.strictEqual((await ok('caja.estado')).abierta, false);

  // Vendedor: no ve costos ni reportes
  await ok('usuarios.salir');
  await falla('usuarios.entrar', { usuario: 'luis', pin: '0000' }, /incorrectos/);
  await ok('usuarios.entrar', { usuario: 'LUIS', pin: '5555' });
  const vista = await ok('productos.obtener', { id: camisa.id });
  assert.strictEqual(vista.costo, undefined);
  await falla('reportes.resumen', { desde: hoy, hasta: hoy }, /administrador/);
  await falla('productos.guardar', { nombre: 'x', precio: 1 }, /administrador/);
  const factura = await ok('ventas.obtener', { id: v1.id });
  assert.strictEqual(factura.costo_total, undefined);
  await falla('ventas.anular', { id: v1.id, motivo: 'x' });

  // Quitar una talla del producto deja su stock en cero con su movimiento
  await ok('usuarios.salir');
  await ok('usuarios.entrar', { usuario: 'ana', pin: '1234' });
  const sinL = await ok('productos.guardar', { ...camisa3, variantes: camisa3.variantes.filter((v) => v.id !== vL) });
  assert.strictEqual(sinL.variantes.length, 2);
  const revive = await ok('productos.guardar', { ...sinL, variantes: [...sinL.variantes, { talla: 'L', color: 'azul', stock_inicial: 4 }] });
  assert.strictEqual(revive.variantes.find((v) => v.talla === 'L').id, vL, 'la talla vuelve con su historial');
  assert.strictEqual(revive.variantes.find((v) => v.talla === 'L').stock, 4);

  // La base quedó guardada en disco y se puede abrir de nuevo
  db.cerrar();
  const otra = await BaseDatos.abrir(archivo);
  migrar(otra);
  assert.strictEqual(otra.valor('SELECT COUNT(*) FROM ventas'), 2);
  assert.strictEqual(otra.valor("SELECT valor FROM config WHERE clave = 'factura_consecutivo'"), '3');
  otra.cerrar();
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('Todas las pruebas pasaron ✔');
}

main().catch((e) => { console.error(e); process.exit(1); });
