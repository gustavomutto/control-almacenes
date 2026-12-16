'use server';

import { revalidatePath } from 'next/cache';
import { anularCotizacion } from '@/lib/cotizaciones';
import { mensajeError } from '@/lib/documentos';
import { exigirPermiso } from '@/lib/usuario';

export async function accionAnularCotizacion(_: { error?: string } | undefined, form: FormData) {
  try {
    const u = await exigirPermiso('cotizar');
    const id = Number(form.get('id'));
    await anularCotizacion(u, id, String(form.get('motivo') ?? ''));
    revalidatePath(`/cotizaciones/${id}`);
    revalidatePath('/cotizaciones');
    return undefined;
  } catch (err) {
    return { error: mensajeError(err) };
  }
}
