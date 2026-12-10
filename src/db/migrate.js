const fs = require('fs');
const path = require('path');
require('dotenv').config();
const pool = require('./pool');

// Antes de pasar una base vieja a la versión con catálogo general y control de inventario,
// se guarda una copia de TODAS sus tablas dentro de la misma base (esquema «respaldo_antes_catalogo»).
// Solo pasa una vez: si la base ya tiene la versión nueva, o la copia ya existe, no se toca nada.
// Para volver atrás bastaría con copiar esas tablas de vuelta.
async function respaldarSiEsVieja(client) {
  const { rows } = await client.query(
    `SELECT to_regclass('public.usuarios') IS NOT NULL AS hay_datos,
            to_regclass('public.catalogo_excluidos') IS NOT NULL AS ya_nueva,
            EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name = 'respaldo_antes_catalogo') AS ya_respaldo`
  );
  const r = rows[0];
  if (!r.hay_datos || r.ya_nueva || r.ya_respaldo) return;
  const { rows: tablas } = await client.query(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`
  );
  await client.query('BEGIN');
  await client.query('CREATE SCHEMA respaldo_antes_catalogo');
  let filas = 0;
  for (const { table_name: t } of tablas) {
    const res = await client.query(`CREATE TABLE respaldo_antes_catalogo."${t}" AS TABLE public."${t}"`);
    filas += res.rowCount || 0;
  }
  await client.query('COMMIT');
  console.log(`Copia de seguridad hecha: ${tablas.length} tablas, ${filas} filas, en el esquema respaldo_antes_catalogo.`);
}

async function migrate() {
  const client = await pool.connect();
  try {
    await respaldarSiEsVieja(client);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await pool.query(schema);
  console.log('Migración aplicada correctamente.');
  await pool.end();
}

migrate().catch((err) => {
  console.error('Error al migrar:', err);
  process.exit(1);
});
