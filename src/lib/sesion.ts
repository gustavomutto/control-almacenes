/** Sesión firmada en una cookie httpOnly. Solo guarda el id del usuario; lo demás se lee de la base. */
import 'server-only';
import { SignJWT, jwtVerify } from 'jose';
import { cookies } from 'next/headers';

export const COOKIE = 'sesion';
const DURACION_HORAS = 12;

function secreto() {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 16) throw new Error('AUTH_SECRET falta o es muy corto (mínimo 16 caracteres)');
  return new TextEncoder().encode(s);
}

export async function firmarSesion(usuarioId: number) {
  return new SignJWT({ uid: usuarioId })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${DURACION_HORAS}h`)
    .sign(secreto());
}

export async function leerToken(token: string | undefined): Promise<number | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secreto(), { algorithms: ['HS256'] });
    return typeof payload.uid === 'number' ? payload.uid : null;
  } catch {
    return null;
  }
}

export async function crearSesion(usuarioId: number) {
  const token = await firmarSesion(usuarioId);
  const jar = await cookies();
  jar.set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: DURACION_HORAS * 3600,
  });
}

export async function borrarSesion() {
  const jar = await cookies();
  jar.delete(COOKIE);
}

export async function idSesion(): Promise<number | null> {
  const jar = await cookies();
  return leerToken(jar.get(COOKIE)?.value);
}
