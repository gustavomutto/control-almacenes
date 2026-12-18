require('dotenv').config();
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const compression = require('compression');
const session = require('express-session');
const pgSession = require('connect-pg-simple')(session);

const pool = require('./db/pool');
const authRoutes = require('./routes/auth');
const almacenRoutes = require('./routes/almacen');
const jefaRoutes = require('./routes/jefa');
const inventarioRoutes = require('./routes/inventario');
const catalogoRoutes = require('./routes/catalogo');
const recuperarRoutes = require('./routes/recuperar');
const { requireLogin } = require('./middleware/auth');

const app = express();

app.disable('x-powered-by');
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.set('trust proxy', 1); // Railway está detrás de un proxy

// Comprime las páginas antes de enviarlas: menos datos por la red.
app.use(compression());
app.use(express.urlencoded({ extended: true }));

// "Sello" de esta versión del programa. Va pegado a las direcciones del CSS y del JS
// (estilo.css?v=SELLO) para que el navegador los guarde mucho tiempo sin volver a
// pedirlos, y al mismo tiempo reciba los nuevos apenas se publique una versión.
const SELLO =
  process.env.RAILWAY_DEPLOYMENT_ID ||
  process.env.RAILWAY_GIT_COMMIT_SHA ||
  crypto.randomBytes(6).toString('hex');
app.locals.v = SELLO.slice(0, 12);
// En la copia de prueba se ve una franja roja en todas las pantallas, para no confundirla con la real.
app.locals.modoPrueba = Boolean(process.env.MODO_PRUEBA);

app.use(
  express.static(path.join(__dirname, '..', 'public'), {
    maxAge: '30d',
    etag: true,
    lastModified: true,
  })
);

app.use(
  session({
    store: new pgSession({ pool, tableName: 'session', createTableIfMissing: true }),
    name: 'almacenes.sid',
    secret: process.env.SESSION_SECRET || 'cambia-esto-en-produccion',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      maxAge: 30 * 24 * 60 * 60 * 1000, // 30 días
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
    },
  })
);

const nf = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
const nfCant = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 });
app.locals.fmt = (v) => `$ ${nf.format(Number(v) || 0)}`;
app.locals.fmtCant = (v) => nfCant.format(Number(v) || 0);

// Las columnas DATE llegan como Date a medianoche local; esto las imprime como aaaa-mm-dd
// sin pasar por UTC, que es lo que adelantaba o atrasaba el día en los listados.
app.locals.fechaISO = (d) => {
  if (!d) return '';
  if (typeof d === 'string') return d.slice(0, 10);
  const dos = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
};

// Lo mismo, como la escribe la gente: dd/mm/aaaa.
app.locals.fechaCorta = (d) => {
  const f = app.locals.fechaISO(d);
  return f ? `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}` : '';
};

// Fecha y hora de un momento (timestamp) contadas en la hora del negocio, no la del servidor.
const ZONA_NEGOCIO = process.env.ZONA_HORARIA || 'America/Bogota';
const formatoMomento = new Intl.DateTimeFormat('es-CO', {
  timeZone: ZONA_NEGOCIO,
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
app.locals.fechaHora = (d) => (d ? formatoMomento.format(new Date(d)) : '');
app.locals.icono = require('./lib/iconos').icono;
// Estado de un traslado en las listas: en camino o con diferencias (lo recibido normal no se marca).
app.locals.chipTraslado = (t) =>
  t.estado === 'en_camino'
    ? '<span class="estado-sol pendiente">En camino</span>'
    : t.estado === 'con_diferencia'
      ? '<span class="estado-sol rechazada" title="Llegó menos de lo enviado">Con diferencias</span>'
      : '';

app.use((req, res, next) => {
  res.locals.usuario = req.session.usuario || null;
  next();
});

// Lo que haga esta petición en la base queda a nombre de quien entró (bitácora).
app.use((req, res, next) => pool.conUsuario(req.session.usuario && req.session.usuario.id, next));

const { almacenesCrean } = require('./lib/permisos');

// Al administrador se le avisa en el menú si hay solicitudes de clave sin revisar.
// Se consulta como mucho una vez por minuto.
let pendientesClave = { n: 0, hasta: 0 };
app.use(async (req, res, next) => {
  if (!req.session.usuario || req.session.usuario.rol !== 'admin' || req.method !== 'GET') return next();
  try {
    if (Date.now() > pendientesClave.hasta) {
      const { rows } = await pool.query("SELECT COUNT(*)::int AS n FROM recuperaciones WHERE estado = 'pendiente'");
      pendientesClave = { n: rows[0].n, hasta: Date.now() + 60000 };
    }
    res.locals.solicitudesClave = pendientesClave.n;
    res.locals.almacenesCreanAviso = await almacenesCrean(pool);
  } catch (err) {
    res.locals.solicitudesClave = 0;
  }
  next();
});
app.locals.olvidarPendientesClave = () => (pendientesClave.hasta = 0);

// A la jefa y al administrador: cuántas anulaciones esperan su aprobación.
let pendientesAnulacion = { n: 0, hasta: 0 };
app.use(async (req, res, next) => {
  const u = req.session.usuario;
  if (!u || (u.rol !== 'admin' && u.rol !== 'jefa') || req.method !== 'GET') return next();
  try {
    if (Date.now() > pendientesAnulacion.hasta) {
      const { rows } = await pool.query("SELECT COUNT(*)::int AS n FROM solicitudes_anulacion WHERE estado = 'pendiente'");
      pendientesAnulacion = { n: rows[0].n, hasta: Date.now() + 60000 };
    }
    res.locals.anulacionesPendientes = pendientesAnulacion.n;
  } catch (err) {
    res.locals.anulacionesPendientes = 0;
  }
  next();
});
app.locals.olvidarPendientesAnulacion = () => (pendientesAnulacion.hasta = 0);

// A la caja y a inventario: cuántos traslados le vienen en camino (hay que recibirlos).
app.use(async (req, res, next) => {
  const u = req.session.usuario;
  if (!u || !['almacen', 'inventario'].includes(u.rol) || req.method !== 'GET') return next();
  try {
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM traslados t JOIN almacenes d ON d.id = t.destino_id
        WHERE t.estado = 'en_camino' AND t.anulado = false
          AND ($1::int IS NULL OR t.destino_id = $1 OR d.bodega_de = $1)`,
      [u.almacenId || null]
    );
    res.locals.trasladosPorRecibir = rows[0].n;
  } catch (err) {
    res.locals.trasladosPorRecibir = 0;
  }
  next();
});

app.use('/', authRoutes);
app.use('/recuperar', recuperarRoutes);
app.use('/almacen', requireLogin(['almacen']), almacenRoutes);
app.use('/jefa/catalogo', requireLogin(['jefa', 'admin']), catalogoRoutes);
app.use('/jefa', requireLogin(['jefa', 'admin']), jefaRoutes);
// Inventario: existencias, kardex, entradas, salidas, conteos y traslados. Sin dinero.
app.use('/inventario', requireLogin(['inventario', 'jefa', 'admin', 'almacen']), inventarioRoutes);

app.get('/', (req, res) => {
  if (!req.session.usuario) return res.redirect('/login');
  if (req.session.usuario.rol === 'almacen') return res.redirect('/almacen');
  if (req.session.usuario.rol === 'inventario') return res.redirect('/inventario');
  // La jefa entra directo a las cajas: es lo que más mira.
  if (req.session.usuario.rol === 'jefa') return res.redirect('/jefa/cajas');
  return res.redirect('/jefa');
});

app.use((req, res) => {
  res.status(404).render('404');
});

// Un error inesperado en una pantalla: se anota y se muestra un aviso, sin tumbar el programa.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return;
  res.status(500).send('<p style="font-family:sans-serif;padding:24px">Ocurrió un error. Vuelve atrás e intenta de nuevo.</p>');
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Servidor escuchando en el puerto ${PORT}`);
});
