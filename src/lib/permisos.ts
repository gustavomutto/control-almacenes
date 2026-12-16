/**
 * Quién puede hacer qué. Este archivo es la única fuente de verdad: lo usan el menú,
 * las páginas y las acciones del servidor.
 *
 *   ADMIN    → estructura (regiones, almacenes, cajas, usuarios) e inventario unificado.
 *              No factura ni cotiza.
 *   VENTAS   → «administrador de ventas» (admin2): solo dinero. Cuánto se vendió, en qué
 *              almacén, en qué caja y cómo se pagó. No ve costos ni inventario.
 *   CONTADOR → ventas, costos, utilidad, reportes; anula facturas.
 *   CAJERO   → su almacén: abre caja, factura y cotiza. Nunca ve costos.
 */
import type { Rol } from '@/db/schema';

export const PERMISOS = {
  /** Ver precio de costo, valor del inventario y utilidad. */
  verCostos: ['ADMIN', 'CONTADOR'],
  /** Regiones, almacenes, cajas y usuarios. */
  administrar: ['ADMIN'],
  /** Crear y editar productos del catálogo unificado. */
  catalogo: ['ADMIN'],
  /** Cargar cantidades y costos por almacén, entradas de mercancía y ajustes. */
  entradas: ['ADMIN'],
  /** Consultar existencias. */
  verInventario: ['ADMIN', 'CONTADOR', 'CAJERO'],
  /** Anular una factura ya emitida (devuelve el inventario). */
  anularFactura: ['ADMIN', 'CONTADOR'],
  /** Abrir caja y facturar. */
  facturar: ['CAJERO'],
  /** Hacer, corregir, anular y convertir cotizaciones. */
  cotizar: ['CAJERO'],
  /** Ver facturas. */
  verDocumentos: ['ADMIN', 'CONTADOR', 'CAJERO', 'VENTAS'],
  /** Ver cotizaciones. */
  verCotizaciones: ['ADMIN', 'CONTADOR', 'CAJERO'],
  /** Clientes. */
  clientes: ['ADMIN', 'CONTADOR', 'CAJERO'],
  /** Ventas por región, almacén y caja (lo que entra de dinero) y cierres de caja. */
  ventas: ['ADMIN', 'CONTADOR', 'VENTAS'],
  /** Reportes de utilidad e inventario valorizado. */
  reportes: ['ADMIN', 'CONTADOR'],
} as const satisfies Record<string, readonly Rol[]>;

export type Permiso = keyof typeof PERMISOS;

export function puede(rol: Rol, permiso: Permiso): boolean {
  return (PERMISOS[permiso] as readonly Rol[]).includes(rol);
}

export const NOMBRE_ROL: Record<Rol, string> = {
  ADMIN: 'Administrador',
  VENTAS: 'Administrador de ventas',
  CONTADOR: 'Contador',
  CAJERO: 'Cajero',
};
