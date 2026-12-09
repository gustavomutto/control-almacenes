// Recuperar clave o usuario (pantallas públicas: no hace falta haber entrado).
const express = require('express');
const pool = require('../db/pool');
const rec = require('../lib/recuperar');

const router = express.Router();
// Si algo falla adentro, el error va al manejador general en vez de dejar la página colgada.
const a = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Estas pantallas llevan enlaces secretos: que el navegador no los mande a otras páginas
// ni los guarde en caché.
router.use((req, res, next) => {
  res.set('Referrer-Policy', 'no-referrer');
  res.set('Cache-Control', 'no-store');
  next();
});

const mensaje = (res, datos, estado = 200) =>
  res.status(estado).render('recuperar/mensaje', { tipo: 'ok', boton: { url: '/login', texto: 'Volver a entrar' }, ...datos });

router.get('/', (req, res) => {
  res.render('recuperar/pedir', { error: null, escrito: '', contacto: '' });
});

router.post('/', a(async (req, res) => {
  const { escrito, contacto } = req.body;
  try {
    const r = await rec.crearSolicitud(pool, { escrito, contacto, ip: req.ip, base: rec.urlBase(req) });
    if (r.error) return res.status(400).render('recuperar/pedir', { error: r.error, escrito: escrito || '', contacto: contacto || '' });
    mensaje(res, {
      titulo: 'Solicitud enviada',
      texto: r.repetida
        ? 'Ya habías hecho esta solicitud hace poco. El administrador la tiene; cuando la apruebe te pasará el link.'
        : 'El administrador recibió tu solicitud. Cuando la apruebe te pasará un link para que pongas tu clave nueva y veas tu usuario.',
    });
  } catch (err) {
    console.error(err);
    res.status(500).render('recuperar/pedir', { error: 'Ocurrió un error. Intenta de nuevo.', escrito: escrito || '', contacto: contacto || '' });
  }
}));

// ---------- El administrador aprueba desde su correo ----------
// Abrir el enlace solo muestra la solicitud: aprobar es un botón aparte. Así, si el correo
// revisa los enlaces por su cuenta (Gmail lo hace a veces), no aprueba nada sin querer.
async function cargarParaAprobar(req, res) {
  const s = await rec.porTokenAprobar(pool, req.params.token);
  if (!s) {
    mensaje(res, { tipo: 'error', titulo: 'Enlace no válido', texto: 'Este enlace no existe o está incompleto. Revisa que lo hayas copiado completo.' }, 404);
    return null;
  }
  if (s.estado !== 'pendiente') {
    const como = { aprobada: 'aprobada', usada: 'aprobada (y ya se usó el link)', rechazada: 'rechazada' }[s.estado];
    mensaje(res, { tipo: 'ok', titulo: 'Ya estaba decidida', texto: `Esta solicitud ya fue ${como}. Puedes verla en «Almacenes y usuarios».` });
    return null;
  }
  if (s.vencida_solicitud) {
    mensaje(res, { tipo: 'error', titulo: 'Enlace vencido', texto: 'Este enlace ya venció. Si la persona todavía lo necesita, apruébala desde «Almacenes y usuarios» o pídele que haga la solicitud otra vez.' }, 410);
    return null;
  }
  return s;
}

router.get('/aprobar/:token', a(async (req, res) => {
  const s = await cargarParaAprobar(req, res);
  if (!s) return;
  res.render('recuperar/aprobar', {
    s,
    accion: `/recuperar/aprobar/${req.params.token}`,
    usuarios: s.usuario_id ? [] : await rec.usuariosParaEscoger(pool),
    error: null,
  });
}));

router.post('/aprobar/:token', a(async (req, res) => {
  const s = await cargarParaAprobar(req, res);
  if (!s) return;
  const decididoPor = req.session.usuario && req.session.usuario.rol === 'admin' ? req.session.usuario.id : null;
  if (req.body.accion === 'rechazar') {
    await rec.rechazar(pool, { id: s.id, decididoPor });
    return mensaje(res, { titulo: 'Solicitud rechazada', texto: 'Listo, no se cambió nada. Ese enlace ya no sirve.' });
  }
  const r = await rec.aprobar(pool, { id: s.id, usuarioId: req.body.usuario_id, decididoPor, base: rec.urlBase(req), porCorreo: true });
  if (r.error) {
    return res.status(400).render('recuperar/aprobar', {
      s,
      accion: `/recuperar/aprobar/${req.params.token}`,
      usuarios: s.usuario_id ? [] : await rec.usuariosParaEscoger(pool),
      error: r.error,
    });
  }
  res.render('recuperar/link', { r, horas: rec.HORAS_LINK, conBarra: false });
}));

// ---------- La persona pone su clave nueva ----------
router.get('/clave/:token', a(async (req, res) => {
  const s = await rec.porTokenClave(pool, req.params.token);
  if (!s) return mensaje(res, { tipo: 'error', titulo: 'Este link ya no sirve', texto: 'Ya se usó o venció. Pide uno nuevo con «¿Olvidaste tu clave?» en la pantalla de entrada.', boton: { url: '/recuperar', texto: 'Pedir otro link' } }, 410);
  res.render('recuperar/clave', { s, error: null, minimo: rec.CLAVE_MINIMA });
}));

router.post('/clave/:token', a(async (req, res) => {
  const r = await rec.cambiarClave(pool, { token: req.params.token, clave: req.body.clave, repetir: req.body.repetir });
  if (r.error === 'vencido') return mensaje(res, { tipo: 'error', titulo: 'Este link ya no sirve', texto: 'Ya se usó o venció. Pide uno nuevo.', boton: { url: '/recuperar', texto: 'Pedir otro link' } }, 410);
  if (r.error) return res.status(400).render('recuperar/clave', { s: r.s, error: r.error, minimo: rec.CLAVE_MINIMA });
  // Si alguien tenía la sesión abierta en este navegador, se cierra para entrar con la nueva.
  req.session.regenerate(() => res.redirect('/login?ok=clave&u=' + encodeURIComponent(r.usuario)));
}));

module.exports = router;
