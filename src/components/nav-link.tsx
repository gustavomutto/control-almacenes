'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export function NavLink({ href, icono, children, excluir = [] }: { href: string; icono: React.ReactNode; children: React.ReactNode; excluir?: string[] }) {
  const path = usePathname();
  const activo = (href === '/' ? path === '/' : path === href || path.startsWith(href + '/')) && !excluir.some((x) => path.startsWith(x));
  return (
    <Link
      href={href}
      aria-current={activo ? 'page' : undefined}
      className={`group relative flex items-center gap-3 rounded-lg px-3 py-2 text-[13.5px] transition-colors ${
        activo ? 'bg-white/[0.08] font-medium text-white' : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-100'
      }`}
    >
      {activo && <span className="absolute top-1.5 bottom-1.5 -left-3 w-[3px] rounded-r-full bg-marca-400" aria-hidden />}
      <span className={`[&_svg]:size-[18px] ${activo ? 'text-marca-300' : 'text-slate-500 group-hover:text-slate-300'}`}>{icono}</span>
      {children}
    </Link>
  );
}
