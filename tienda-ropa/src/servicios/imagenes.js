'use strict';
// Las fotos se guardan como archivos JPG en la carpeta de datos (no dentro de la base),
// cada una con su miniatura «t_…» para las cuadrículas. El navegador interno ya las
// recibe recortadas y comprimidas.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ErrorUsuario } = require('../util');

const NOMBRE_VALIDO = /^[a-f0-9]{24}\.jpg$/;

function decodificar(datos) {
  const limpio = String(datos || '').replace(/^data:image\/\w+;base64,/, '');
  const buf = Buffer.from(limpio, 'base64');
  // Debe ser un JPG de verdad (empieza con FF D8 FF).
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) throw new ErrorUsuario('La imagen no es válida.');
  if (buf.length > 8 * 1024 * 1024) throw new ErrorUsuario('La imagen es demasiado grande.');
  return buf;
}

function guardar(carpeta, { datos, miniatura }) {
  const grande = decodificar(datos);
  const chica = miniatura ? decodificar(miniatura) : grande;
  const nombre = crypto.randomBytes(12).toString('hex') + '.jpg';
  fs.mkdirSync(carpeta, { recursive: true });
  fs.writeFileSync(path.join(carpeta, nombre), grande);
  fs.writeFileSync(path.join(carpeta, 't_' + nombre), chica);
  return { nombre };
}

function rutaSegura(carpeta, archivo) {
  const base = String(archivo || '').replace(/^t_/, '');
  if (!NOMBRE_VALIDO.test(base)) return null;
  return path.join(carpeta, archivo.startsWith('t_') ? 't_' + base : base);
}

function enUso(db, nombre) {
  return !!(db.valor('SELECT 1 FROM productos WHERE imagen = ? LIMIT 1', [nombre])
    || db.valor('SELECT 1 FROM variantes WHERE imagen = ? LIMIT 1', [nombre])
    || db.valor('SELECT 1 FROM venta_items WHERE imagen = ? LIMIT 1', [nombre])
    || db.valor("SELECT 1 FROM config WHERE clave = 'tienda_logo' AND valor = ? LIMIT 1", [nombre]));
}

// Borra una foto que ya nadie usa (ni el catálogo ni una factura vieja).
function borrarSiHuerfana(db, carpeta, nombre) {
  if (!carpeta || !nombre || !NOMBRE_VALIDO.test(nombre) || enUso(db, nombre)) return;
  for (const n of [nombre, 't_' + nombre]) {
    try { fs.unlinkSync(path.join(carpeta, n)); } catch (_) { /* ya no estaba */ }
  }
}

module.exports = { guardar, rutaSegura, borrarSiHuerfana, NOMBRE_VALIDO };
