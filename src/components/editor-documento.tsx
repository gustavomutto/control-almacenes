'use client';

/**
 * Pantalla para armar una factura o una cotización. Las dos comparten casi todo:
 * buscar productos, cantidades, precios, descuentos, IVA y cliente. La factura además pide
 * cómo paga el cliente; la cotización pide cuántos días vale.
 */
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import type { ProductoVenta } from '@/lib/documentos';
import { calcularLinea, sumarTotales } from '@/lib/calculos';
import { cant, pesos } from '@/lib/formato';
import { guardarCotizacion, guardarFactura, type ClienteBusqueda } from '@/app/(app)/acciones';
import { SelectorCliente } from './selector-cliente';

export type LineaInicial = {
  productoId: number;
  cantidad: number;
  precioUnit: number;
  descuentoPct: number;
};

type Linea = LineaInicial & { key: number };
type Pago = { metodo: 'EFECTIVO' | 'TARJETA' | 'TRANSFERENCIA'; valor: string; referencia: string };

type Props = {
  modo: 'factura' | 'cotizacion';
  productos: ProductoVenta[];
  clienteInicial: ClienteBusqueda | null;
  lineasIniciales?: LineaInicial[];
  notasIniciales?: string;
  /** Al facturar una cotización. */
  cotizacionId?: number;
  /** Al corregir una cotización existente. */
  editarCotizacionId?: number;
  almacenId: number;
  diasValidez?: number;
  avisos?: string[];
};

const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
let contador = 1;

export function EditorDocumento(p: Props) {
  const router = useRouter();
  const esFactura = p.modo === 'factura';
  const porId = useMemo(() => new Map(p.productos.map((x) => [x.id, x])), [p.productos]);
  const claveBorrador = `borrador-${p.modo}-${p.almacenId}`;
  const usaBorrador = !p.lineasIniciales && !p.cotizacionId && !p.editarCotizacionId;

  const [cliente, setCliente] = useState<ClienteBusqueda | null>(p.clienteInicial);
  const [lineas, setLineas] = useState<Linea[]>(() => (p.lineasIniciales ?? []).map((l) => ({ ...l, key: contador++ })));
  const [notas, setNotas] = useState(p.notasIniciales ?? '');
  const [dias, setDias] = useState(String(p.diasValidez ?? 15));
  const [pagos, setPagos] = useState<Pago[]>([{ metodo: 'EFECTIVO', valor: '', referencia: '' }]);
  const [error, setError] = useState('');
  const [pendiente, iniciar] = useTransition();

  // Borrador local: si se recarga la página o se va la luz, lo que estaba en pantalla vuelve.
  useEffect(() => {
    if (!usaBorrador) return;
    try {
      const b = JSON.parse(localStorage.getItem(claveBorrador) ?? 'null');
      if (b?.lineas?.length) {
        setLineas(b.lineas.filter((l: Linea) => porId.has(l.productoId)).map((l: Linea) => ({ ...l, key: contador++ })));
        if (b.cliente) setCliente(b.cliente);
        if (b.notas) setNotas(b.notas);
      }
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!usaBorrador) return;
    localStorage.setItem(claveBorrador, JSON.stringify({ lineas, cliente, notas }));
  }, [lineas, cliente, notas, usaBorrador, claveBorrador]);

  const calculadas = lineas.map((l) => {
    const prod = porId.get(l.productoId);
    return { ...l, prod, calc: calcularLinea({ ...l, ivaPct: prod?.ivaPct ?? 0 }) };
  });
  const totales = sumarTotales(calculadas.map((c) => c.calc));

  // Con un solo pago, su valor sigue al total mientras el cajero no escriba otro.
  const pagosEfectivos = pagos.map((pg, i) =>
    pagos.length === 1 && pg.valor === '' && i === 0 ? { ...pg, valor: String(totales.total) } : pg,
  );
  const pagado = pagosEfectivos.reduce((s, pg) => s + (Number(pg.valor) || 0), 0);
  const cambio = Math.max(0, pagado - totales.total);
  const falta = Math.max(0, totales.total - pagado);

  // ── Búsqueda de productos ──
  const [busqueda, setBusqueda] = useState('');
  const [marcada, setMarcada] = useState(0);
  const refBuscar = useRef<HTMLInputElement>(null);
  const { cantidadBusqueda, textoBusqueda } = useMemo(() => {
    // «3*lamina» agrega 3 unidades de lámina.
    const m = busqueda.match(/^\s*(\d+(?:[.,]\d+)?)\s*\*\s*(.*)$/);
    return m
      ? { cantidadBusqueda: Number(m[1].replace(',', '.')), textoBusqueda: m[2] }
      : { cantidadBusqueda: 1, textoBusqueda: busqueda };
  }, [busqueda]);
  const resultados = useMemo(() => {
    const palabras = sinTildes(textoBusqueda).split(/\s+/).filter(Boolean);
    if (!palabras.length) return [];
    return p.productos
      .filter((x) => {
        const t = sinTildes(`${x.codigo} ${x.nombre}`);
        return palabras.every((w) => t.includes(w));
      })
      .slice(0, 8);
  }, [textoBusqueda, p.productos]);

  function agregar(prod: ProductoVenta, cantidad = 1) {
    setLineas((ls) => {
      const ya = ls.find((l) => l.productoId === prod.id);
      if (ya) return ls.map((l) => (l.key === ya.key ? { ...l, cantidad: l.cantidad + cantidad } : l));
      return [...ls, { key: contador++, productoId: prod.id, cantidad, precioUnit: prod.precio, descuentoPct: 0 }];
    });
    setBusqueda('');
    setMarcada(0);
    refBuscar.current?.focus();
  }

  const cambiar = (key: number, campo: keyof LineaInicial, valor: number) =>
    setLineas((ls) => ls.map((l) => (l.key === key ? { ...l, [campo]: valor } : l)));

  function limpiar() {
    setLineas([]);
    setNotas('');
    setCliente(p.clienteInicial);
    setPagos([{ metodo: 'EFECTIVO', valor: '', referencia: '' }]);
    setError('');
    if (usaBorrador) localStorage.removeItem(claveBorrador);
  }

  function guardar() {
    setError('');
    if (!cliente) return setError('Escoge el cliente.');
    if (!lineas.length) return setError('Agrega al menos un producto.');
    const base = {
      clienteId: cliente.id,
      notas,
      lineas: lineas.map(({ productoId, cantidad, precioUnit, descuentoPct }) => ({ productoId, cantidad, precioUnit, descuentoPct })),
    };
    iniciar(async () => {
      if (esFactura) {
        const r = await guardarFactura({
          ...base,
          cotizacionId: p.cotizacionId,
          pagos: pagosEfectivos.map((pg) => ({ ...pg, valor: Number(pg.valor) || 0 })),
        });
        if (!r.ok) return setError(r.error);
        if (usaBorrador) localStorage.removeItem(claveBorrador);
        router.push(`/facturar/listo/${r.id}`);
      } else {
        const r = await guardarCotizacion({ ...base, almacenId: p.almacenId, diasValidez: Number(dias) || undefined }, p.editarCotizacionId);
        if (!r.ok) return setError(r.error);
        if (usaBorrador) localStorage.removeItem(claveBorrador);
        router.push(`/cotizaciones/${r.id}`);
      }
    });
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
      <div className="space-y-4">
        {p.avisos?.map((a, i) => (
          <div key={i} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">{a}</div>
        ))}

        {/* Buscador */}
        <div className="tarjeta relative p-3">
          <input
            ref={refBuscar}
            autoFocus
            className="input py-2.5 text-base"
            placeholder="Buscar producto por nombre o código…  (3*lamina agrega 3)"
            value={busqueda}
            onChange={(e) => {
              setBusqueda(e.target.value);
              setMarcada(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setMarcada((m) => Math.min(m + 1, resultados.length - 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setMarcada((m) => Math.max(m - 1, 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                const r = resultados[marcada];
                if (r) agregar(r, cantidadBusqueda);
              } else if (e.key === 'Escape') setBusqueda('');
            }}
          />
          {resultados.length > 0 && (
            <ul className="absolute right-3 left-3 z-20 mt-1 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
              {resultados.map((r, i) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onMouseEnter={() => setMarcada(i)}
                    onClick={() => agregar(r, cantidadBusqueda)}
                    className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm ${i === marcada ? 'bg-marca-50' : ''}`}
                  >
                    <span>
                      <span className="mr-2 font-mono text-xs text-slate-400">{r.codigo}</span>
                      {r.nombre}
                    </span>
                    <span className="flex shrink-0 items-center gap-3">
                      {r.controlaStock && (
                        <span className={`text-xs ${r.existencias > 0 ? 'text-slate-500' : 'text-red-600'}`}>
                          {cant(r.existencias)} {r.unidad}
                        </span>
                      )}
                      <span className="font-medium tabular-nums">{pesos(r.precio)}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Líneas */}
        <div className="tarjeta overflow-x-auto">
          <table className="tabla">
            <thead>
              <tr>
                <th>Producto</th>
                <th className="w-24 num">Cant.</th>
                <th className="w-28 num">Precio</th>
                <th className="w-20 num">Desc. %</th>
                <th className="w-16 num">IVA</th>
                <th className="w-32 num">Total</th>
                <th className="w-8"></th>
              </tr>
            </thead>
            <tbody>
              {calculadas.map(({ key, prod, calc, ...l }) => {
                const sinStock = esFactura && prod?.controlaStock && l.cantidad > (prod?.existencias ?? 0);
                const cambioPrecio = prod && Math.round(prod.precio) !== Math.round(l.precioUnit);
                return (
                  <tr key={key}>
                    <td>
                      <div className="font-medium">{prod?.nombre ?? 'Producto no disponible'}</div>
                      <div className="text-xs text-slate-500">
                        {prod?.codigo}
                        {sinStock && <span className="ml-2 text-red-600">Solo hay {cant(prod?.existencias)}</span>}
                        {cambioPrecio && <span className="ml-2 text-sky-700">Precio de lista hoy {pesos(prod.precio)}</span>}
                      </div>
                    </td>
                    <td><input type="number" min="0" step="any" className="input num" value={l.cantidad} onChange={(e) => cambiar(key, 'cantidad', Number(e.target.value))} /></td>
                    <td><input type="number" min="0" step="1" className="input num" value={l.precioUnit} onChange={(e) => cambiar(key, 'precioUnit', Number(e.target.value))} /></td>
                    <td><input type="number" min="0" max="100" step="any" className="input num" value={l.descuentoPct} onChange={(e) => cambiar(key, 'descuentoPct', Number(e.target.value))} /></td>
                    <td className="num text-slate-500">{calc.ivaPct}%</td>
                    <td className="num font-medium">{pesos(calc.total)}</td>
                    <td>
                      <button type="button" className="text-slate-400 hover:text-red-600" title="Quitar" onClick={() => setLineas((ls) => ls.filter((x) => x.key !== key))}>✕</button>
                    </td>
                  </tr>
                );
              })}
              {!lineas.length && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">Busca un producto arriba para empezar.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div>
          <label className="etiqueta">Notas</label>
          <textarea className="input" rows={2} value={notas} onChange={(e) => setNotas(e.target.value)} placeholder="Observaciones que salen impresas (opcional)" />
        </div>
      </div>

      {/* Panel derecho: cliente, totales y pago */}
      <div className="space-y-4">
        <div className="tarjeta space-y-4 p-4">
          <SelectorCliente valor={cliente} onCambio={setCliente} />
          {!esFactura && (
            <div>
              <label className="etiqueta">Válida por (días)</label>
              <input type="number" min="1" max="365" className="input" value={dias} onChange={(e) => setDias(e.target.value)} />
            </div>
          )}
        </div>

        <div className="tarjeta p-4">
          <dl className="space-y-1.5 text-sm">
            <Fila t="Subtotal" v={pesos(totales.subtotal)} />
            {totales.descuento > 0 && <Fila t="Descuento" v={`− ${pesos(totales.descuento)}`} />}
            <Fila t="IVA" v={pesos(totales.iva)} />
          </dl>
          <div className="mt-3 flex items-baseline justify-between border-t border-slate-200 pt-3">
            <span className="text-sm font-medium text-slate-600">Total</span>
            <span className="text-3xl font-semibold tabular-nums">{pesos(totales.total)}</span>
          </div>
        </div>

        {esFactura && (
          <div className="tarjeta space-y-3 p-4">
            <div className="flex items-center justify-between">
              <span className="etiqueta mb-0">Pago</span>
              {pagos.length < 3 && (
                <button
                  type="button"
                  className="text-xs text-marca-600 hover:underline"
                  onClick={() => setPagos((ps) => [...ps.map((x, i) => (i === 0 && x.valor === '' ? { ...x, valor: String(totales.total) } : x)), { metodo: 'TRANSFERENCIA', valor: '', referencia: '' }])}
                >
                  + Pago mixto
                </button>
              )}
            </div>
            {pagos.map((pg, i) => (
              <div key={i} className="space-y-1">
                <div className="flex gap-2">
                  <select
                    className="input w-40"
                    value={pg.metodo}
                    onChange={(e) => setPagos((ps) => ps.map((x, j) => (j === i ? { ...x, metodo: e.target.value as Pago['metodo'] } : x)))}
                  >
                    <option value="EFECTIVO">Efectivo</option>
                    <option value="TARJETA">Tarjeta</option>
                    <option value="TRANSFERENCIA">Transferencia</option>
                  </select>
                  <input
                    type="number"
                    min="0"
                    className="input num"
                    placeholder={pagos.length === 1 ? String(totales.total) : '0'}
                    value={pg.valor}
                    onChange={(e) => setPagos((ps) => ps.map((x, j) => (j === i ? { ...x, valor: e.target.value } : x)))}
                  />
                  {pagos.length > 1 && (
                    <button type="button" className="text-slate-400 hover:text-red-600" onClick={() => setPagos((ps) => ps.filter((_, j) => j !== i))}>✕</button>
                  )}
                </div>
                {pg.metodo !== 'EFECTIVO' && (
                  <input
                    className="input text-xs"
                    placeholder="Referencia / aprobación (opcional)"
                    value={pg.referencia}
                    onChange={(e) => setPagos((ps) => ps.map((x, j) => (j === i ? { ...x, referencia: e.target.value } : x)))}
                  />
                )}
              </div>
            ))}
            {pagos.length === 1 && pagos[0].metodo === 'EFECTIVO' && (
              <p className="text-xs text-slate-500">Escribe cuánto te entrega el cliente para calcular el cambio.</p>
            )}
            {cambio > 0 && <Fila t="Cambio" v={<span className="text-lg font-semibold text-amber-700">{pesos(cambio)}</span>} />}
            {falta > 0 && <Fila t="Falta" v={<span className="font-semibold text-red-600">{pesos(falta)}</span>} />}
          </div>
        )}

        {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

        <div className="flex gap-2">
          {usaBorrador && (
            <button type="button" className="btn" onClick={() => confirm('¿Vaciar todo lo que está en pantalla?') && limpiar()}>
              Vaciar
            </button>
          )}
          <button type="button" className="btn-primario flex-1 py-3 text-base" disabled={pendiente || !lineas.length} onClick={guardar}>
            {pendiente ? 'Guardando…' : esFactura ? `Cobrar ${pesos(totales.total)}` : p.editarCotizacionId ? 'Guardar cambios' : 'Guardar cotización'}
          </button>
        </div>
      </div>
    </div>
  );
}

function Fila({ t, v }: { t: string; v: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-slate-600">{t}</dt>
      <dd className="tabular-nums">{v}</dd>
    </div>
  );
}
