/** Aplica las migraciones pendientes de la carpeta /drizzle. Railway lo corre antes de cada despliegue. */
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';

async function main() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
  });
  await migrate(drizzle(pool), { migrationsFolder: './drizzle' });
  await pool.end();
  console.log('Migraciones aplicadas.');
}

main().catch((err) => {
  console.error('Error en migraciones:', err);
  process.exit(1);
});
