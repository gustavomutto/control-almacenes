import { aviso } from './ui.js';

// Estado compartido por todas las pantallas.
export const estado = {
  usuario: null,
  config: null,
  categorias: [],
};

export const esAdmin = () => !!(estado.usuario && estado.usuario.rol === 'admin');

const oyentesSesion = [];
export const alPerderSesion = (fn) => oyentesSesion.push(fn);

// Llama al programa. Si falla, muestra el aviso y lanza el error (para cortar el flujo).
export async function api(nombre, datos, { silencioso = false } = {}) {
  const r = await window.tienda.llamar(nombre, datos);
  if (r.ok) return r.datos;
  if (r.codigo === 'SIN_SESION') oyentesSesion.forEach((f) => f());
  if (!silencioso) aviso(r.error, 'error', 5000);
  const e = new Error(r.error);
  e.codigo = r.codigo;
  e.mostrado = !silencioso;
  throw e;
}

// Igual que api, pero devuelve null en vez de lanzar.
export async function intentar(nombre, datos) {
  try { return await api(nombre, datos); } catch (_) { return null; }
}

export async function recargarConfig() {
  estado.config = await api('config.obtener');
  estado.categorias = await api('categorias.listar');
  document.documentElement.className = `letra-${estado.config.letra || 1}`;
  return estado.config;
}
