'use server';

import { revalidatePath } from 'next/cache';
import { anularFactura } from '@/lib/facturas';
import { mensajeError } from '@/lib/documentos';
import { exigirPermiso } from '@/lib/usuario';

export async function accionAnularFactura(_: { error?: string } | undefined, form: FormData) {
  try {
    const u = await exigirPermiso('anularFactura');
    const id = Number(form.get('id'));
    await anularFactura(u, id, String(form.get('motivo') ?? ''));
    revalidatePath(`/facturas/${id}`);
    revalidatePath('/facturas');
    revalidatePath('/cotizaciones');
    return undefined;
  } catch (err) {
    return { error: mensajeError(err) };
  }
}
