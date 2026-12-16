/** Piezas visuales pequeñas que se repiten en todas las pantallas. */
import Link from 'next/link';

export function Encabezado({ titulo, sub, children }: { titulo: string; sub?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">{titulo}</h1>
        {sub && <p className="text-sm text-slate-500">{sub}</p>}
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}

export function Kpi({ titulo, valor, nota, tono = 'normal' }: { titulo: string; valor: React.ReactNode; nota?: React.ReactNode; tono?: 'normal' | 'bien' | 'mal' }) {
  const color = tono === 'bien' ? 'text-emerald-700' : tono === 'mal' ? 'text-red-700' : 'text-slate-900';
  return (
    <div className="tarjeta p-4">
      <div className="text-xs font-medium tracking-wide text-slate-500 uppercase">{titulo}</div>
      <div className={`mt-1 text-2xl font-semibold tabular-nums ${color}`}>{valor}</div>
      {nota && <div className="mt-1 text-xs text-slate-500">{nota}</div>}
    </div>
  );
}

const TONOS: Record<string, string> = {
  PENDIENTE: 'bg-amber-100 text-amber-800',
  VENCIDA: 'bg-slate-200 text-slate-700',
  FACTURADA: 'bg-emerald-100 text-emerald-800',
  ANULADA: 'bg-red-100 text-red-700',
  EMITIDA: 'bg-emerald-100 text-emerald-800',
  ABIERTA: 'bg-sky-100 text-sky-800',
  CERRADA: 'bg-slate-200 text-slate-700',
};

export function Estado({ valor }: { valor: string }) {
  return <span className={`chip ${TONOS[valor] ?? 'bg-slate-100 text-slate-700'}`}>{valor.charAt(0) + valor.slice(1).toLowerCase()}</span>;
}

export function Vacio({ children }: { children: React.ReactNode }) {
  return <div className="px-4 py-10 text-center text-sm text-slate-500">{children}</div>;
}

export function Aviso({ tipo = 'info', children }: { tipo?: 'info' | 'error' | 'ok' | 'alerta'; children: React.ReactNode }) {
  const c = {
    info: 'bg-sky-50 text-sky-800 border-sky-200',
    error: 'bg-red-50 text-red-700 border-red-200',
    ok: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    alerta: 'bg-amber-50 text-amber-800 border-amber-200',
  }[tipo];
  return <div className={`rounded-lg border px-3 py-2 text-sm ${c}`}>{children}</div>;
}

export function Paginacion({ pagina, hayMas, params }: { pagina: number; hayMas: boolean; params: Record<string, string | undefined> }) {
  const url = (p: number) => {
    const q = new URLSearchParams(Object.entries({ ...params, pagina: String(p) }).filter(([, v]) => v) as [string, string][]);
    return `?${q}`;
  };
  if (pagina <= 1 && !hayMas) return null;
  return (
    <div className="flex items-center justify-end gap-2 p-3 text-sm">
      {pagina > 1 && <Link className="btn btn-chico" href={url(pagina - 1)}>← Anterior</Link>}
      <span className="text-slate-500">Página {pagina}</span>
      {hayMas && <Link className="btn btn-chico" href={url(pagina + 1)}>Siguiente →</Link>}
    </div>
  );
}
