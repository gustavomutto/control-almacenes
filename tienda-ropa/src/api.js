'use strict';
// Todas las peticiones de la ventana pasan por aquí: se revisa quién está adentro
// y si su papel (administrador o vendedor) le permite hacer eso.
const { ErrorUsuario } = require('./util');
const config = require('./servicios/config');
const usuarios = require('./servicios/usuarios');
const productos = require('./servicios/productos');
const inventario = require('./servicios/inventario');
const ventas = require('./servicios/ventas');
const caja = require('./servicios/caja');
const clientes = require('./servicios/clientes');
const reportes = require('./servicios/reportes');
const imagenes = require('./servicios/imagenes');

const PUBLICO = 'publico';
const TODOS = 'todos';
const ADMIN = 'admin';

function crearApi({ db, carpetaImagenes, extra = {} }) {
  let sesion = null;

  const rutas = {
    'config.publica': [PUBLICO, () => config.publica(db)],
    'usuarios.primerUso': [PUBLICO, (d) => (sesion = usuarios.primerUso(db, d))],
    'usuarios.entrar': [PUBLICO, (d) => (sesion = usuarios.login(db, d))],
    'usuarios.salir': [PUBLICO, () => { sesion = null; return true; }],
    'usuarios.yo': [PUBLICO, () => sesion],
    'usuarios.cambiarPin': [TODOS, (d, ctx) => usuarios.cambiarPin(db, d, ctx)],
    'usuarios.listar': [ADMIN, () => usuarios.listar(db)],
    'usuarios.guardar': [ADMIN, (d) => usuarios.guardar(db, d)],

    'config.obtener': [TODOS, () => config.obtenerTodo(db)],
    'config.guardar': [ADMIN, (d) => {
      const antes = config.obtenerTodo(db).tienda_logo;
      const r = config.guardar(db, d);
      if (antes && antes !== r.tienda_logo) imagenes.borrarSiHuerfana(db, carpetaImagenes, antes);
      return r;
    }],
    'config.letra': [TODOS, (d) => config.guardar(db, { letra: String(d.letra) })],
    'categorias.listar': [TODOS, () => config.categorias(db)],
    'categorias.guardar': [ADMIN, (d) => config.guardarCategoria(db, d)],
    'categorias.borrar': [ADMIN, (d) => config.borrarCategoria(db, d)],

    'imagenes.guardar': [TODOS, (d) => imagenes.guardar(carpetaImagenes, d)],

    'productos.listar': [TODOS, (d, ctx) => productos.listar(db, d, ctx)],
    'productos.obtener': [TODOS, (d, ctx) => productos.obtener(db, d, ctx)],
    'productos.porCodigo': [TODOS, (d, ctx) => productos.porCodigo(db, d, ctx)],
    'productos.guardar': [ADMIN, (d, ctx) => productos.guardar(db, d, ctx, carpetaImagenes)],
    'productos.activar': [ADMIN, (d, ctx) => productos.activar(db, d, ctx)],
    'productos.historial': [TODOS, (d) => productos.historial(db, d)],

    'inventario.existencias': [TODOS, (d, ctx) => inventario.existencias(db, d, ctx)],
    'inventario.entrada': [ADMIN, (d, ctx) => inventario.entrada(db, d, ctx)],
    'inventario.ajuste': [ADMIN, (d, ctx) => inventario.ajuste(db, d, ctx)],
    'inventario.salida': [ADMIN, (d, ctx) => inventario.salida(db, d, ctx)],
    'inventario.movimientos': [TODOS, (d) => inventario.movimientos(db, d)],

    'ventas.crear': [TODOS, (d, ctx) => ventas.crear(db, d, ctx)],
    'ventas.obtener': [TODOS, (d, ctx) => ventas.obtener(db, d, ctx)],
    'ventas.listar': [TODOS, (d, ctx) => ventas.listar(db, d, ctx)],
    'ventas.anular': [TODOS, (d, ctx) => ventas.anular(db, d, ctx)],
    'ventas.devolver': [TODOS, (d, ctx) => ventas.devolver(db, d, ctx)],

    'caja.estado': [TODOS, (d, ctx) => caja.estado(db, d, ctx)],
    'caja.abrir': [TODOS, (d, ctx) => caja.abrir(db, d, ctx)],
    'caja.movimiento': [TODOS, (d, ctx) => caja.movimiento(db, d, ctx)],
    'caja.borrarMovimiento': [TODOS, (d, ctx) => caja.borrarMovimiento(db, d, ctx)],
    'caja.cerrar': [TODOS, (d, ctx) => caja.cerrar(db, d, ctx)],
    'caja.historial': [ADMIN, (d) => caja.historial(db, d)],
    'caja.obtener': [ADMIN, (d) => caja.obtener(db, d)],

    'clientes.listar': [TODOS, (d) => clientes.listar(db, d)],
    'clientes.guardar': [TODOS, (d) => clientes.guardar(db, d)],
    'clientes.obtener': [TODOS, (d) => clientes.obtener(db, d)],
    'clientes.borrar': [ADMIN, (d) => clientes.borrar(db, d)],

    'reportes.resumen': [ADMIN, (d) => reportes.resumen(db, d)],
  };
  for (const [nombre, [permiso, fn]] of Object.entries(extra)) rutas[nombre] = [permiso, fn];

  async function llamar(nombre, datos) {
    try {
      const ruta = rutas[nombre];
      if (!ruta) throw new ErrorUsuario(`Acción desconocida: ${nombre}`);
      const [permiso, fn] = ruta;
      if (permiso !== PUBLICO) {
        if (!sesion) throw new ErrorUsuario('Tu sesión terminó; vuelve a entrar.', 'SIN_SESION');
        if (permiso === ADMIN && sesion.rol !== 'admin') throw new ErrorUsuario('Esto solo lo puede hacer un administrador.', 'SIN_PERMISO');
      }
      const resultado = await fn(datos || {}, { usuario: sesion });
      return { ok: true, datos: resultado === undefined ? null : resultado };
    } catch (e) {
      if (e && e.esUsuario) return { ok: false, error: e.message, codigo: e.codigo };
      console.error(`[api] ${nombre}:`, e);
      return { ok: false, error: 'Ocurrió un error inesperado: ' + (e && e.message ? e.message : String(e)) };
    }
  }

  return { llamar, sesion: () => sesion, PUBLICO, TODOS, ADMIN };
}

module.exports = { crearApi };
