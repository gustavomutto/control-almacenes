/**
 * Movimientos de inventario. Todo cambio de existencias pasa por aquí y deja su renglón en
 * el kardex con el saldo que quedó.
 *
 * Costo promedio ponderado por almacén:
 *   al entrar mercancía  → costo = (cant_actual × costo_actual + cant_entra × costo_entra) / (cant_actual + cant_entra)
 *   al vender            → sale al costo promedio vigente (y ese costo queda copiado en la factura)
 */
import 'server-only';
import { sql } from 'drizzle-orm';
import type { Tx } from '@/db';
import { ErrorNegocio } from './usuario';

type Mov = {
  almacenId: number;
  productoId: number;
  delta: number; // + entra, − sale
  tipo: 'ENTRADA' | 'VENTA' | 'ANULACION_VENTA' | 'AJUSTE';
  costoUnit?: number; // para entradas: el costo de compra
  facturaId?: number;
  entradaId?: number;
  nota?: string;
  usuarioId: number;
  permitirNegativo?: boolean;
  nombreProducto?: string;
};

/** Aplica el movimiento y devuelve el costo unitario con el que salió/entró. */
export async function moverInventario(tx: Tx, m: Mov): Promise<{ costoUnit: number; saldo: number }> {
  // Asegura la fila y la bloquea (dos ventas simultáneas del mismo producto esperan su turno).
  await tx.execute(sql`
    INSERT INTO existencias (almacen_id, producto_id) VALUES (${m.almacenId}, ${m.productoId})
    ON CONFLICT (almacen_id, producto_id) DO NOTHING`);
  const r = await tx.execute<{ cantidad: string; costo_promedio: string }>(sql`
    SELECT cantidad, costo_promedio FROM existencias
    WHERE almacen_id = ${m.almacenId} AND producto_id = ${m.productoId} FOR UPDATE`);
  const actual = Number(r.rows[0].cantidad);
  const costoActual = Number(r.rows[0].costo_promedio);
  const nueva = Math.round((actual + m.delta) * 1000) / 1000;

  if (m.delta < 0 && nueva < 0 && !m.permitirNegativo) {
    throw new ErrorNegocio(
      `No hay suficiente ${m.nombreProducto ?? 'producto'}: hay ${actual} y se necesitan ${-m.delta}.`,
    );
  }

  let costoNuevo = costoActual;
  let costoMov = costoActual;
  if (m.delta > 0 && m.costoUnit !== undefined) {
    costoMov = m.costoUnit;
    // Si lo que había era cero o negativo, el costo pasa a ser el de la entrada.
    costoNuevo = actual > 0 ? (actual * costoActual + m.delta * m.costoUnit) / (actual + m.delta) : m.costoUnit;
    costoNuevo = Math.round(costoNuevo * 100) / 100;
  }

  await tx.execute(sql`
    UPDATE existencias SET cantidad = ${nueva}, costo_promedio = ${costoNuevo}
    WHERE almacen_id = ${m.almacenId} AND producto_id = ${m.productoId}`);

  await tx.execute(sql`
    INSERT INTO movimientos (almacen_id, producto_id, tipo, cantidad, costo_unit, saldo, factura_id, entrada_id, nota, usuario_id)
    VALUES (${m.almacenId}, ${m.productoId}, ${m.tipo}, ${m.delta}, ${costoMov}, ${nueva},
            ${m.facturaId ?? null}, ${m.entradaId ?? null}, ${m.nota ?? ''}, ${m.usuarioId})`);

  return { costoUnit: costoMov, saldo: nueva };
}
