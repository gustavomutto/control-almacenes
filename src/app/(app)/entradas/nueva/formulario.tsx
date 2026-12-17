'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { pesos } from '@/lib/formato';
import { guardarEntrada } from '../actions';

type Prod = { id: number; codigo: string; nombre: string; unidad: string; costo: number };
type Linea = { productoId: number; cantidad: string; costoUnit: string };

const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function FormEntrada({ almacenId, productos }: { almacenId: number; productos: Prod[] }) {
  const router = useRouter();
  const porId = useMemo(() => new Map(productos.map((p) => [p.id, p])), [productos]);
  const [lineas, setLineas] = useState<Linea[]>([]);
  const [buscar, setBuscar] = useState('');
  const [proveedor, setProveedor] = useState('');
  const [doc, setDoc] = useState('');
  const [nota, setNota] = useState('');
  const [error, setError] = useState('');
  const [pendiente, iniciar] = useTransition();

  const resultados = useMemo(() => {
    const w = sinTildes(buscar).split(/\s+/).filter(Boolean);
    if (!w.length) return [];
    return productos.filter((p) => w.every((x) => sinTildes(`${p.codigo} ${p.nombre}`).includes(x))).slice(0, 8);
  }, [buscar, productos]);

  const total = lineas.reduce((s, l) => s + Math.round((Number(l.cantidad) || 0) * (Number(l.costoUnit) || 0)), 0);

  function agregar(p: Prod) {
    if (!lineas.some((l) => l.productoId === p.id)) setLineas([...lineas, { productoId: p.id, cantidad: '1', costoUnit: String(p.costo || '') }]);
    setBuscar('');
  }

  function guardar() {
    setError('');
    iniciar(async () => {
      const r = await guardarEntrada({
        almacenId,
        proveedor,
        documentoProveedor: doc,
        nota,
        lineas: lineas.map((l) => ({ productoId: l.productoId, cantidad: Number(l.cantidad), costoUnit: Number(l.costoUnit) })),
      });
      if (!r.ok) return setError(r.error);
      router.push(`/entradas/${r.id}`);
    });
  }

  return (
    <div className="space-y-4">
      <div className="tarjeta grid gap-3 p-4 sm:grid-cols-3">
        <div><label className="etiqueta">Proveedor</label><input className="input" value={proveedor} onChange={(e) => setProveedor(e.target.value)} /></div>
        <div><label className="etiqueta">Factura del proveedor</label><input className="input" value={doc} onChange={(e) => setDoc(e.target.value)} /></div>
        <div><label className="etiqueta">Nota</label><input className="input" value={nota} onChange={(e) => setNota(e.target.value)} /></div>
      </div>
      <div className="tarjeta relative p-3">
        <input className="input" placeholder="Buscar producto para agregar…" value={buscar} onChange={(e) => setBuscar(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && resultados[0]) { e.preventDefault(); agregar(resultados[0]); } }} />
        {resultados.length > 0 && (
          <ul className="absolute right-3 left-3 z-20 mt-1 rounded-lg border bg-white shadow-lg">
            {resultados.map((p) => (
              <li key={p.id}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50" onClick={() => agregar(p)}><span className="mr-2 font-mono text-xs text-slate-400">{p.codigo}</span>{p.nombre}</button></li>
            ))}
          </ul>
        )}
      </div>
      <div className="tarjeta overflow-x-auto">
        <table className="tabla">
          <thead><tr><th>Producto</th><th className="w-32 num">Cantidad</th><th className="w-40 num">Costo unitario</th><th className="w-36 num">Total</th><th className="w-8"></th></tr></thead>
          <tbody>
            {lineas.map((l, i) => {
              const p = porId.get(l.productoId)!;
              const set = (campo: keyof Linea, v: string) => setLineas(lineas.map((x, j) => (j === i ? { ...x, [campo]: v } : x)));
              return (
                <tr key={l.productoId}>
                  <td>{p.nombre} <span className="text-xs text-slate-400">{p.unidad}</span></td>
                  <td><input type="number" min="0" step="any" className="input num" value={l.cantidad} onChange={(e) => set('cantidad', e.target.value)} /></td>
                  <td><input type="number" min="0" className="input num" value={l.costoUnit} onChange={(e) => set('costoUnit', e.target.value)} placeholder="Sin IVA" /></td>
                  <td className="num">{pesos((Number(l.cantidad) || 0) * (Number(l.costoUnit) || 0))}</td>
                  <td><button type="button" className="text-slate-400 hover:text-red-600" onClick={() => setLineas(lineas.filter((_, j) => j !== i))}>✕</button></td>
                </tr>
              );
            })}
            {!lineas.length && <tr><td colSpan={5} className="py-8 text-center text-slate-500">Agrega los productos que llegaron.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-end gap-4">
        {error && <span className="text-sm text-red-600">{error}</span>}
        <span className="text-lg font-semibold">Total {pesos(total)}</span>
        <button className="btn-primario" disabled={pendiente || !lineas.length} onClick={guardar}>{pendiente ? 'Guardando…' : 'Registrar entrada'}</button>
      </div>
    </div>
  );
}
