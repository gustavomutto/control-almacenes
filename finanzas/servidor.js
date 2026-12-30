// Mis finanzas: servidor sin dependencias. Un solo usuario, SQLite en $DATOS.
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync, mkdirSync } from 'node:fs';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import * as c from 'node:crypto';

const E = process.env, DIR = E.DATOS || './datos', PUB = join(import.meta.dirname, 'publico');
mkdirSync(DIR, { recursive: true });
const db = new DatabaseSync(join(DIR, 'finanzas.db'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
CREATE TABLE IF NOT EXISTS ajustes(k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sesiones(h TEXT PRIMARY KEY, vence INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS docs(col TEXT, id TEXT, data TEXT NOT NULL, PRIMARY KEY(col,id));`);
const lee = k => { const r = db.prepare('SELECT v FROM ajustes WHERE k=?').get(k); return r ? JSON.parse(r.v) : null };
const pon = (k, v) => v === null ? db.prepare('DELETE FROM ajustes WHERE k=?').run(k)
  : db.prepare('INSERT INTO ajustes VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, JSON.stringify(v));

/* --- claves y códigos --- */
const scrypt = promisify(c.scrypt), sha = s => c.createHash('sha256').update(s).digest('hex');
const igual = (a, b) => c.timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));
async function cifra(clave) { const sal = c.randomBytes(16).toString('hex'); return { sal, h: (await scrypt(clave, sal, 64)).toString('hex') } }
async function valida(clave) { const k = lee('clave'); return igual((await scrypt(String(clave ?? '').slice(0, 200), k.sal, 64)).toString('hex'), k.h) }
if (!lee('clave')) { pon('usuario', E.USUARIO_INICIAL || 'usuario'); pon('debeCambiar', true); pon('clave', await cifra(E.CLAVE_INICIAL || '123')) }

class Err extends Error { constructor(st, m) { super(m); this.st = st } }
const topes = new Map();
function limite(k, max, min) { // cuenta intentos por ventana de tiempo
  const t = Date.now(), r = topes.get(k);
  if (topes.size > 5000) for (const [i, x] of topes) if (x.v < t) topes.delete(i);
  if (!r || r.v < t) return void topes.set(k, { n: 1, v: t + min * 6e4 });
  if (++r.n > max) throw new Err(429, 'Demasiados intentos. Espera unos minutos y vuelve a probar.');
}
const nuevaOk = n => { if (typeof n !== 'string' || n.length < 8 || n.length > 200) throw new Err(400, 'La contraseña nueva debe tener al menos 8 caracteres.') };

function creaCodigo(k, extra) { const codigo = String(c.randomInt(1e6)).padStart(6, '0'); pon(k, { ...extra, h: sha(codigo), vence: Date.now() + 6e5, n: 0 }); return codigo }
function usaCodigo(k, codigo) {
  const x = lee(k); if (!x || x.vence < Date.now() || x.n >= 5) return null;
  if (!igual(sha(String(codigo).trim()), x.h)) { pon(k, { ...x, n: x.n + 1 }); return null }
  pon(k, null); return x;
}
async function correo(para, codigo) {
  const r = await fetch(E.RESEND_URL || 'https://api.resend.com/emails', { method: 'POST', signal: AbortSignal.timeout(15e3),
    headers: { authorization: 'Bearer ' + E.RESEND_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ from: E.CORREO_REMITENTE || 'Mis finanzas <onboarding@resend.dev>', to: [para], subject: 'Tu código de verificación',
      text: `Tu código de Mis finanzas es ${codigo}\n\nVence en 10 minutos. Si no lo pediste, ignora este mensaje.` }) });
  if (!r.ok) { console.error('correo', r.status); throw new Err(502, 'No se pudo enviar el correo. Revisa la configuración del envío.') }
}

/* --- sesiones --- */
const DIAS = 90, token = q => /(?:^|;\s*)fin=([\w-]+)/.exec(q.headers.cookie || '')?.[1];
const sesion = q => { const t = token(q); return !!t && !!db.prepare('SELECT 1 FROM sesiones WHERE h=? AND vence>?').get(sha(t), Date.now()) };
const galleta = (q, v, s) => `fin=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${s}${q.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;
function abre(q, s) {
  const t = c.randomBytes(32).toString('base64url');
  db.prepare('DELETE FROM sesiones WHERE vence<?').run(Date.now());
  db.prepare('INSERT INTO sesiones VALUES(?,?)').run(sha(t), Date.now() + DIAS * 864e5);
  s.setHeader('set-cookie', galleta(q, t, DIAS * 86400));
}

/* --- datos --- */
const txt = (v, n) => typeof v === 'string' && v.length <= n, dia = v => Number.isInteger(v) && v >= 1 && v <= 31;
function limpia(col, d) { // devuelve solo los campos conocidos, o null si el registro no es válido
  if (!d || !['gasto', 'ingreso'].includes(d.clase) || !Number.isFinite(d.monto) || d.monto <= 0 || d.monto > 1e12 || !txt(d.nombre ?? '', 200)) return null;
  const g = d.clase === 'gasto', o = { clase: d.clase, monto: d.monto, nombre: d.nombre ?? '' };
  if (g) { if (!txt(d.cat, 60) || !d.cat) return null; o.cat = d.cat }
  if (col === 'm') {
    if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(d.fecha)) return null;
    return { ...o, fecha: d.fecha, ts: Number(d.ts) || 0, ...(txt(d.prog, 80) && d.prog && { prog: d.prog }) };
  }
  if (!dia(d.d1) || d.frec === 'quincenal' && !dia(d.d2) || !/^\d{4}-\d\d$/.test(d.desde)) return null;
  return { ...o, frec: d.frec === 'quincenal' ? 'quincenal' : 'mensual', d1: d.d1, ...(d.frec === 'quincenal' && { d2: d.d2 }), desde: d.desde };
}
const todo = () => { const o = { m: {}, p: {} }; for (const r of db.prepare('SELECT * FROM docs').all()) o[r.col][r.id] = JSON.parse(r.data); return o };
function aplica(ops) {
  if (!Array.isArray(ops) || ops.length > 1000) throw new Err(400, 'Datos no válidos.');
  let malos = 0; db.exec('BEGIN');
  try {
    for (const o of ops) {
      if (!o || !['m', 'p'].includes(o.c) || !/^[\w-]{1,80}$/.test(o.id)) { malos++; continue }
      if (o.d === null) { db.prepare('DELETE FROM docs WHERE col=? AND id=?').run(o.c, o.id); continue }
      const d = limpia(o.c, o.d); if (!d) { malos++; continue }
      db.prepare('INSERT INTO docs VALUES(?,?,?) ON CONFLICT(col,id) DO UPDATE SET data=excluded.data').run(o.c, o.id, JSON.stringify(d));
    }
    if (ops.length) pon('cambio', Date.now());
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e }
  return malos;
}
const copia = () => ({ app: 'mis-finanzas', version: 1, fecha: new Date().toISOString(), datos: todo() });

/* --- Google Drive (permiso drive.file: solo ve los archivos que esta app crea) --- */
const G = E.GOOGLE_CLIENT_ID && E.GOOGLE_CLIENT_SECRET, GT = E.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token', GA = E.GOOGLE_API_URL || 'https://www.googleapis.com';
const llave = () => c.createHash('sha256').update('drive:' + E.GOOGLE_CLIENT_SECRET).digest();
const sella = s => { const iv = c.randomBytes(12), k = c.createCipheriv('aes-256-gcm', llave(), iv), b = Buffer.concat([k.update(s), k.final()]); return Buffer.concat([iv, k.getAuthTag(), b]).toString('base64') };
const abreS = s => { const b = Buffer.from(s, 'base64'), k = c.createDecipheriv('aes-256-gcm', llave(), b.subarray(0, 12)); k.setAuthTag(b.subarray(12, 28)); return k.update(b.subarray(28), null, 'utf8') + k.final('utf8') };
const base = q => E.URL_PUBLICA || (E.RAILWAY_PUBLIC_DOMAIN ? 'https://' + E.RAILWAY_PUBLIC_DOMAIN : 'http://' + q.headers.host);
const estados = new Map();
const pideToken = async p => { const r = await fetch(GT, { method: 'POST', signal: AbortSignal.timeout(15e3), body: new URLSearchParams({ client_id: E.GOOGLE_CLIENT_ID, client_secret: E.GOOGLE_CLIENT_SECRET, ...p }) }); const j = await r.json().catch(() => ({})); return r.ok ? j : { error: j.error || 'http ' + r.status } };
async function acceso() {
  const d = lee('drive'); if (!G || !d) throw new Err(400, 'Google Drive no está conectado.');
  const j = await pideToken({ grant_type: 'refresh_token', refresh_token: abreS(d.t) });
  if (j.error === 'invalid_grant') { pon('drive', { ...d, error: 'Google retiró el permiso. Vuelve a conectar Drive.' }); throw new Err(400, 'Google retiró el permiso. Vuelve a conectar Drive.') }
  if (!j.access_token) throw new Err(502, 'Google Drive no respondió. Inténtalo más tarde.');
  return j.access_token;
}
async function g(tk, ruta, o = {}) {
  const r = await fetch(GA + ruta, { ...o, signal: AbortSignal.timeout(3e4), headers: { authorization: 'Bearer ' + tk, ...o.headers } });
  if (!r.ok) { console.error('drive', r.status); throw new Err(502, 'Google Drive no aceptó la operación. Inténtalo más tarde.') } return r.json();
}
let enCurso = null;
const aDrive = () => enCurso ??= (async () => {
  const cambio = lee('cambio') || 0, tk = await acceso(), name = `mis-finanzas-${new Date().toLocaleDateString('sv', { timeZone: E.TZ || 'America/Bogota' })}.json`;
  const q = encodeURIComponent(`name='${name}' and trashed=false`), { files } = await g(tk, `/drive/v3/files?q=${q}&fields=files(id)`);
  const lim = 'x' + c.randomUUID(), id = files[0]?.id, body = `--${lim}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, mimeType: 'application/json' })}\r\n--${lim}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(copia())}\r\n--${lim}--`;
  await g(tk, `/upload/drive/v3/files${id ? '/' + id : ''}?uploadType=multipart&fields=id`, { method: id ? 'PATCH' : 'POST', headers: { 'content-type': 'multipart/related; boundary=' + lim }, body });
  const d = lee('drive'); if (d) pon('drive', { t: d.t, ultima: Date.now(), cambio });
})().finally(() => enCurso = null);
setInterval(() => { // copia automática diaria, solo si algo cambió
  const d = lee('drive'); if (G && d && !d.error && (lee('cambio') || 0) > (d.cambio || 0) && Date.now() - (d.ultima || 0) > 20 * 36e5) aDrive().catch(e => console.error('copia automática:', e.message));
}, E.CADA_MS ? +E.CADA_MS : 6e5).unref();

/* --- rutas --- */
const yo = () => { const d = lee('drive'); return { usuario: lee('usuario'), debeCambiar: !!lee('debeCambiar'), correo: lee('correo'), envio: !!E.RESEND_API_KEY, recuperacion: !!lee('recuperacion'), drive: { listo: !!G, conectado: !!d, ultima: d?.ultima || null, error: d?.error || null } } };
const pideClave = async (ip, x) => { limite('c' + ip, 8, 15); if (!await valida(x)) throw new Err(400, 'La contraseña actual no es correcta.') };
const publicas = {
  async entrar(q, s, b, ip) {
    limite('e' + ip, 8, 15); const ok = await valida(b.clave);
    if (!ok || String(b.usuario ?? '').trim().toLowerCase() !== lee('usuario').toLowerCase()) throw new Err(401, 'Usuario o contraseña incorrectos.');
    topes.delete('e' + ip); abre(q, s); return yo();
  },
  async 'restablecer/pedir'(q, s, b, ip) {
    limite('r' + ip, 5, 60); limite('r*', 10, 60);
    if (String(b.usuario ?? '').trim().toLowerCase() === lee('usuario').toLowerCase() && lee('correo') && E.RESEND_API_KEY) correo(lee('correo'), creaCodigo('cod-clave')).catch(e => console.error(e.message));
    return {}; // misma respuesta siempre: no revela si el usuario existe
  },
  async restablecer(q, s, b, ip) {
    limite('v' + ip, 10, 60); nuevaOk(b.nueva);
    const cod = String(b.codigo ?? '').replace(/[\s-]/g, '').toUpperCase(), rec = lee('recuperacion');
    const ok = String(b.usuario ?? '').trim().toLowerCase() === lee('usuario').toLowerCase() && (/^\d{6}$/.test(cod) ? !!usaCodigo('cod-clave', cod) : !!rec && igual(sha(cod), rec));
    if (!ok) throw new Err(400, 'El código no es correcto o ya venció.');
    if (!/^\d{6}$/.test(cod)) pon('recuperacion', null);
    pon('clave', await cifra(b.nueva)); pon('debeCambiar', null); db.exec('DELETE FROM sesiones'); abre(q, s); return yo();
  },
};
const privadas = {
  yo: async () => yo(),
  async salir(q, s) { db.prepare('DELETE FROM sesiones WHERE h=?').run(sha(token(q))); s.setHeader('set-cookie', galleta(q, '', 0)); return {} },
  async clave(q, s, b, ip) {
    nuevaOk(b.nueva); await pideClave(ip, b.actual); if (b.nueva === b.actual) throw new Err(400, 'La contraseña nueva debe ser distinta.');
    pon('clave', await cifra(b.nueva)); pon('debeCambiar', null); db.exec('DELETE FROM sesiones'); abre(q, s); return yo();
  },
};
const conClave = { // exigen haber cambiado la contraseña inicial
  async sync(q, s, b) { const malos = aplica(b.ops ?? []); return { datos: todo(), malos } },
  async correo(q, s, b, ip) {
    if (!E.RESEND_API_KEY) throw new Err(400, 'El envío de correos no está configurado.');
    const m = String(b.correo ?? '').trim(); if (!/^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(m) || m.length > 200) throw new Err(400, 'Escribe un correo válido.');
    await pideClave(ip, b.actual); limite('m*', 5, 60); await correo(m, creaCodigo('cod-correo', { m })); return {};
  },
  async 'correo/verificar'(q, s, b) { const x = usaCodigo('cod-correo', b.codigo ?? ''); if (!x) throw new Err(400, 'El código no es correcto o ya venció.'); pon('correo', x.m); return yo() },
  async recuperacion(q, s, b, ip) {
    await pideClave(ip, b.actual); const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', k = Array.from({ length: 20 }, () => A[c.randomInt(32)]).join('');
    pon('recuperacion', sha(k)); return { codigo: k.match(/.{5}/g).join('-') };
  },
  async 'drive/conectar'(q, s, b) {
    if (!G) throw new Err(400, 'Google Drive no está configurado.');
    const e = c.randomBytes(24).toString('base64url'); for (const [k, v] of estados) if (v.v < Date.now()) estados.delete(k);
    estados.set(e, { s: sha(token(q)), v: Date.now() + 6e5 });
    return { url: 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({ client_id: E.GOOGLE_CLIENT_ID, redirect_uri: base(q) + '/api/drive/volver', response_type: 'code', scope: 'https://www.googleapis.com/auth/drive.file', access_type: 'offline', prompt: 'consent', state: e }) };
  },
  async 'drive/copiar'() { await aDrive(); return yo() },
  async 'drive/quitar'() { pon('drive', null); return yo() },
  async 'drive/copias'() { const { files } = await g(await acceso(), '/drive/v3/files?' + new URLSearchParams({ q: "name contains 'mis-finanzas-' and trashed=false", orderBy: 'name desc', pageSize: '60', fields: 'files(id,name)' })); return { files } },
  async 'drive/leer'(q, s, b) { if (!/^[\w-]{5,200}$/.test(b.id)) throw new Err(400, 'Copia no válida.'); return g(await acceso(), `/drive/v3/files/${b.id}?alt=media`) },
};
async function vuelveDrive(q, s, u) {
  const e = estados.get(u.searchParams.get('state')); estados.delete(u.searchParams.get('state')); let r = 'drive-error';
  if (e && e.v > Date.now() && sesion(q) && e.s === sha(token(q)) && u.searchParams.get('code')) {
    const j = await pideToken({ grant_type: 'authorization_code', code: u.searchParams.get('code'), redirect_uri: base(q) + '/api/drive/volver' });
    if (j.refresh_token && String(j.scope).includes('drive.file')) { pon('drive', { t: sella(j.refresh_token) }); r = 'drive-ok'; await aDrive().catch(x => console.error(x.message)) }
  }
  s.writeHead(302, { location: '/#' + r }).end();
}

/* --- servidor --- */
const TIPO = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const arch = Object.fromEntries(readdirSync(PUB).map(f => ['/' + f, { b: readFileSync(join(PUB, f)), t: TIPO[extname(f)] }])); arch['/'] = arch['/index.html'];
const cuerpo = async q => { let n = 0; const p = []; for await (const x of q) { if ((n += x.length) > 4e6) throw new Err(413, 'Demasiados datos.'); p.push(x) } try { const o = JSON.parse(Buffer.concat(p).toString() || '{}'); if (o && typeof o === 'object') return o } catch { } throw new Err(400, 'Datos no válidos.') };
export const srv = http.createServer(async (q, s) => {
  s.setHeader('x-content-type-options', 'nosniff'); s.setHeader('referrer-policy', 'same-origin'); s.setHeader('strict-transport-security', 'max-age=31536000');
  s.setHeader('content-security-policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try {
    const u = new URL(q.url, 'http://x'), ruta = u.pathname;
    if (ruta === '/api/salud') { db.prepare('SELECT 1').get(); return void s.end('ok') }
    if (ruta === '/api/drive/volver' && q.method === 'GET') return await vuelveDrive(q, s, u);
    if (ruta.startsWith('/api/')) {
      s.setHeader('cache-control', 'no-store'); const k = ruta.slice(5);
      if (q.method !== 'POST') throw new Err(405, 'Método no permitido.');
      let o = null; try { o = new URL(q.headers.origin).host } catch { }
      if (o !== q.headers.host || !/^application\/json/.test(q.headers['content-type'] || '')) throw new Err(403, 'Solicitud no permitida.');
      const ip = String(q.headers['x-real-ip'] || q.socket.remoteAddress);
      let f = Object.hasOwn(publicas, k) && publicas[k];
      if (!f) {
        if (!sesion(q)) throw new Err(401, 'Inicia sesión.');
        f = Object.hasOwn(privadas, k) && privadas[k];
        if (!f && Object.hasOwn(conClave, k)) { if (lee('debeCambiar')) throw new Err(403, 'Primero cambia la contraseña inicial.'); f = conClave[k] }
        if (!f) throw new Err(404, 'No existe.');
      }
      const r = JSON.stringify(await f(q, s, await cuerpo(q), ip)); s.setHeader('content-type', 'application/json'); return void s.end(r);
    }
    const a = Object.hasOwn(arch, ruta) && arch[ruta]; if (!a || !['GET', 'HEAD'].includes(q.method)) return void s.writeHead(404).end('No encontrado');
    s.setHeader('content-type', a.t); s.setHeader('cache-control', ruta.endsWith('.woff2') ? 'public,max-age=31536000,immutable' : 'no-cache'); s.end(a.b);
  } catch (e) {
    if (!(e instanceof Err)) console.error(e);
    if (!s.headersSent) s.writeHead(e.st || 500, { 'content-type': 'application/json' }); s.end(JSON.stringify({ error: e instanceof Err ? e.message : 'Algo falló en el servidor. Inténtalo de nuevo.' }));
  }
});
srv.listen(E.PORT || 3000, () => console.log('Mis finanzas en el puerto', srv.address().port));
process.on('SIGTERM', () => { srv.close(() => { db.close(); process.exit(0) }); srv.closeIdleConnections(); setTimeout(() => process.exit(0), 5e3).unref() });
