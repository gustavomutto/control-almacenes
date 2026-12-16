'use server';

import { revalidatePath } from 'next/cache';
import { registrarEntrada } from '@/lib/entradas';
import { mensajeError } from '@/lib/documentos';
import { exigirPermiso } from '@/lib/usuario';
import type { Resultado } from '../acciones';

export async function guardarEntrada(datos: unknown): Promise<Resultado<{ id: number; numero: number }>> {
  try {
    const u = await exigirPermiso('entradas');
    const r = await registrarEntrada(u, datos);
    revalidatePath('/entradas');
    revalidatePath('/inventario');
    return { ok: true, ...r };
  } catch (err) {
    return { ok: false, error: mensajeError(err) };
  }
}
