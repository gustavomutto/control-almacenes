const { Pool } = require('pg');
const { AsyncLocalStorage } = require('async_hooks');

// Railway inyecta DATABASE_URL automáticamente cuando se agrega un plugin de Postgres.
// En desarrollo local se puede usar un .env con DATABASE_URL propio.
const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  console.error('Falta la variable de entorno DATABASE_URL. Revisa tu archivo .env o las variables del servicio en Railway.');
  process.exit(1);
}

const useSsl = /sslmode=require/.test(connectionString) || process.env.PGSSL === 'true';

// La base también trabaja en la hora del negocio: así CURRENT_DATE y now() coinciden
// con el día real en Colombia y no con el del servidor (que corre en UTC).
const ZONA = process.env.ZONA_HORARIA || 'America/Bogota';

const pool = new Pool({
  connectionString,
  ssl: useSsl ? { rejectUnauthorized: false } : false,
  options: `-c timezone=${ZONA}`,
});

// Si la base se reinicia (Railway lo hace al actualizarla), las conexiones que estaban
// quietas se cortan. Sin esto el programa entero se caía; así solo se descarta esa
// conexión y la siguiente consulta abre una nueva.
pool.on('error', (err) => {
  console.error('Se perdió una conexión con la base (se abrirá otra):', err.message);
});

// Quién está trabajando: cada petición corre dentro de este contexto (ver server.js) y al
// tomar una conexión se le dice a la base, para que la bitácora anote quién hizo el cambio.
const contexto = new AsyncLocalStorage();
async function ponerUsuario(client) {
  const actual = contexto.getStore();
  const id = actual && actual.usuarioId ? String(actual.usuarioId) : '';
  if (client._usuarioBitacora === id) return;
  await client.query("SELECT set_config('app.usuario_id', $1, false)", [id]);
  client._usuarioBitacora = id;
}
const conectar = pool.connect.bind(pool);
const consultar = pool.query.bind(pool);
pool.connect = function (cb) {
  if (typeof cb === 'function') return conectar(cb);
  return conectar().then(async (client) => {
    try {
      await ponerUsuario(client);
    } catch (err) {
      client.release(err);
      throw err;
    }
    return client;
  });
};
pool.query = function (texto, valores, cb) {
  // Con callback (lo usa el guardado de sesiones) o sin nadie conectado: como siempre.
  if (typeof valores === 'function' || typeof cb === 'function' || !contexto.getStore()) return consultar(texto, valores, cb);
  return pool.connect().then(async (client) => {
    try {
      return await client.query(texto, valores);
    } finally {
      client.release();
    }
  });
};
pool.conUsuario = (usuarioId, fn) => contexto.run({ usuarioId: usuarioId || null }, fn);

module.exports = pool;
