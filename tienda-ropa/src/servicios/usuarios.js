'use strict';
const crypto = require('crypto');
const { ErrorUsuario, texto, fechaLocal } = require('../util');
const config = require('./config');

function hashPin(pin) {
  const sal = crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(String(pin), sal, 32).toString('hex');
  return `${sal}:${h}`;
}

function pinCorrecto(pin, guardado) {
  const [sal, h] = String(guardado || '').split(':');
  if (!sal || !h) return false;
  const calc = crypto.scryptSync(String(pin), sal, 32);
  const esperado = Buffer.from(h, 'hex');
  return esperado.length === calc.length && crypto.timingSafeEqual(calc, esperado);
}

function validarPin(pin) {
  pin = String(pin || '');
  if (!/^\d{4,8}$/.test(pin)) throw new ErrorUsuario('La clave debe tener entre 4 y 8 números.');
  return pin;
}

const publico = (u) => u && { id: u.id, nombre: u.nombre, usuario: u.usuario, rol: u.rol, activo: !!u.activo };

// Primera vez que se abre el programa: se crea la tienda y su administrador.
function primerUso(db, { tienda_nombre, nombre, usuario, pin }) {
  if (db.valor('SELECT COUNT(*) FROM usuarios')) throw new ErrorUsuario('El programa ya fue configurado.');
  nombre = texto(nombre, 80);
  usuario = texto(usuario, 40).toLowerCase();
  if (!nombre || !usuario) throw new ErrorUsuario('Escribe tu nombre y un usuario.');
  validarPin(pin);
  db.transaccion(() => {
    if (texto(tienda_nombre)) config.guardar(db, { tienda_nombre });
    db.run('INSERT INTO usuarios (nombre, usuario, pin_hash, rol, creado) VALUES (?, ?, ?, ?, ?)',
      [nombre, usuario, hashPin(pin), 'admin', fechaLocal()]);
  });
  return login(db, { usuario, pin });
}

function login(db, { usuario, pin }) {
  const u = db.get('SELECT * FROM usuarios WHERE usuario = ? COLLATE NOCASE AND activo = 1', [texto(usuario)]);
  if (!u || !pinCorrecto(pin, u.pin_hash)) throw new ErrorUsuario('Usuario o clave incorrectos.');
  return publico(u);
}

function listar(db) {
  return db.all('SELECT * FROM usuarios ORDER BY activo DESC, nombre').map(publico);
}

function guardar(db, { id, nombre, usuario, rol, pin, activo }) {
  nombre = texto(nombre, 80);
  usuario = texto(usuario, 40).toLowerCase();
  if (!nombre || !usuario) throw new ErrorUsuario('Escribe el nombre y el usuario.');
  if (!['admin', 'vendedor'].includes(rol)) throw new ErrorUsuario('Escoge si es administrador o vendedor.');
  activo = activo === false || activo === 0 ? 0 : 1;
  const otro = db.get('SELECT id FROM usuarios WHERE usuario = ? COLLATE NOCASE AND id <> ?', [usuario, id || 0]);
  if (otro) throw new ErrorUsuario(`Ya existe el usuario «${usuario}».`);
  if (id) {
    const antes = db.get('SELECT * FROM usuarios WHERE id = ?', [id]);
    if (!antes) throw new ErrorUsuario('Ese usuario no existe.');
    const admins = db.valor("SELECT COUNT(*) FROM usuarios WHERE rol = 'admin' AND activo = 1 AND id <> ?", [id]);
    if (antes.rol === 'admin' && (rol !== 'admin' || !activo) && !admins) {
      throw new ErrorUsuario('Debe quedar al menos un administrador activo.');
    }
    db.run('UPDATE usuarios SET nombre = ?, usuario = ?, rol = ?, activo = ? WHERE id = ?', [nombre, usuario, rol, activo, id]);
    if (pin) db.run('UPDATE usuarios SET pin_hash = ? WHERE id = ?', [hashPin(validarPin(pin)), id]);
  } else {
    validarPin(pin);
    id = db.run('INSERT INTO usuarios (nombre, usuario, pin_hash, rol, activo, creado) VALUES (?, ?, ?, ?, ?, ?)',
      [nombre, usuario, hashPin(pin), rol, activo, fechaLocal()]).id;
  }
  return listar(db);
}

function cambiarPin(db, { actual, nuevo }, ctx) {
  const u = db.get('SELECT * FROM usuarios WHERE id = ?', [ctx.usuario.id]);
  if (!u || !pinCorrecto(actual, u.pin_hash)) throw new ErrorUsuario('La clave actual no es correcta.');
  db.run('UPDATE usuarios SET pin_hash = ? WHERE id = ?', [hashPin(validarPin(nuevo)), u.id]);
  return true;
}

module.exports = { primerUso, login, listar, guardar, cambiarPin, hashPin, pinCorrecto };
