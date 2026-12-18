'use strict';

// Error con un mensaje pensado para mostrárselo tal cual a quien usa el programa.
class ErrorUsuario extends Error {
  constructor(mensaje, codigo) {
    super(mensaje);
    this.esUsuario = true;
    this.codigo = codigo || '';
  }
}

const dos = (n) => String(n).padStart(2, '0');

function fechaLocal(d = new Date()) {
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())} ${dos(d.getHours())}:${dos(d.getMinutes())}:${dos(d.getSeconds())}`;
}

function diaLocal(d = new Date()) {
  return fechaLocal(d).slice(0, 10);
}

// Pesos colombianos: sin centavos.
function pesos(n) {
  const v = Math.round(Number(n) || 0);
  return Object.is(v, -0) ? 0 : v;
}

function entero(n) {
  const v = Number(n);
  return Number.isFinite(v) ? Math.trunc(v) : 0;
}

function texto(v, max = 500) {
  return String(v == null ? '' : v).trim().slice(0, max);
}

function validarDia(d, nombre) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d || ''))) throw new ErrorUsuario(`La fecha ${nombre} no es válida.`);
  return d;
}

// Quita tildes y mayúsculas para comparar textos.
function normalizar(s) {
  return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function coincide(textoBuscado, ...campos) {
  const palabras = normalizar(textoBuscado).split(' ').filter(Boolean);
  if (!palabras.length) return true;
  const hay = normalizar(campos.join(' '));
  return palabras.every((p) => hay.includes(p));
}

module.exports = { ErrorUsuario, fechaLocal, diaLocal, pesos, entero, texto, validarDia, normalizar, coincide };
