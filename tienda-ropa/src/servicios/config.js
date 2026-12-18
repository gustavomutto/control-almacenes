'use strict';
const { ErrorUsuario, texto, entero } = require('../util');
const { CONFIG_INICIAL } = require('../esquema');

const LISTAS = ['formas_pago', 'tallas', 'colores'];
const SI_NO = ['iva_incluido', 'vendedor_cambia_precio', 'vendedor_descuento', 'vender_sin_stock', 'factura_fotos'];

function obtenerTodo(db) {
  const cfg = {};
  for (const { clave, valor } of db.all('SELECT clave, valor FROM config')) cfg[clave] = valor;
  for (const k of LISTAS) {
    try { cfg[k] = JSON.parse(cfg[k] || '[]'); } catch (_) { cfg[k] = JSON.parse(CONFIG_INICIAL[k]); }
  }
  for (const k of SI_NO) cfg[k] = cfg[k] === '1';
  cfg.iva_porcentaje = Number(cfg.iva_porcentaje) || 0;
  cfg.factura_consecutivo = entero(cfg.factura_consecutivo) || 1;
  cfg.letra = entero(cfg.letra) || 1;
  return cfg;
}

// Lo que se puede ver antes de entrar (pantalla de ingreso).
function publica(db) {
  const cfg = obtenerTodo(db);
  return {
    tienda_nombre: cfg.tienda_nombre,
    tienda_logo: cfg.tienda_logo,
    letra: cfg.letra,
    primerUso: !db.valor('SELECT COUNT(*) FROM usuarios'),
    usuarios: db.all('SELECT usuario, nombre FROM usuarios WHERE activo = 1 ORDER BY nombre'),
  };
}

function guardar(db, datos = {}) {
  const cambios = {};
  for (const clave of Object.keys(CONFIG_INICIAL)) {
    if (!(clave in datos)) continue;
    let v = datos[clave];
    if (LISTAS.includes(clave)) {
      const lista = [...new Set((Array.isArray(v) ? v : String(v).split(',')).map((x) => texto(x, 40)).filter(Boolean))];
      if (clave === 'formas_pago' && !lista.some((f) => f.toLowerCase() === 'efectivo')) lista.unshift('Efectivo');
      v = JSON.stringify(lista);
    } else if (SI_NO.includes(clave)) {
      v = v === true || v === '1' || v === 1 ? '1' : '0';
    } else if (clave === 'iva_porcentaje') {
      const n = Number(v);
      if (!(n >= 0 && n <= 100)) throw new ErrorUsuario('El IVA debe ser un número entre 0 y 100.');
      v = String(n);
    } else if (clave === 'factura_consecutivo') {
      const n = entero(v);
      const ultimo = db.valor('SELECT MAX(numero) FROM ventas') || 0;
      if (n <= ultimo) throw new ErrorUsuario(`El consecutivo debe ser mayor que la última factura (${ultimo}).`);
      v = String(n);
    } else {
      v = texto(v, clave === 'factura_pie' ? 600 : 200);
    }
    cambios[clave] = v;
  }
  db.transaccion(() => {
    for (const [clave, valor] of Object.entries(cambios)) {
      db.run('INSERT INTO config (clave, valor) VALUES (?, ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor', [clave, valor]);
    }
  });
  return obtenerTodo(db);
}

// Categorías
function categorias(db) {
  return db.all(`SELECT c.id, c.nombre, c.orden,
      (SELECT COUNT(*) FROM productos p WHERE p.categoria_id = c.id AND p.activo = 1) AS productos
    FROM categorias c ORDER BY c.orden, c.nombre`);
}

function guardarCategoria(db, { id, nombre }) {
  nombre = texto(nombre, 60);
  if (!nombre) throw new ErrorUsuario('Escribe el nombre de la categoría.');
  const otra = db.get('SELECT id FROM categorias WHERE nombre = ? COLLATE NOCASE AND id <> ?', [nombre, id || 0]);
  if (otra) throw new ErrorUsuario(`Ya existe la categoría «${nombre}».`);
  if (id) db.run('UPDATE categorias SET nombre = ? WHERE id = ?', [nombre, id]);
  else id = db.run('INSERT INTO categorias (nombre, orden) VALUES (?, (SELECT COALESCE(MAX(orden),0)+1 FROM categorias))', [nombre]).id;
  return categorias(db);
}

function borrarCategoria(db, { id }) {
  // Los productos de esa categoría quedan «sin categoría» (ON DELETE SET NULL).
  db.run('DELETE FROM categorias WHERE id = ?', [id]);
  return categorias(db);
}

module.exports = { obtenerTodo, publica, guardar, categorias, guardarCategoria, borrarCategoria };
