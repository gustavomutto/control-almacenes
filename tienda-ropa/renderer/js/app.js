// Arranque: pantalla de ingreso, menú lateral y cambio entre pantallas.
import { api, estado, esAdmin, recargarConfig, alPerderSesion } from './api.js';
import { $, $$, esc, img, aviso, modal, cerrarTodos } from './ui.js';

const RUTAS = [
  { id: 'vender', titulo: 'Vender', ico: '🛍️', modulo: './vistas/vender.js', tecla: 'F2' },
  { id: 'facturas', titulo: 'Facturas del día', ico: '🧾', modulo: './vistas/facturas.js', tecla: 'F3' },
  { id: 'caja', titulo: 'Caja', ico: '💵', modulo: './vistas/caja.js', tecla: 'F4' },
  { sep: true },
  { id: 'productos', titulo: 'Productos', ico: '👗', modulo: './vistas/productos.js' },
  { id: 'inventario', titulo: 'Inventario', ico: '📦', modulo: './vistas/inventario.js' },
  { id: 'clientes', titulo: 'Clientes', ico: '👥', modulo: './vistas/clientes.js' },
  { sep: true, admin: true },
  { id: 'reportes', titulo: 'Reportes', ico: '📈', modulo: './vistas/reportes.js', admin: true },
  { id: 'ajustes', titulo: 'Ajustes', ico: '⚙️', modulo: './vistas/ajustes.js', admin: true },
];

let desmontar = null;
let rutaActual = null;

// ---------- Ingreso ----------
async function pantallaIngreso() {
  const pub = await api('config.publica');
  document.documentElement.className = `letra-${pub.letra || 1}`;
  const app = $('#app');
  const arte = `
    <div class="ingreso-arte">
      <div class="ganchos">👗</div>
      <h1>${esc(pub.tienda_nombre)}</h1>
      <p>Inventario por talla y color, facturación con fotos, caja del día y reportes. Todo queda guardado en este computador.</p>
    </div>`;
  if (pub.primerUso) {
    app.innerHTML = `<div class="ingreso">${arte}
      <div class="ingreso-form"><form class="ingreso-caja form" id="f-primer">
        <div><h1>Configura tu tienda</h1><p class="nota">Esto se hace una sola vez.</p></div>
        <label>Nombre de la tienda<input name="tienda_nombre" required placeholder="Ej.: Boutique Valentina" autofocus></label>
        <label>Tu nombre<input name="nombre" required placeholder="Ej.: Ana Gómez"></label>
        <label>Usuario para entrar<input name="usuario" required placeholder="Ej.: ana" autocomplete="off"></label>
        <div class="fila-2">
          <label>Clave (4 a 8 números)<input name="pin" type="password" inputmode="numeric" required class="pin" maxlength="8"></label>
          <label>Repite la clave<input name="pin2" type="password" inputmode="numeric" required class="pin" maxlength="8"></label>
        </div>
        <p class="nota">Con este usuario manejas todo: costos, ganancias, reportes y ajustes. Después puedes crear usuarios para vendedores.</p>
        <button class="btn btn-primario btn-grande">Empezar</button>
      </form></div></div>`;
    $('#f-primer').addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(e.target));
      if (d.pin !== d.pin2) return aviso('Las dos claves no son iguales.', 'error');
      try {
        estado.usuario = await api('usuarios.primerUso', d);
        entrar();
      } catch (_) { /* aviso ya mostrado */ }
    });
    return;
  }
  app.innerHTML = `<div class="ingreso">${arte}
    <div class="ingreso-form"><form class="ingreso-caja form" id="f-ingreso">
      ${pub.tienda_logo ? `<img class="logo" src="${img(pub.tienda_logo)}" alt="">` : ''}
      <div><h1>Entrar</h1><p class="nota">Escoge tu usuario y escribe tu clave.</p></div>
      <div class="usuarios-lista">${pub.usuarios.map((u) => `<button type="button" class="chip" data-u="${esc(u.usuario)}">${esc(u.nombre)}</button>`).join('')}</div>
      <label>Usuario<input name="usuario" required autocomplete="off"></label>
      <label>Clave<input name="pin" type="password" inputmode="numeric" required class="pin" maxlength="8"></label>
      <button class="btn btn-primario btn-grande">Entrar</button>
    </form></div></div>`;
  const f = $('#f-ingreso');
  const elegir = (u) => {
    f.usuario.value = u;
    $$('[data-u]', f).forEach((b) => b.classList.toggle('activo', b.dataset.u === u));
    f.pin.focus();
  };
  $$('[data-u]', f).forEach((b) => b.addEventListener('click', () => elegir(b.dataset.u)));
  if (pub.usuarios.length === 1) elegir(pub.usuarios[0].usuario); else f.usuario.focus();
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      estado.usuario = await api('usuarios.entrar', { usuario: f.usuario.value, pin: f.pin.value });
      entrar();
    } catch (_) { f.pin.value = ''; f.pin.focus(); }
  });
}

// ---------- Marco ----------
async function entrar() {
  await recargarConfig();
  const cfg = estado.config;
  const u = estado.usuario;
  const visibles = RUTAS.filter((r) => !r.admin || esAdmin());
  $('#app').innerHTML = `
    <div class="marco">
      <aside class="lateral">
        <div class="marca">
          <div class="marca-logo">${cfg.tienda_logo ? `<img src="${img(cfg.tienda_logo)}" alt="">` : esc((cfg.tienda_nombre[0] || 'T').toUpperCase())}</div>
          <div class="marca-txt"><strong title="${esc(cfg.tienda_nombre)}">${esc(cfg.tienda_nombre)}</strong><small>Ropa y accesorios</small></div>
        </div>
        <nav class="nav">
          ${visibles.map((r) => (r.sep ? '<div class="nav-sep"></div>'
    : `<a href="#/${r.id}" data-ruta="${r.id}" title="${esc(r.titulo)}${r.tecla ? ` (${r.tecla})` : ''}"><span class="ico">${r.ico}</span>${esc(r.titulo)}</a>`)).join('')}
        </nav>
        <div class="usuario">
          <div class="usuario-nombre"><span class="avatar">${esc(u.nombre[0].toUpperCase())}</span>
            <div><div>${esc(u.nombre)}</div><small>${u.rol === 'admin' ? 'Administrador' : 'Vendedor'}</small></div></div>
          <div class="usuario-acciones">
            <button data-letra="1" title="Letra normal">A</button><button data-letra="2" title="Letra grande">A+</button><button data-letra="3" title="Letra muy grande">A++</button>
          </div>
          <div class="usuario-acciones"><button data-clave>Mi clave</button><button data-salir>Salir</button></div>
        </div>
      </aside>
      <main class="principal" id="principal"></main>
    </div>`;
  const marcarLetra = () => $$('[data-letra]').forEach((b) => b.classList.toggle('activo', Number(b.dataset.letra) === estado.config.letra));
  marcarLetra();
  $$('[data-letra]').forEach((b) => b.addEventListener('click', async () => {
    estado.config = await api('config.letra', { letra: b.dataset.letra });
    document.documentElement.className = `letra-${estado.config.letra}`;
    marcarLetra();
  }));
  $('[data-salir]').addEventListener('click', salir);
  $('[data-clave]').addEventListener('click', cambiarClave);
  if (!location.hash || location.hash === '#/') location.hash = '#/vender';
  else navegar();
}

async function salir() {
  if (desmontar) { try { desmontar(); } catch (_) { /* nada */ } desmontar = null; }
  rutaActual = null;
  await api('usuarios.salir');
  estado.usuario = null;
  history.replaceState(null, '', '#/');
  pantallaIngreso();
}

function cambiarClave() {
  const m = modal({
    titulo: 'Cambiar mi clave',
    clase: 'modal-chico',
    contenido: `<form class="form" id="f-clave">
      <label>Clave actual<input name="actual" type="password" class="pin" required maxlength="8"></label>
      <label>Clave nueva (4 a 8 números)<input name="nuevo" type="password" class="pin" required maxlength="8"></label>
      <label>Repite la clave nueva<input name="nuevo2" type="password" class="pin" required maxlength="8"></label></form>`,
    botones: '<button class="btn" data-cerrar>Cancelar</button><button class="btn btn-primario" form="f-clave">Guardar</button>',
  });
  $('#f-clave', m.el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    if (d.nuevo !== d.nuevo2) return aviso('Las claves nuevas no son iguales.', 'error');
    try { await api('usuarios.cambiarPin', d); aviso('Clave cambiada.'); m.cerrar(); } catch (_) { /* aviso */ }
  });
}

async function navegar() {
  if (!estado.usuario) return;
  const [id, ...resto] = location.hash.replace(/^#\/?/, '').split('/');
  const ruta = RUTAS.find((r) => r.id === id && (!r.admin || esAdmin())) || RUTAS[0];
  if (desmontar) { try { desmontar(); } catch (_) { /* nada */ } desmontar = null; }
  rutaActual = ruta.id;
  $$('[data-ruta]').forEach((a) => a.classList.toggle('activo', a.dataset.ruta === ruta.id));
  cerrarTodos();
  // Contenedor nuevo en cada pantalla: así no se acumulan los eventos de la anterior.
  const viejo = $('#principal');
  const cont = viejo.cloneNode(false);
  viejo.replaceWith(cont);
  try {
    const mod = await import(ruta.modulo);
    if (rutaActual !== ruta.id) return;
    desmontar = (await mod.montar(cont, resto)) || null;
  } catch (e) {
    console.error(e);
    if (!e.mostrado) cont.innerHTML = `<div class="pagina"><div class="vacio"><span class="grande">⚠️</span>No se pudo abrir esta pantalla: ${esc(e.message)}</div></div>`;
  }
}

export function ir(ruta) {
  if (location.hash === `#/${ruta}`) navegar(); else location.hash = `#/${ruta}`;
}

window.addEventListener('hashchange', navegar);
document.addEventListener('keydown', (e) => {
  if (!estado.usuario || $('.modal-fondo')) return;
  const r = RUTAS.find((x) => x.tecla === e.key);
  if (r) { e.preventDefault(); ir(r.id); }
});
alPerderSesion(() => { estado.usuario = null; pantallaIngreso(); });

(async function iniciar() {
  try {
    estado.usuario = await api('usuarios.yo');
    if (estado.usuario) entrar(); else pantallaIngreso();
  } catch (e) {
    $('#app').innerHTML = `<div class="vacio"><span class="grande">⚠️</span>${esc(e.message)}</div>`;
  }
}());
