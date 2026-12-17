'use client';

import { useState } from 'react';

type U = { id?: number; nombre?: string; usuario?: string; rol?: 'ADMIN' | 'CONTADOR' | 'CAJERO' | 'VENTAS'; regionId?: number | null; almacenId?: number | null; activo?: boolean };

const AYUDA = {
  ADMIN: 'Crea regiones, almacenes, cajas y usuarios, y maneja el inventario unificado (catálogo, cantidades y costos por almacén). No factura ni cotiza.',
  VENTAS: 'Solo dinero: cuánto se ha vendido hoy (o en cualquier rango) en todos los almacenes, por caja y por forma de pago. No ve costos ni inventario y no modifica nada.',
  CONTADOR: 'Ve ventas, costos, inventario valorizado y reportes, y anula facturas. No factura ni cotiza.',
  CAJERO: 'Trabaja en un solo almacén: abre su caja, factura y cotiza. Nunca ve precios de costo ni utilidad.',
};

export function CamposUsuario({ u, regiones, almacenes, almacenInicial }: { u?: U; regiones: { id: number; nombre: string }[]; almacenes: { id: number; nombre: string; region: string }[]; almacenInicial?: number }) {
  const [rol, setRol] = useState<keyof typeof AYUDA>(u?.rol ?? 'CAJERO');
  return (
    <div className="mb-6 grid gap-x-4 gap-y-5 sm:grid-cols-2">
      {u?.id && <input type="hidden" name="id" value={u.id} />}
      <div><label className="etiqueta">Nombre completo</label><input name="nombre" className="input" defaultValue={u?.nombre} required /></div>
      <div><label className="etiqueta">Usuario (para entrar)</label><input name="usuario" className="input" defaultValue={u?.usuario} required autoComplete="off" /></div>
      <div>
        <label className="etiqueta">Rol</label>
        <select name="rol" className="input" value={rol} onChange={(e) => setRol(e.target.value as keyof typeof AYUDA)}>
          <option value="CAJERO">Cajero</option>
          <option value="CONTADOR">Contador</option>
          <option value="VENTAS">Administrador de ventas</option>
          <option value="ADMIN">Administrador</option>
        </select>
      </div>
      {rol === 'CAJERO' && (
        <div>
          <label className="etiqueta">Almacén</label>
          <select name="almacenId" className="input" defaultValue={u?.almacenId ?? almacenInicial} required>
            <option value="">— Escoge —</option>
            {almacenes.map((a) => <option key={a.id} value={a.id}>{a.region} · {a.nombre}</option>)}
          </select>
        </div>
      )}
      {rol === 'CONTADOR' && (
        <div>
          <label className="etiqueta">Región que ve</label>
          <select name="regionId" className="input" defaultValue={u?.regionId ?? ''}>
            <option value="">Todas las regiones</option>
            {regiones.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
          </select>
        </div>
      )}
      <p className="text-xs text-slate-500 sm:col-span-2">{AYUDA[rol]}</p>
      <div><label className="etiqueta">{u?.id ? 'Nueva clave (déjala vacía para no cambiarla)' : 'Clave inicial'}</label><input name="clave" type="password" className="input" minLength={8} autoComplete="new-password" required={!u?.id} /></div>
      {u?.id && <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" name="activo" defaultChecked={u.activo} /> Activo (puede entrar)</label>}
    </div>
  );
}
