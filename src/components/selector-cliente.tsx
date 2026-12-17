'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import { buscarClientes, crearCliente, type ClienteBusqueda } from '@/app/(app)/acciones';

export function SelectorCliente({ valor, onCambio }: { valor: ClienteBusqueda | null; onCambio: (c: ClienteBusqueda) => void }) {
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState('');
  const [lista, setLista] = useState<ClienteBusqueda[]>([]);
  const [creando, setCreando] = useState(false);
  const caja = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!abierto) return;
    const t = setTimeout(() => buscarClientes(texto).then(setLista), 200);
    return () => clearTimeout(t);
  }, [texto, abierto]);

  useEffect(() => {
    const cerrar = (e: MouseEvent) => {
      if (caja.current && !caja.current.contains(e.target as Node)) setAbierto(false);
    };
    document.addEventListener('mousedown', cerrar);
    return () => document.removeEventListener('mousedown', cerrar);
  }, []);

  return (
    <div className="relative" ref={caja}>
      <label className="etiqueta">Cliente</label>
      <button type="button" className="input flex items-center justify-between text-left" onClick={() => setAbierto(!abierto)}>
        {valor ? (
          <span className="truncate">
            {valor.nombre} <span className="text-slate-400">· {valor.tipoDocumento} {valor.documento}</span>
          </span>
        ) : (
          <span className="text-slate-400">Escoge el cliente…</span>
        )}
        <span className="text-slate-400">▾</span>
      </button>
      {abierto && (
        <div className="absolute z-30 mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
          {!creando ? (
            <>
              <input
                autoFocus
                className="input mb-2"
                placeholder="Buscar por nombre o documento…"
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
              />
              <ul className="max-h-60 overflow-y-auto">
                {lista.map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-slate-100"
                      onClick={() => {
                        onCambio(c);
                        setAbierto(false);
                      }}
                    >
                      {c.nombre} <span className="text-xs text-slate-400">{c.tipoDocumento} {c.documento}</span>
                    </button>
                  </li>
                ))}
                {lista.length === 0 && <li className="px-2 py-2 text-sm text-slate-500">Sin resultados</li>}
              </ul>
              <button type="button" className="btn btn-chico mt-2 w-full" onClick={() => setCreando(true)}>
                + Cliente nuevo
              </button>
            </>
          ) : (
            <ClienteNuevo
              documentoInicial={/^\d+$/.test(texto) ? texto : ''}
              nombreInicial={/^\d+$/.test(texto) ? '' : texto}
              onCancelar={() => setCreando(false)}
              onCreado={(c) => {
                onCambio(c);
                setCreando(false);
                setAbierto(false);
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

function ClienteNuevo({
  documentoInicial,
  nombreInicial,
  onCancelar,
  onCreado,
}: {
  documentoInicial: string;
  nombreInicial: string;
  onCancelar: () => void;
  onCreado: (c: ClienteBusqueda) => void;
}) {
  const [error, setError] = useState('');
  const [pendiente, iniciar] = useTransition();
  // No es un <form>: este componente vive dentro del formulario de la factura.
  const ref = useRef<HTMLDivElement>(null);
  const valor = (n: string) => (ref.current?.querySelector(`[name="${n}"]`) as HTMLInputElement | null)?.value ?? '';

  const guardar = () =>
    iniciar(async () => {
      const r = await crearCliente({
        tipoDocumento: valor('tipoDocumento'),
        documento: valor('documento'),
        nombre: valor('nombre'),
        telefono: valor('telefono'),
        email: valor('email'),
        direccion: valor('direccion'),
      });
      if (r.ok) onCreado(r.cliente);
      else setError(r.error);
    });

  return (
    <div ref={ref} className="space-y-2">
      <div className="grid grid-cols-3 gap-2">
        <select name="tipoDocumento" className="input" defaultValue="CC">
          <option value="CC">CC</option>
          <option value="NIT">NIT</option>
          <option value="CE">CE</option>
          <option value="PAS">Pasaporte</option>
          <option value="TI">TI</option>
        </select>
        <input name="documento" className="input col-span-2" placeholder="Número" defaultValue={documentoInicial} autoFocus />
      </div>
      <input name="nombre" className="input" placeholder="Nombre o razón social" defaultValue={nombreInicial} />
      <div className="grid grid-cols-2 gap-2">
        <input name="telefono" className="input" placeholder="Teléfono" />
        <input name="email" className="input" placeholder="Correo" />
      </div>
      <input name="direccion" className="input" placeholder="Dirección" />
      {error && <p className="text-xs text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-chico flex-1" onClick={onCancelar}>Cancelar</button>
        <button type="button" className="btn-primario btn-chico flex-1" disabled={pendiente} onClick={guardar}>
          {pendiente ? 'Guardando…' : 'Crear cliente'}
        </button>
      </div>
    </div>
  );
}
