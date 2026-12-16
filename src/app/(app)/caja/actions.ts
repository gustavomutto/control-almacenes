'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { abrirTurno, cerrarTurno, registrarConteo } from '@/lib/caja';
import { mensajeError } from '@/lib/documentos';
import { exigirPermiso } from '@/lib/usuario';

export type EstadoForm = { error?: string; ok?: string } | undefined;

export async function accionAbrir(_: EstadoForm, form: FormData): Promise<EstadoForm> {
  try {
    const u = await exigirPermiso('facturar');
    await abrirTurno(u, Number(form.get('cajaId')), Number(form.get('base') || 0));
  } catch (err) {
    return { error: mensajeError(err) };
  }
  revalidatePath('/caja');
  redirect('/facturar');
}

export async function accionCerrar(_: EstadoForm, form: FormData): Promise<EstadoForm> {
  try {
    const u = await exigirPermiso('facturar');
    const contadoTxt = String(form.get('contado') ?? '').trim();
    if (contadoTxt === '') return { error: 'Escribe cuánto efectivo contaste.' };
    const r = await cerrarTurno(u, Number(form.get('turnoId')), Number(contadoTxt), String(form.get('notas') ?? ''));
    const dif = r.diferencia === 0 ? 'La caja cuadró exacto.' : r.diferencia > 0 ? `Sobran $${r.diferencia.toLocaleString('es-CO')}.` : `Faltan $${(-r.diferencia).toLocaleString('es-CO')}.`;
    return { ok: `Caja cerrada. ${dif}` };
  } catch (err) {
    return { error: mensajeError(err) };
  }
}

export async function accionConteo(_: EstadoForm, form: FormData): Promise<EstadoForm> {
  try {
    const u = await exigirPermiso('facturar');
    const contadoTxt = String(form.get('contado') ?? '').trim();
    if (contadoTxt === '') return { error: 'Escribe cuánto efectivo contaste.' };
    const r = await registrarConteo(u, Number(form.get('turnoId')), Number(contadoTxt), String(form.get('notas') ?? ''));
    const dif = r.diferencia === 0 ? 'La caja cuadró exacto.' : r.diferencia > 0 ? `Sobran $${r.diferencia.toLocaleString('es-CO')}.` : `Faltan $${(-r.diferencia).toLocaleString('es-CO')}.`;
    return { ok: `Conteo registrado. ${dif}` };
  } catch (err) {
    return { error: mensajeError(err) };
  }
}
