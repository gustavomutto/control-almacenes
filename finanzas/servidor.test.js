import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Google y el correo se simulan con un servidor local
const mails = [], drive = new Map(); let revocado = false;
const falso = http.createServer(async (q, s) => {
  let b = ''; for await (const x of q) b += x; const j = o => s.end(JSON.stringify(o)), u = new URL(q.url, 'http://x');
  if (u.pathname === '/mail') { mails.push(JSON.parse(b)); return j({}) }
  if (u.pathname === '/token') { if (revocado) { s.statusCode = 400; return j({ error: 'invalid_grant' }) } return j({ access_token: 'A', refresh_token: 'R', scope: 'https://www.googleapis.com/auth/drive.file' }) }
  if (u.pathname.startsWith('/upload')) { const id = u.pathname.split('/files/')[1] || 'archivo' + drive.size; const p = b.split('\r\n\r\n'); drive.set(id, { name: JSON.parse(p[1].split('\r\n')[0]).name, body: p[2].split('\r\n')[0] }); return j({ id }) }
  const id = u.pathname.split('/files/')[1]; if (id) return s.end(drive.get(id).body);
  const n = /name='([^']+)'/.exec(u.searchParams.get('q'))?.[1]; j({ files: [...drive].filter(([, f]) => !n || f.name === n).map(([id, f]) => ({ id, name: f.name })) });
}); await new Promise(r => falso.listen(0, r)); const F = 'http://localhost:' + falso.address().port;
Object.assign(process.env, { DATOS: mkdtempSync(join(tmpdir(), 'fin-')), PORT: '0', USUARIO_INICIAL: 'gustavo', CLAVE_INICIAL: '123', RESEND_API_KEY: 'x', RESEND_URL: F + '/mail', GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'sec', GOOGLE_TOKEN_URL: F + '/token', GOOGLE_API_URL: F });
const { srv } = await import('./servidor.js'); if (!srv.listening) await new Promise(r => srv.once('listening', r));
const B = 'http://localhost:' + srv.address().port; after(() => { srv.close(); falso.close(); srv.closeAllConnections(); falso.closeAllConnections() });
let ck = '', ip = 1;
const api = async (r, b = {}, h = {}) => { const x = await fetch(B + '/api/' + r, { method: 'POST', headers: { origin: B, 'content-type': 'application/json', cookie: ck, 'x-real-ip': '10.0.0.' + ip, ...h }, body: JSON.stringify(b) }); const g = x.headers.get('set-cookie'); if (g) ck = g.split(';')[0]; return { st: x.status, ...(await x.json()) } };
const mov = { clase: 'gasto', monto: 5000, nombre: 'Pan', cat: 'Mercado', fecha: '2026-12-30', ts: 1 };

test('acceso y cambio obligatorio de la contraseña inicial', async () => {
  assert.equal((await api('sync')).st, 401);
  assert.equal((await api('entrar', { usuario: 'gustavo', clave: '124' })).st, 401);
  assert.equal((await api('entrar', { usuario: 'gustavo', clave: '123' }, { origin: 'https://otro.com' })).st, 403);
  assert.equal((await api('entrar', { usuario: 'Gustavo', clave: '123' })).debeCambiar, true);
  assert.equal((await api('sync')).st, 403);
  assert.equal((await api('clave', { actual: '123', nueva: 'corta' })).st, 400);
  const vieja = ck; assert.equal((await api('clave', { actual: '123', nueva: 'clave-nueva-1' })).debeCambiar, false);
  assert.equal((await api('yo', {}, { cookie: vieja })).st, 401);
});
test('guarda, repite sin duplicar, rechaza lo inválido y borra', async () => {
  const r = await api('sync', { ops: [{ c: 'm', id: 'a1', d: { ...mov, extra: 1 } }, { c: 'm', id: 'a1', d: mov }, { c: 'm', id: 'x', d: { ...mov, monto: -1 } }, { c: 'm', id: '../x', d: mov }, { c: 'p', id: 'p1', d: { clase: 'ingreso', nombre: 'Salario', monto: 10, frec: 'quincenal', d1: 15, d2: 30, desde: '2026-12' } }] });
  assert.equal(r.malos, 2); assert.deepEqual(r.datos.m, { a1: mov }); assert.equal(r.datos.p.p1.d2, 30);
  await api('sync', { ops: [{ c: 'm', id: 'b', d: mov }] }); assert.deepEqual(Object.keys((await api('sync', { ops: [{ c: 'm', id: 'b', d: null }] })).datos.m), ['a1']);
});
test('restablecer con código por correo', async () => {
  assert.equal((await api('correo', { correo: 'yo@ejemplo.com', actual: 'mal' })).st, 400);
  await api('correo', { correo: 'yo@ejemplo.com', actual: 'clave-nueva-1' }); const cod = () => /\d{6}/.exec(mails.at(-1).text)[0];
  assert.equal((await api('correo/verificar', { codigo: cod() })).correo, 'yo@ejemplo.com');
  const n = mails.length; await api('restablecer/pedir', { usuario: 'otro' }); assert.equal(mails.length, n);
  await api('restablecer/pedir', { usuario: 'gustavo' }); while (mails.length === n) await new Promise(r => setTimeout(r, 10));
  const c = cod(), malo = c === '000000' ? '111111' : '000000';
  assert.equal((await api('restablecer', { usuario: 'gustavo', codigo: malo, nueva: 'clave-nueva-2' })).st, 400);
  assert.equal((await api('restablecer', { usuario: 'gustavo', codigo: c, nueva: 'clave-nueva-2' })).st, 200);
  assert.equal((await api('restablecer', { usuario: 'gustavo', codigo: c, nueva: 'clave-nueva-3' })).st, 400);
});
test('un código se bloquea tras cinco fallos', async () => {
  ip = 2; const n = mails.length; await api('restablecer/pedir', { usuario: 'gustavo' }); while (mails.length === n) await new Promise(r => setTimeout(r, 10));
  const c = /\d{6}/.exec(mails.at(-1).text)[0]; for (let i = 0; i < 5; i++) await api('restablecer', { usuario: 'gustavo', codigo: c === '000000' ? '111111' : '000000', nueva: 'clave-nueva-9' });
  assert.equal((await api('restablecer', { usuario: 'gustavo', codigo: c, nueva: 'clave-nueva-9' })).st, 400);
});
test('código de recuperación de un solo uso', async () => {
  ip = 3; const { codigo } = await api('recuperacion', { actual: 'clave-nueva-2' });
  assert.equal((await api('restablecer', { usuario: 'gustavo', codigo: codigo.toLowerCase(), nueva: 'clave-nueva-4' })).st, 200);
  assert.equal((await api('restablecer', { usuario: 'gustavo', codigo, nueva: 'clave-nueva-5' })).st, 400);
});
test('Drive: conecta, copia una vez al día, lista, lee y detecta permiso retirado', async () => {
  const { url } = await api('drive/conectar'), st = new URL(url).searchParams.get('state');
  const v = (s, cookie = ck) => fetch(`${B}/api/drive/volver?code=1&state=${s}`, { redirect: 'manual', headers: { cookie } }).then(r => r.headers.get('location'));
  assert.equal(await v('falso'), '/#drive-error'); assert.equal(await v(st), '/#drive-ok');
  assert.ok((await api('drive/copiar')).drive.ultima); assert.equal(drive.size, 1);
  const { files } = await api('drive/copias'); assert.deepEqual((await api('drive/leer', { id: files[0].id })).datos.m, { a1: mov });
  revocado = true; assert.equal((await api('drive/copiar')).st, 400); assert.ok((await api('yo')).drive.error);
});
test('bloquea la fuerza bruta y no expone archivos', async () => {
  ip = 9; let s; for (let i = 0; i < 9; i++) s = (await api('entrar', { usuario: 'gustavo', clave: 'x' })).st; assert.equal(s, 429);
  assert.equal((await fetch(B + '/../servidor.js')).status, 404); assert.equal((await fetch(B + '/api/constructor', { method: 'POST', headers: { origin: B, 'content-type': 'application/json', cookie: ck }, body: '{}' })).status, 404);
});
