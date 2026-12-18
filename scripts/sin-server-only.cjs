// «server-only» impide usar en la terminal las funciones del servidor. El generador del sitio demo
// sí las necesita (factura y cotiza como lo haría un cajero), así que aquí se cambia por un archivo vacío.
const Module = require('module');
const path = require('path');
const vacio = path.join(__dirname, 'vacio.cjs');
const original = Module._resolveFilename;
Module._resolveFilename = function (pedido, ...resto) {
  return pedido === 'server-only' ? vacio : original.call(this, pedido, ...resto);
};
