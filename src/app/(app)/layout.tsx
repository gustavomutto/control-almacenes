import {
  BadgeDollarSign,
  ChartColumnBig,
  Boxes,
  Building2,
  FileText,
  LayoutDashboard,
  LogOut,
  MapPin,
  Package,
  PackagePlus,
  Receipt,
  ScanBarcode,
  Store,
  Tags,
  UserCog,
  Users,
  Vault,
  Wallet,
} from 'lucide-react';
import { NavLink } from '@/components/nav-link';
import { Shell } from '@/components/shell';
import { iniciales } from '@/components/ui';
import { cerrarSesion } from '@/app/login/actions';
import { turnoAbierto } from '@/lib/facturas';
import { NOMBRE_ROL, puede, type Permiso } from '@/lib/permisos';
import { requerirUsuario } from '@/lib/usuario';
import { ZONA } from '@/lib/formato';

type Item = { href: string; texto: string; icono: React.ReactNode; permiso?: Permiso; soloRol?: string[]; excluir?: string[] };

const MENU: { titulo?: string; items: Item[] }[] = [
  {
    items: [
      { href: '/', texto: 'Inicio', icono: <LayoutDashboard />, soloRol: ['ADMIN', 'CONTADOR', 'CAJERO'] },
      { href: '/ventas', texto: 'Ventas', icono: <BadgeDollarSign />, permiso: 'ventas' },
      { href: '/caja', texto: 'Mi caja', icono: <Wallet />, permiso: 'facturar' },
      { href: '/facturar', texto: 'Facturar', icono: <ScanBarcode />, permiso: 'facturar' },
      { href: '/cotizaciones', texto: 'Cotizaciones', icono: <FileText />, permiso: 'verCotizaciones' },
      { href: '/facturas', texto: 'Facturas', icono: <Receipt />, permiso: 'verDocumentos' },
      { href: '/cajas', texto: 'Cierres de caja', icono: <Vault />, permiso: 'ventas' },
    ],
  },
  {
    titulo: 'Inventario',
    items: [
      { href: '/productos', texto: 'Catálogo', icono: <Package />, permiso: 'catalogo', excluir: ['/productos/categorias'] },
      { href: '/productos/categorias', texto: 'Categorías', icono: <Tags />, permiso: 'catalogo' },
      { href: '/inventario', texto: 'Existencias', icono: <Boxes />, permiso: 'verInventario' },
      { href: '/entradas', texto: 'Entradas de mercancía', icono: <PackagePlus />, permiso: 'entradas' },
    ],
  },
  {
    titulo: 'Gestión',
    items: [
      { href: '/clientes', texto: 'Clientes', icono: <Users />, permiso: 'clientes' },
      { href: '/reportes', texto: 'Reportes', icono: <ChartColumnBig />, permiso: 'reportes' },
      { href: '/admin/almacenes', texto: 'Regiones y almacenes', icono: <Building2 />, permiso: 'administrar' },
      { href: '/admin/usuarios', texto: 'Usuarios', icono: <UserCog />, permiso: 'administrar' },
    ],
  },
];

const hoyLargo = () =>
  new Intl.DateTimeFormat('es-CO', { timeZone: ZONA, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const u = await requerirUsuario();
  const turno = puede(u.rol, 'facturar') ? await turnoAbierto(u.id) : null;
  const donde = u.almacenNombre ?? (u.regionNombre ? `Región ${u.regionNombre}` : 'Todas las regiones');

  const lateral = (
    <div className="flex h-full flex-col bg-lateral text-white">
      <div className="flex h-16 items-center gap-3 border-b border-white/[0.06] px-5">
        <div className="flex size-9 items-center justify-center rounded-lg bg-gradient-to-br from-marca-400 to-marca-700 shadow-[inset_0_1px_0_rgb(255_255_255/0.25)]">
          <Store className="size-[18px]" />
        </div>
        <div className="min-w-0 leading-tight">
          <div className="text-[15px] font-semibold tracking-tight">Control Almacenes</div>
          <div className="truncate text-xs text-slate-500">Inventario y facturación</div>
        </div>
      </div>
      <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-5">
        {MENU.map((grupo, i) => {
          const visibles = grupo.items.filter((it) => (!it.permiso || puede(u.rol, it.permiso)) && (!it.soloRol || it.soloRol.includes(u.rol)));
          if (!visibles.length) return null;
          return (
            <div key={i}>
              {grupo.titulo && <div className="px-3 pb-2 text-[11px] font-medium tracking-[0.08em] text-slate-500 uppercase">{grupo.titulo}</div>}
              <div className="space-y-0.5">
                {visibles.map((it) => (
                  <NavLink key={it.href} href={it.href} icono={it.icono} excluir={it.excluir}>{it.texto}</NavLink>
                ))}
              </div>
            </div>
          );
        })}
      </nav>
      <div className="border-t border-white/[0.06] p-3">
        <div className="flex items-center gap-3 rounded-lg px-2 py-2">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-xs font-semibold text-slate-200">{iniciales(u.nombre)}</div>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-sm font-medium text-slate-100">{u.nombre}</div>
            <div className="truncate text-xs text-slate-500">{NOMBRE_ROL[u.rol]}</div>
          </div>
          <form action={cerrarSesion}>
            <button className="rounded-md p-1.5 text-slate-500 transition hover:bg-white/10 hover:text-white" title="Cerrar sesión" aria-label="Cerrar sesión">
              <LogOut className="size-4" />
            </button>
          </form>
        </div>
      </div>
    </div>
  );

  const barra = (
    <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-2 text-sm">
        <span className="hidden items-center gap-1.5 truncate font-medium text-slate-700 sm:flex">
          <MapPin className="size-4 text-slate-400" /> {donde}
        </span>
        {puede(u.rol, 'facturar') &&
          (turno ? (
            <span className="chip bg-emerald-50 text-emerald-700 ring-emerald-600/20">
              <span className="relative flex size-1.5"><span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-75" /><span className="relative size-1.5 rounded-full bg-emerald-500" /></span>
              {turno.cajaNombre} abierta
            </span>
          ) : (
            <span className="chip bg-slate-50 text-slate-500 ring-slate-500/20">Caja cerrada</span>
          ))}
      </div>
      <div className="flex items-center gap-4">
        <span className="hidden text-sm text-slate-500 first-letter:uppercase md:block">{hoyLargo()}</span>
        <div className="hidden h-6 w-px bg-slate-200 md:block" />
        <div className="flex items-center gap-2.5">
          <div className="hidden text-right leading-tight sm:block">
            <div className="max-w-44 truncate text-[13px] font-medium text-slate-900">{u.nombre}</div>
            <div className="text-xs text-slate-500">{NOMBRE_ROL[u.rol]}</div>
          </div>
          <div className="flex size-9 items-center justify-center rounded-full bg-marca-600 text-xs font-semibold text-white ring-4 ring-marca-50">{iniciales(u.nombre)}</div>
        </div>
      </div>
    </div>
  );

  return <Shell lateral={lateral} barra={barra}>{children}</Shell>;
}
