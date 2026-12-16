/**
 * Quién puede hacer qué. Este archivo es la única fuente de verdad: lo usan el menú,
 * las páginas y las acciones del servidor.
 */
import type { Rol } from '@/db/schema';

export const PERMISOS = {
  /** Ver precio de costo, valor del inventario y utilidad. */
  verCostos: ['ADMIN', 'CONTADOR'],
  /** Regiones, almacenes, cajas y usuarios. */
  administrar: ['ADMIN'],
  /** Crear y editar productos del catálogo. */
  catalogo: ['ADMIN'],
  /** Registrar compras/entradas de mercancía y ajustes de inventario. */
  entradas: ['ADMIN', 'CONTADOR'],
  /** Anular una factura ya emitida (devuelve el inventario). */
  anularFactura: ['ADMIN', 'CONTADOR'],
  /** Abrir caja y facturar. */
  facturar: ['ADMIN', 'CAJERO'],
  /** Hacer, anular y convertir cotizaciones. */
  cotizar: ['ADMIN', 'CAJERO'],
  /** Reportes de ventas, utilidad e inventario valorizado. */
  reportes: ['ADMIN', 'CONTADOR'],
} as const satisfies Record<string, readonly Rol[]>;

export type Permiso = keyof typeof PERMISOS;

export function puede(rol: Rol, permiso: Permiso): boolean {
  return (PERMISOS[permiso] as readonly Rol[]).includes(rol);
}

export const NOMBRE_ROL: Record<Rol, string> = {
  ADMIN: 'Administrador',
  CONTADOR: 'Contador',
  CAJERO: 'Cajero',
};
