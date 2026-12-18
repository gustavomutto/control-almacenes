'use strict';
// Programa de escritorio: abre la ventana, la base de datos local y las fotos.
const { app, BrowserWindow, protocol, ipcMain, dialog, shell, Menu, session } = require('electron');
const fs = require('fs');
const path = require('path');
const { BaseDatos } = require('./src/db');
const { migrar } = require('./src/esquema');
const { crearApi } = require('./src/api');
const imagenes = require('./src/servicios/imagenes');
const { fechaLocal, diaLocal, ErrorUsuario } = require('./src/util');

const ESQUEMA = 'tienda';
protocol.registerSchemesAsPrivileged([
  { scheme: ESQUEMA, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
}

const CARPETA_DATOS = process.env.TIENDA_DATOS || path.join(app.getPath('userData'), 'datos');
const ARCHIVO_DB = path.join(CARPETA_DATOS, 'tienda.db');
const CARPETA_IMAGENES = path.join(CARPETA_DATOS, 'imagenes');
const CARPETA_RESPALDOS = path.join(CARPETA_DATOS, 'respaldos-automaticos');
const CARPETA_RENDERER = path.join(__dirname, 'renderer');

let ventana = null;
let db = null;
let api = null;

const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.json': 'application/json',
};

function responderArchivo(ruta) {
  if (!ruta || !fs.existsSync(ruta) || !fs.statSync(ruta).isFile()) return new Response('No encontrado', { status: 404 });
  const tipo = TIPOS[path.extname(ruta).toLowerCase()] || 'application/octet-stream';
  return new Response(fs.readFileSync(ruta), { headers: { 'content-type': tipo, 'cache-control': 'no-cache' } });
}

function registrarProtocolo() {
  protocol.handle(ESQUEMA, (req) => {
    const url = new URL(req.url);
    const ruta = decodeURIComponent(url.pathname);
    if (url.host === 'img') {
      return responderArchivo(imagenes.rutaSegura(CARPETA_IMAGENES, ruta.replace(/^\//, '')));
    }
    if (url.host === 'app') {
      const archivo = path.normalize(path.join(CARPETA_RENDERER, ruta === '/' ? 'index.html' : ruta));
      if (!archivo.startsWith(CARPETA_RENDERER)) return new Response('Prohibido', { status: 403 });
      return responderArchivo(archivo);
    }
    return new Response('No encontrado', { status: 404 });
  });
}

function nombreConFecha() {
  return fechaLocal().replace(/:/g, '').slice(0, 15);
}

// Copia completa: base de datos + fotos.
function copiarDatosA(destino) {
  fs.mkdirSync(destino, { recursive: true });
  fs.writeFileSync(path.join(destino, 'tienda.db'), db.exportar());
  if (fs.existsSync(CARPETA_IMAGENES)) fs.cpSync(CARPETA_IMAGENES, path.join(destino, 'imagenes'), { recursive: true });
  fs.writeFileSync(path.join(destino, 'LEEME.txt'),
    `Respaldo de Tienda de Ropa hecho el ${fechaLocal()}.\r\nPara recuperarlo: Ajustes > Respaldos > Restaurar, y escoger esta carpeta.\r\n`);
}

// Un respaldo automático por día (solo la base, que es pequeña); se guardan los últimos 30.
function respaldoAutomatico() {
  try {
    if (!db) return;
    fs.mkdirSync(CARPETA_RESPALDOS, { recursive: true });
    fs.writeFileSync(path.join(CARPETA_RESPALDOS, `tienda-${diaLocal()}.db`), db.exportar());
    const viejos = fs.readdirSync(CARPETA_RESPALDOS).filter((f) => /^tienda-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
    for (const f of viejos.slice(0, Math.max(viejos.length - 30, 0))) fs.unlinkSync(path.join(CARPETA_RESPALDOS, f));
  } catch (e) {
    console.error('Respaldo automático:', e);
  }
}

// El color de fondo de la ventana se cuela en las márgenes del PDF: mientras se
// imprime, la ventana pasa a blanco.
const FONDO = '#f6f3ef';
function fondoBlanco(si) {
  if (ventana && !ventana.isDestroyed()) ventana.setBackgroundColor(si ? '#ffffff' : FONDO);
}

const extra = () => ({
  'sistema.info': ['todos', () => ({ version: app.getVersion(), datos: CARPETA_DATOS, respaldos: CARPETA_RESPALDOS })],
  'sistema.abrirDatos': ['admin', () => shell.openPath(CARPETA_DATOS)],

  // Imprime lo que esté en el área de impresión de la ventana (factura, cierre, etiquetas).
  'sistema.imprimir': ['todos', () => new Promise((resolve) => {
    fondoBlanco(true);
    ventana.webContents.print({ silent: false, printBackground: true }, (exito, razon) => {
      fondoBlanco(false);
      resolve({ impreso: exito, razon: exito ? '' : razon });
    });
  })],

  'sistema.pdf': ['todos', async ({ nombre = 'documento' }) => {
    const limpio = String(nombre).replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80);
    const r = await dialog.showSaveDialog(ventana, {
      title: 'Guardar como PDF', defaultPath: path.join(app.getPath('documents'), `${limpio}.pdf`),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (r.canceled || !r.filePath) return { guardado: false };
    fondoBlanco(true);
    let pdf;
    try {
      pdf = await ventana.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
    } finally {
      fondoBlanco(false);
    }
    fs.writeFileSync(r.filePath, pdf);
    shell.showItemInFolder(r.filePath);
    return { guardado: true, ruta: r.filePath };
  }],

  'sistema.guardarArchivo': ['todos', async ({ nombre, contenido, tipo = 'csv' }) => {
    const r = await dialog.showSaveDialog(ventana, {
      title: 'Guardar archivo', defaultPath: path.join(app.getPath('documents'), String(nombre || 'archivo').replace(/[\\/:*?"<>|]+/g, '-')),
      filters: [{ name: tipo.toUpperCase(), extensions: [tipo] }],
    });
    if (r.canceled || !r.filePath) return { guardado: false };
    // El BOM hace que Excel abra bien las tildes.
    fs.writeFileSync(r.filePath, '\ufeff' + String(contenido || ''), 'utf8');
    return { guardado: true, ruta: r.filePath };
  }],

  'respaldo.crear': ['admin', async () => {
    const r = await dialog.showOpenDialog(ventana, {
      title: 'Escoge dónde guardar el respaldo (por ejemplo, una memoria USB)',
      properties: ['openDirectory', 'createDirectory'], buttonLabel: 'Guardar aquí',
    });
    if (r.canceled || !r.filePaths[0]) return { guardado: false };
    const destino = path.join(r.filePaths[0], `Respaldo Tienda ${nombreConFecha()}`);
    copiarDatosA(destino);
    shell.showItemInFolder(path.join(destino, 'tienda.db'));
    return { guardado: true, ruta: destino };
  }],

  'respaldo.restaurar': ['admin', async () => {
    const r = await dialog.showOpenDialog(ventana, {
      title: 'Escoge la carpeta del respaldo (la que tiene tienda.db)', properties: ['openDirectory'], buttonLabel: 'Restaurar este respaldo',
    });
    if (r.canceled || !r.filePaths[0]) return { restaurado: false };
    const origen = r.filePaths[0];
    const archivo = path.join(origen, 'tienda.db');
    if (!fs.existsSync(archivo)) throw new ErrorUsuario('Esa carpeta no tiene el archivo tienda.db.');
    // Que sea una base de este programa antes de reemplazar nada.
    const prueba = await BaseDatos.abrir(archivo);
    const valida = prueba.valor("SELECT COUNT(*) FROM sqlite_master WHERE name IN ('ventas','productos','variantes')") === 3;
    prueba.db.close();
    if (!valida) throw new ErrorUsuario('Ese archivo no es un respaldo de este programa.');
    const confirmar = await dialog.showMessageBox(ventana, {
      type: 'warning', buttons: ['Cancelar', 'Sí, restaurar'], defaultId: 0, cancelId: 0,
      title: 'Restaurar respaldo',
      message: 'Se van a reemplazar TODOS los datos actuales por los del respaldo.',
      detail: 'Antes de reemplazar, se guarda una copia de los datos actuales en la carpeta de respaldos automáticos. El programa se reiniciará.',
    });
    if (confirmar.response !== 1) return { restaurado: false };
    copiarDatosA(path.join(CARPETA_RESPALDOS, `antes-de-restaurar ${nombreConFecha()}`));
    db.cerrar();
    db = null;
    fs.copyFileSync(archivo, ARCHIVO_DB);
    const imgs = path.join(origen, 'imagenes');
    if (fs.existsSync(imgs)) fs.cpSync(imgs, CARPETA_IMAGENES, { recursive: true });
    setTimeout(() => { app.relaunch(); app.exit(0); }, 300);
    return { restaurado: true };
  }],
});

function crearMenu() {
  const plantilla = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu', label: app.name }] : []),
    {
      label: 'Archivo',
      submenu: [
        { label: 'Abrir carpeta de datos', click: () => shell.openPath(CARPETA_DATOS) },
        { type: 'separator' },
        { role: 'quit', label: 'Salir' },
      ],
    },
    {
      label: 'Editar',
      submenu: [
        { role: 'undo', label: 'Deshacer' }, { role: 'redo', label: 'Rehacer' }, { type: 'separator' },
        { role: 'cut', label: 'Cortar' }, { role: 'copy', label: 'Copiar' }, { role: 'paste', label: 'Pegar' },
        { role: 'selectAll', label: 'Seleccionar todo' },
      ],
    },
    {
      label: 'Ver',
      submenu: [
        { role: 'reload', label: 'Recargar' },
        { role: 'resetZoom', label: 'Tamaño normal' }, { role: 'zoomIn', label: 'Agrandar' }, { role: 'zoomOut', label: 'Achicar' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Pantalla completa' },
        { role: 'toggleDevTools', label: 'Herramientas de desarrollo' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(plantilla));
}

function crearVentana() {
  ventana = new BrowserWindow({
    width: 1366,
    height: 820,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    backgroundColor: FONDO,
    title: 'Tienda de Ropa',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  ventana.once('ready-to-show', () => {
    if (!process.env.TIENDA_PRUEBA) ventana.maximize();
    ventana.show();
  });
  // Nunca navegar fuera del programa; los enlaces externos se abren en el navegador.
  ventana.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(`${ESQUEMA}://app/`)) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); }
  });
  ventana.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  ventana.loadURL(`${ESQUEMA}://app/index.html`);
}

app.whenReady().then(async () => {
  fs.mkdirSync(CARPETA_IMAGENES, { recursive: true });
  db = await BaseDatos.abrir(ARCHIVO_DB);
  migrar(db);
  api = crearApi({ db, carpetaImagenes: CARPETA_IMAGENES, extra: extra() });
  ipcMain.handle('api', (_e, nombre, datos) => (db ? api.llamar(nombre, datos) : { ok: false, error: 'La base de datos se está reiniciando.' }));

  // Solo se permite la cámara (para tomar la foto del producto).
  session.defaultSession.setPermissionRequestHandler((_wc, permiso, cb) => cb(permiso === 'media'));

  registrarProtocolo();
  crearMenu();
  crearVentana();
  respaldoAutomatico();
});

app.on('second-instance', () => {
  if (ventana) { if (ventana.isMinimized()) ventana.restore(); ventana.focus(); }
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', () => {
  if (db) {
    respaldoAutomatico();
    db.cerrar();
    db = null;
  }
});

// Por si el sistema operativo mata el programa: lo último ya está escrito en disco
// porque cada cambio se guarda en el momento.
process.on('uncaughtException', (e) => console.error('Error no controlado:', e));
