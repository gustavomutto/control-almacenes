import { NavLink } from '@/components/nav-link';
import { cerrarSesion } from '@/app/login/actions';
import { NOMBRE_ROL, puede, type Permiso } from '@/lib/permisos';
import { requerirUsuario } from '@/lib/usuario';

type Item = { href: string; texto: string; icono: string; permiso?: Permiso };

const MENU: { titulo?: string; items: Item[] }[] = [
  {
    items: [
      { href: '/', texto: 'Inicio', icono: '⌂' },
      { href: '/caja', texto: 'Mi caja', icono: '◫', permiso: 'facturar' },
      { href: '/facturar', texto: 'Facturar', icono: '＄', permiso: 'facturar' },
      { href: '/cotizaciones', texto: 'Cotizaciones', icono: '✎' },
      { href: '/facturas', texto: 'Facturas', icono: '☰' },
    ],
  },
  {
    titulo: 'Inventario',
    items: [
      { href: '/inventario', texto: 'Existencias', icono: '▦' },
      { href: '/entradas', texto: 'Entradas de mercancía', icono: '⇩', permiso: 'entradas' },
      { href: '/productos', texto: 'Catálogo', icono: '◈', permiso: 'catalogo' },
      { href: '/clientes', texto: 'Clientes', icono: '☺' },
    ],
  },
  {
    titulo: 'Gestión',
    items: [
      { href: '/reportes', texto: 'Reportes', icono: '▲', permiso: 'reportes' },
      { href: '/cajas', texto: 'Cierres de caja', icono: '◧', permiso: 'reportes' },
      { href: '/admin/almacenes', texto: 'Regiones y almacenes', icono: '⌖', permiso: 'administrar' },
      { href: '/admin/usuarios', texto: 'Usuarios', icono: '♟', permiso: 'administrar' },
    ],
  },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const u = await requerirUsuario();
  const donde = u.almacenNombre ?? (u.regionNombre ? `Región ${u.regionNombre}` : 'Todas las regiones');

  return (
    <div className="flex min-h-screen">
      <aside className="no-imprimir sticky top-0 flex h-screen w-60 shrink-0 flex-col bg-slate-900 p-3 text-white">
        <div className="mb-4 px-3 pt-2">
          <div className="text-base font-semibold">Control de Almacenes</div>
          <div className="truncate text-xs text-slate-400">{donde}</div>
        </div>
        <nav className="flex-1 space-y-4 overflow-y-auto">
          {MENU.map((grupo, i) => {
            const visibles = grupo.items.filter((it) => !it.permiso || puede(u.rol, it.permiso));
            if (!visibles.length) return null;
            return (
              <div key={i}>
                {grupo.titulo && (
                  <div className="px-3 pb-1 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">{grupo.titulo}</div>
                )}
                <div className="space-y-0.5">
                  {visibles.map((it) => (
                    <NavLink key={it.href} href={it.href}>
                      <span className="w-4 text-center opacity-70">{it.icono}</span>
                      {it.texto}
                    </NavLink>
                  ))}
                </div>
              </div>
            );
          })}
        </nav>
        <div className="mt-3 border-t border-white/10 px-3 pt-3">
          <div className="truncate text-sm font-medium">{u.nombre}</div>
          <div className="mb-2 text-xs text-slate-400">{NOMBRE_ROL[u.rol]}</div>
          <form action={cerrarSesion}>
            <button className="text-xs text-slate-300 underline-offset-2 hover:text-white hover:underline">Cerrar sesión</button>
          </form>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-6">{children}</main>
    </div>
  );
}
