/**
 * Revisión rápida antes de cada página: si no hay cookie de sesión válida, al login.
 * La autorización de verdad (rol, almacén) se hace en cada página y acción del servidor.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { jwtVerify } from 'jose';

const PUBLICAS = ['/login'];

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const publica = PUBLICAS.some((p) => pathname === p || pathname.startsWith(p + '/'));
  const token = req.cookies.get('sesion')?.value;

  let valida = false;
  if (token && process.env.AUTH_SECRET) {
    try {
      await jwtVerify(token, new TextEncoder().encode(process.env.AUTH_SECRET), { algorithms: ['HS256'] });
      valida = true;
    } catch {
      valida = false;
    }
  }

  if (!valida && !publica) {
    const url = new URL('/login', req.url);
    if (pathname !== '/') url.searchParams.set('volver', pathname + req.nextUrl.search);
    return NextResponse.redirect(url);
  }
  if (valida && publica) return NextResponse.redirect(new URL('/', req.url));
  return NextResponse.next();
}

export const config = {
  // Todo menos archivos estáticos y el chequeo de salud de Railway.
  matcher: ['/((?!_next/static|_next/image|favicon.ico|api/salud).*)'],
};
