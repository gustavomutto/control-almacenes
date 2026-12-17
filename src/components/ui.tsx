/** Piezas visuales pequeñas que se repiten en todas las pantallas. */
import Link from 'next/link';
import { ChevronLeft, ChevronRight, Info, CircleAlert, CircleCheck, TriangleAlert, type LucideIcon } from 'lucide-react';

export function Encabezado({ titulo, sub, children, volver }: { titulo: string; sub?: React.ReactNode; children?: React.ReactNode; volver?: { href: string; texto: string } }) {
  return (
    <div className="mb-6">
      {volver && (
        <Link href={volver.href} className="mb-2 inline-flex items-center gap-1 text-[13px] font-medium text-slate-500 hover:text-slate-900">
          <ChevronLeft className="size-4" /> {volver.texto}
        </Link>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[22px] leading-tight font-semibold tracking-tight text-slate-900">{titulo}</h1>
          {sub && <p className="mt-1 text-sm text-slate-500">{sub}</p>}
        </div>
        {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
      </div>
    </div>
  );
}

type Tono = 'normal' | 'bien' | 'mal' | 'alerta' | 'marca';

const TONO_ICONO: Record<Tono, string> = {
  normal: 'bg-slate-100 text-slate-600',
  marca: 'bg-marca-50 text-marca-600',
  bien: 'bg-emerald-50 text-emerald-600',
  mal: 'bg-red-50 text-red-600',
  alerta: 'bg-amber-50 text-amber-600',
};

export function Kpi({ titulo, valor, nota, tono = 'normal', icono: Icono, destacado }: { titulo: string; valor: React.ReactNode; nota?: React.ReactNode; tono?: Tono; icono?: LucideIcon; destacado?: boolean }) {
  if (destacado) {
    return (
      <div className="relative overflow-hidden rounded-xl bg-gradient-to-br from-marca-600 to-marca-800 p-5 text-white shadow-suave">
        <div className="absolute -top-10 -right-10 size-36 rounded-full bg-white/10" aria-hidden />
        <div className="relative flex items-center justify-between">
          <div className="text-[13px] font-medium text-marca-100">{titulo}</div>
          {Icono && <span className="flex size-8 items-center justify-center rounded-lg bg-white/15"><Icono className="size-4" /></span>}
        </div>
        <div className="relative mt-3 text-[28px] leading-none font-semibold tracking-tight tabular-nums">{valor}</div>
        {nota && <div className="relative mt-2 text-xs text-marca-100">{nota}</div>}
      </div>
    );
  }
  const color = tono === 'bien' ? 'text-emerald-700' : tono === 'mal' ? 'text-red-600' : 'text-slate-900';
  return (
    <div className="tarjeta p-5">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[13px] font-medium text-slate-500">{titulo}</div>
        {Icono && <span className={`flex size-8 items-center justify-center rounded-lg ${TONO_ICONO[tono]}`}><Icono className="size-4" /></span>}
      </div>
      <div className={`mt-3 text-2xl leading-none font-semibold tracking-tight tabular-nums ${color}`}>{valor}</div>
      {nota && <div className="mt-2 text-xs text-slate-500">{nota}</div>}
    </div>
  );
}

const TONOS: Record<string, string> = {
  PENDIENTE: 'bg-amber-50 text-amber-700 ring-amber-600/20 [--punto:var(--color-amber-500)]',
  VENCIDA: 'bg-slate-50 text-slate-600 ring-slate-500/20 [--punto:var(--color-slate-400)]',
  FACTURADA: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 [--punto:var(--color-emerald-500)]',
  ANULADA: 'bg-red-50 text-red-700 ring-red-600/20 [--punto:var(--color-red-500)]',
  EMITIDA: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 [--punto:var(--color-emerald-500)]',
  ABIERTA: 'bg-sky-50 text-sky-700 ring-sky-600/20 [--punto:var(--color-sky-500)]',
  CERRADA: 'bg-slate-50 text-slate-600 ring-slate-500/20 [--punto:var(--color-slate-400)]',
  ACTIVO: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 [--punto:var(--color-emerald-500)]',
  INACTIVO: 'bg-slate-50 text-slate-500 ring-slate-500/20 [--punto:var(--color-slate-400)]',
};

export function Estado({ valor, texto }: { valor: string; texto?: string }) {
  return (
    <span className={`chip ${TONOS[valor] ?? 'bg-slate-50 text-slate-600 ring-slate-500/20 [--punto:var(--color-slate-400)]'}`}>
      <span className="size-1.5 rounded-full bg-(--punto)" aria-hidden />
      {texto ?? valor.charAt(0) + valor.slice(1).toLowerCase()}
    </span>
  );
}

/** Etiqueta neutra (rol, región, unidad…). */
export function Etiqueta({ children, tono = 'normal' }: { children: React.ReactNode; tono?: 'normal' | 'marca' }) {
  const c = tono === 'marca' ? 'bg-marca-50 text-marca-700 ring-marca-600/15' : 'bg-slate-50 text-slate-600 ring-slate-500/15';
  return <span className={`chip ${c}`}>{children}</span>;
}

export function Vacio({ children, icono: Icono, accion }: { children: React.ReactNode; icono?: LucideIcon; accion?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center px-4 py-12 text-center">
      {Icono && <span className="mb-3 flex size-10 items-center justify-center rounded-full bg-slate-100 text-slate-400"><Icono className="size-5" /></span>}
      <div className="text-sm text-slate-500">{children}</div>
      {accion && <div className="mt-4">{accion}</div>}
    </div>
  );
}

export function Aviso({ tipo = 'info', children }: { tipo?: 'info' | 'error' | 'ok' | 'alerta'; children: React.ReactNode }) {
  const { c, I } = {
    info: { c: 'bg-sky-50 text-sky-800 border-sky-200/70', I: Info },
    error: { c: 'bg-red-50 text-red-700 border-red-200/70', I: CircleAlert },
    ok: { c: 'bg-emerald-50 text-emerald-800 border-emerald-200/70', I: CircleCheck },
    alerta: { c: 'bg-amber-50 text-amber-800 border-amber-200/70', I: TriangleAlert },
  }[tipo];
  return (
    <div className={`flex gap-2.5 rounded-lg border px-3.5 py-2.5 text-sm ${c}`}>
      <I className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function Paginacion({ pagina, hayMas, params }: { pagina: number; hayMas: boolean; params: Record<string, string | undefined> }) {
  const url = (p: number) => {
    const q = new URLSearchParams(Object.entries({ ...params, pagina: String(p) }).filter(([, v]) => v) as [string, string][]);
    return `?${q}`;
  };
  if (pagina <= 1 && !hayMas) return null;
  return (
    <div className="flex items-center justify-between gap-2 border-t border-slate-100 px-4 py-3 text-sm">
      <span className="text-slate-500">Página {pagina}</span>
      <div className="flex gap-2">
        {pagina > 1 && <Link className="btn btn-chico" href={url(pagina - 1)}><ChevronLeft /> Anterior</Link>}
        {hayMas && <Link className="btn btn-chico" href={url(pagina + 1)}>Siguiente <ChevronRight /></Link>}
      </div>
    </div>
  );
}

/** Iniciales para el avatar. */
export function iniciales(nombre: string) {
  const p = nombre.trim().split(/\s+/);
  return ((p[0]?.[0] ?? '') + (p.length > 1 ? p[p.length - 1][0] : '')).toUpperCase();
}
