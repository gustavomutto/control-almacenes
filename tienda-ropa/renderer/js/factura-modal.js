// Vista previa de una factura con sus fotos, y lo que se puede hacer con ella.
import { api, estado, esAdmin } from './api.js';
import { $, esc, pesos, foto, modal, aviso, confirmar, pedirTexto, fechaCorta } from './ui.js';
import { facturaHTML, imprimirFactura } from './imprimir.js';

export async function abrirFactura(ventaOId, { recienHecha = false, alCambiar } = {}) {
  let v = typeof ventaOId === 'object' ? ventaOId : await api('ventas.obtener', { id: ventaOId });
  let formatoVista = 'carta';
  const m = modal({
    titulo: `Factura ${v.numero_texto}`,
    clase: 'modal-grande',
    contenido: '<div data-c></div>',
    botones: '<div data-b style="display:contents"></div>',
  });
  const pintar = () => {
    const devuelto = v.devoluciones.reduce((s, d) => s + d.valor, 0);
    $('[data-c]', m.el).innerHTML = `
      <div class="acciones" style="justify-content:space-between;margin-bottom:12px">
        <div class="acciones">
          ${v.estado === 'anulada' ? `<span class="insignia rojo">Anulada · ${esc(v.anulada_motivo || '')}</span>` : '<span class="insignia verde">Activa</span>'}
          ${devuelto ? `<span class="insignia ambar">Devuelto ${pesos(devuelto)}</span>` : ''}
          ${esAdmin() && v.costo_total != null && v.estado === 'activa' ? `<span class="insignia acento">Ganancia aprox. ${pesos(v.base_iva - v.costo_total)}</span>` : ''}
        </div>
        <div class="chips">
          <button class="chip ${formatoVista === 'carta' ? 'activo' : ''}" data-vista="carta">Hoja carta</button>
          <button class="chip ${formatoVista === 'ticket' ? 'activo' : ''}" data-vista="ticket">Ticket 80 mm</button>
        </div>
      </div>
      <div class="vista-factura">${facturaHTML(v, formatoVista)}</div>
      ${v.devoluciones.length ? `<div class="espacio"></div><h3>Devoluciones</h3>
        <table class="tabla"><tbody>${v.devoluciones.map((d) => `<tr><td>${esc(fechaCorta(d.fecha))}</td>
          <td>${d.items.map((i) => `${i.cantidad} × ${esc(i.descripcion)} ${esc([i.talla, i.color].filter(Boolean).join(' '))}`).join('<br>')}</td>
          <td>${esc(d.motivo)}</td><td>${esc(d.forma)}</td><td class="n fuerte">${pesos(d.valor)}</td></tr>`).join('')}</tbody></table>` : ''}`;
    const activa = v.estado === 'activa';
    const quedan = v.items.some((i) => i.cantidad > i.devuelto);
    $('[data-b]', m.el).innerHTML = `
      <div class="izq">
        ${activa && quedan ? '<button class="btn" data-devolver>↩ Devolución / cambio</button>' : ''}
        ${activa && !v.devoluciones.length && (esAdmin() || v.en_caja_abierta) ? '<button class="btn btn-texto peligro" data-anular>Anular</button>' : ''}
      </div>
      <button class="btn" data-pdf>Guardar PDF</button>
      <button class="btn" data-imprimir="carta">Imprimir hoja</button>
      <button class="btn ${recienHecha ? '' : 'btn-primario'}" data-imprimir="ticket">🖨 Imprimir ticket</button>
      ${recienHecha ? '<button class="btn btn-primario" data-cerrar>Nueva venta</button>' : ''}`;
  };
  m.el.addEventListener('click', async (e) => {
    const vista = e.target.closest('[data-vista]');
    if (vista) { formatoVista = vista.dataset.vista; pintar(); return; }
    const imp = e.target.closest('[data-imprimir]');
    if (imp) { await imprimirFactura(v, { formato: imp.dataset.imprimir }).catch(() => {}); return; }
    if (e.target.closest('[data-pdf]')) {
      const r = await imprimirFactura(v, { pdf: true }).catch(() => null);
      if (r && r.guardado) aviso('PDF guardado.');
      return;
    }
    if (e.target.closest('[data-anular]')) {
      const motivo = await pedirTexto('¿Por qué se anula? Las prendas vuelven al inventario y la venta sale de la caja.', { titulo: `Anular ${v.numero_texto}`, si: 'Anular factura' });
      if (!motivo) return;
      try {
        v = await api('ventas.anular', { id: v.id, motivo });
        aviso('Factura anulada; las prendas volvieron al inventario.');
        pintar();
        alCambiar && alCambiar(v);
      } catch (_) { /* aviso */ }
      return;
    }
    if (e.target.closest('[data-devolver]')) {
      const r = await devolucion(v);
      if (r) { v = r; pintar(); alCambiar && alCambiar(v); }
    }
  });
  pintar();
  if (recienHecha) setTimeout(() => { const b = $('[data-imprimir="ticket"]', m.el); if (b) b.focus(); }, 40);
  return m;
}

// Devolver algunas prendas (o todas): vuelven al inventario y se reembolsa.
function devolucion(v) {
  return new Promise((resolve) => {
    const factor = v.subtotal > 0 ? v.total / v.subtotal : 0;
    const formas = estado.config.formas_pago;
    const m = modal({
      titulo: `Devolución de la factura ${v.numero_texto}`,
      clase: 'modal-grande',
      contenido: `
        <p class="nota" style="margin-bottom:12px">Escoge cuántas unidades devuelve el cliente. Vuelven al inventario y el valor sale de la caja.
        Para un <strong>cambio de talla</strong>: haz la devolución y luego una venta nueva con la talla correcta.</p>
        <table class="tabla"><thead><tr><th>Producto</th><th class="n">Compró</th><th class="n">Ya devolvió</th><th class="n">Devuelve</th><th class="n">Valor</th></tr></thead>
        <tbody>${v.items.map((i) => {
    const max = i.cantidad - i.devuelto;
    return `<tr data-item="${i.id}" data-unit="${(i.total / i.cantidad) * factor}">
            <td><div class="celda-prod">${foto(i.imagen, i.descripcion)}<div>${esc(i.descripcion)}<small>${esc([i.talla && 'Talla ' + i.talla, i.color].filter(Boolean).join(' · '))}</small></div></div></td>
            <td class="n">${i.cantidad}</td><td class="n">${i.devuelto || ''}</td>
            <td class="n">${max ? `<input type="number" class="num" min="0" max="${max}" value="0" style="width:80px">` : '—'}</td>
            <td class="n" data-valor>${pesos(0)}</td></tr>`;
  }).join('')}</tbody></table>
        <div class="espacio"></div>
        <div class="fila-2 form">
          <label>Se le devuelve en<select data-forma>${formas.map((f) => `<option>${esc(f)}</option>`).join('')}</select></label>
          <label>Motivo<input data-motivo placeholder="Ej.: no le quedó, defecto, cambio de talla"></label>
        </div>`,
      botones: '<span class="izq"><span class="kpi-valor" data-total>$ 0</span></span><button class="btn" data-cerrar>Cancelar</button><button class="btn btn-primario" data-ok>Registrar devolución</button>',
      alCerrar: (r) => resolve(r || null),
    });
    const recalcular = () => {
      let total = 0;
      m.el.querySelectorAll('[data-item]').forEach((tr) => {
        const inp = tr.querySelector('input');
        const n = inp ? Math.min(Math.max(parseInt(inp.value, 10) || 0, 0), Number(inp.max)) : 0;
        const val = Math.round(Number(tr.dataset.unit) * n);
        tr.querySelector('[data-valor]').textContent = pesos(val);
        total += val;
      });
      $('[data-total]', m.el).textContent = pesos(total);
    };
    m.el.addEventListener('input', recalcular);
    $('[data-ok]', m.el).addEventListener('click', async () => {
      const items = [...m.el.querySelectorAll('[data-item]')].map((tr) => ({ venta_item_id: Number(tr.dataset.item), cantidad: parseInt((tr.querySelector('input') || {}).value, 10) || 0 })).filter((x) => x.cantidad > 0);
      if (!items.length) return aviso('Escribe cuántas unidades devuelve.', 'error');
      if (!(await confirmar('¿Registrar la devolución? Las prendas vuelven al inventario.', { si: 'Sí, registrar' }))) return;
      try {
        const r = await api('ventas.devolver', { venta_id: v.id, items, forma: $('[data-forma]', m.el).value, motivo: $('[data-motivo]', m.el).value });
        aviso('Devolución registrada.');
        m.cerrar(r);
      } catch (_) { /* aviso */ }
    });
  });
}
