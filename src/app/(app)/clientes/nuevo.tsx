'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { crearCliente } from '../acciones';

export function NuevoCliente() {
  const router = useRouter();
  const [error, setError] = useState('');
  const [pendiente, iniciar] = useTransition();
  return (
    <form
      className="grid gap-3 sm:grid-cols-6"
      action={(f) =>
        iniciar(async () => {
          const r = await crearCliente(Object.fromEntries(f));
          if (!r.ok) return setError(r.error);
          router.push(`/clientes/${r.cliente.id}`);
        })
      }
    >
      <div>
        <label className="etiqueta">Tipo</label>
        <select name="tipoDocumento" className="input"><option>CC</option><option>NIT</option><option>CE</option><option value="PAS">Pasaporte</option><option>TI</option></select>
      </div>
      <div><label className="etiqueta">Documento</label><input name="documento" className="input" required /></div>
      <div className="sm:col-span-2"><label className="etiqueta">Nombre</label><input name="nombre" className="input" required /></div>
      <div><label className="etiqueta">Teléfono</label><input name="telefono" className="input" /></div>
      <div><label className="etiqueta">Correo</label><input name="email" className="input" /></div>
      <div className="sm:col-span-3"><label className="etiqueta">Dirección</label><input name="direccion" className="input" /></div>
      <div className="flex items-end gap-3 sm:col-span-3">
        <button className="btn-primario" disabled={pendiente}>Crear cliente</button>
        {error && <span className="text-sm text-red-600">{error}</span>}
      </div>
    </form>
  );
}
