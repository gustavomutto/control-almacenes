import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

// Una sola conexión compartida (en desarrollo, Next recarga módulos y no queremos abrir mil).
const global_ = globalThis as unknown as { __pool?: Pool };

function crearPool() {
  // El Pool no se conecta hasta la primera consulta, así que `next build` funciona sin base de datos.
  const url = process.env.DATABASE_URL;
  if (!url && process.env.NEXT_PHASE !== 'phase-production-build') {
    console.warn('Falta la variable DATABASE_URL');
  }
  return new Pool({
    connectionString: url,
    max: Number(process.env.DB_POOL_MAX ?? 10),
    // La URL pública de Railway (proxy TCP) acepta SSL; la interna no lo necesita.
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
  });
}

export const pool = global_.__pool ?? crearPool();
if (process.env.NODE_ENV !== 'production') global_.__pool = pool;

export const db = drizzle(pool, { schema });
export type DB = NodePgDatabase<typeof schema>;
/** Transacción o conexión normal: las funciones de negocio aceptan cualquiera. */
export type Tx = Parameters<Parameters<DB['transaction']>[0]>[0] | DB;
export { schema };
