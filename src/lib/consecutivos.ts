import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db';

/**
 * Toma el siguiente número del almacén para facturas, cotizaciones o entradas.
 * La fila queda bloqueada hasta que termine la transacción: dos cajas que facturan al mismo
 * tiempo nunca reciben el mismo número ni dejan huecos si una falla.
 */
export async function tomarNumero(tx: Tx, almacenId: number, tipo: 'FACTURA' | 'COTIZACION' | 'ENTRADA') {
  const r = await tx.execute<{ numero: number }>(sql`
    INSERT INTO consecutivos (almacen_id, tipo, siguiente) VALUES (${almacenId}, ${tipo}, 2)
    ON CONFLICT (almacen_id, tipo) DO UPDATE SET siguiente = consecutivos.siguiente + 1
    RETURNING siguiente - 1 AS numero`);
  return Number(r.rows[0].numero);
}
