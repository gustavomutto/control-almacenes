'use server';

import { revalidatePath } from 'next/cache';
import { db, schema } from '@/db';
import { ajustarExistencia } from '@/lib/entradas';
import { mensajeError } from '@/lib/documentos';
import { exigirPermiso, puedeVerAlmacen, ErrorNegocio } from '@/lib/usuario';

type Estado = { error?: string; ok?: string } | undefined;

export async function accionAjustar(_: Estado, form: FormData): Promise<Estado> {
  try {
    const u = await exigirPermiso('entradas');
    const almacenId = Number(form.get('almacenId'));
    const productoId = Number(form.get('productoId'));
    const contadoTxt = String(form.get('contado') ?? '').trim();
    if (contadoTxt === '') return { error: 'Escribe la cantidad contada.' };
    const r = await ajustarExistencia(u, almacenId, productoId, Number(contadoTxt), String(form.get('nota') ?? ''));
    revalidatePath(`/inventario/${productoId}`);
    return { ok: r.delta === 0 ? 'No había diferencia: no se hizo ajuste.' : `Ajuste registrado (${r.delta > 0 ? '+' : ''}${r.delta}).` };
  } catch (err) {
    return { error: mensajeError(err) };
  }
}

export async function accionConfigurar(_: Estado, form: FormData): Promise<Estado> {
  try {
    const u = await exigirPermiso('entradas');
    const almacenId = Number(form.get('almacenId'));
    const productoId = Number(form.get('productoId'));
    if (!(await puedeVerAlmacen(u, almacenId))) throw new ErrorNegocio('No puedes cambiar ese almacén.');
    const precioTxt = String(form.get('precioVenta') ?? '').trim();
    const precio = precioTxt === '' ? null : Number(precioTxt);
    const minimo = Number(form.get('stockMinimo') || 0);
    if ((precio !== null && !(precio >= 0)) || !(minimo >= 0)) throw new ErrorNegocio('Valores inválidos.');
    await db
      .insert(schema.existencias)
      .values({ almacenId, productoId, precioVenta: precio, stockMinimo: minimo })
      .onConflictDoUpdate({ target: [schema.existencias.almacenId, schema.existencias.productoId], set: { precioVenta: precio, stockMinimo: minimo } });
    revalidatePath(`/inventario/${productoId}`);
    return { ok: 'Guardado.' };
  } catch (err) {
    return { error: mensajeError(err) };
  }
}
