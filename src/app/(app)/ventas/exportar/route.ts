/** Descarga de ventas por caja en CSV (abre directo en Excel: separador «;» y BOM UTF-8). */
import { rango } from '@/lib/fechas-filtro';
import { puede } from '@/lib/permisos';
import { almacenesPermitidos, usuarioActual } from '@/lib/usuario';
import { totalizar, ventasPorCaja } from '@/lib/ventas';

export async function GET(req: Request) {
  const u = await usuarioActual();
  if (!u) return new Response('Sesión vencida', { status: 401 });
  if (!puede(u.rol, 'ventas')) return new Response('Sin permiso', { status: 403 });

  const url = new URL(req.url);
  const { desde, hasta } = rango(url.searchParams.get('desde') ?? undefined, url.searchParams.get('hasta') ?? undefined);
  const regionId = Number(url.searchParams.get('region')) || null;
  const filas = await ventasPorCaja(await almacenesPermitidos(u), desde, hasta, regionId);

  const celda = (v: unknown) => {
    const s = v == null ? '' : String(v);
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const n = (v: number | null) => (v == null ? '' : String(Math.round(v)));
  const lineas = [
    ['Región', 'Almacén', 'Caja', 'Cajeros', 'Facturas', 'Anuladas', 'Venta total', 'Efectivo', 'Tarjeta', 'Transferencia', 'Efectivo a entregar', 'Contado', 'Diferencia'],
    ...filas.map((f) => [f.region, f.almacen, f.caja, f.cajeros ?? '', f.facturas, f.anuladas, n(f.total), n(f.efectivo), n(f.tarjeta), n(f.transferencia), n(f.efectivo), f.cerrados ? n(f.contado) : '', f.cerrados ? n(f.diferencia) : '']),
  ];
  const t = totalizar(filas);
  lineas.push(['TOTAL', '', '', '', t.facturas, t.anuladas, n(t.total), n(t.efectivo), n(t.tarjeta), n(t.transferencia), n(t.efectivo), t.cerrados ? n(t.contado) : '', t.cerrados ? n(t.diferencia) : '']);

  const csv = '﻿' + lineas.map((l) => l.map(celda).join(';')).join('\r\n') + '\r\n';
  const nombre = desde === hasta ? `ventas_${desde}.csv` : `ventas_${desde}_a_${hasta}.csv`;
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${nombre}"`,
      'Cache-Control': 'no-store',
    },
  });
}
