// Documentos para imprimir o guardar en PDF: factura (ticket 80 mm o carta con fotos),
// cierre de caja y etiquetas con código de barras.
import { api, estado } from './api.js';
import { esc, pesos, numero, img, fechaCorta, $ } from './ui.js';
import { svg as barras } from './codigo128.js';

function esperarImagenes(raiz) {
  return Promise.all([...raiz.querySelectorAll('img')].map((i) => (i.complete ? null : new Promise((r) => { i.onload = r; i.onerror = r; }))));
}

const PAGINAS = {
  // El tamaño del rollo lo pone el controlador de la impresora térmica.
  ticket: '@page { margin: 3mm; }',
  carta: '@page { size: letter; margin: 12mm; }',
  etiquetas: '@page { size: letter; margin: 8mm; }',
};

// Pone el documento en el área de impresión y lo manda a la impresora (o a PDF).
export async function imprimir(html, { formato = 'carta', pdf = null } = {}) {
  const area = $('#impresion');
  area.innerHTML = html;
  area.className = `formato-${formato}`;
  let estilo = $('#estilo-pagina');
  if (!estilo) { estilo = document.createElement('style'); estilo.id = 'estilo-pagina'; document.head.appendChild(estilo); }
  // Para PDF de un ticket se usa media carta: el PDF necesita un alto fijo.
  estilo.textContent = pdf && formato === 'ticket' ? '@page { size: 80mm 297mm; margin: 3mm; }' : PAGINAS[formato];
  document.body.classList.add('imprimiendo');
  document.documentElement.classList.add('imprimiendo');
  await esperarImagenes(area);
  try {
    if (pdf) return await api('sistema.pdf', { nombre: pdf });
    return await api('sistema.imprimir');
  } finally {
    document.body.classList.remove('imprimiendo');
    document.documentElement.classList.remove('imprimiendo');
    area.innerHTML = '';
  }
}

function encabezado(cfg, { conLogo = true } = {}) {
  return `
    <div class="doc-tienda">
      ${conLogo && cfg.tienda_logo ? `<img class="doc-logo" src="${img(cfg.tienda_logo, false)}" alt="">` : ''}
      <div>
        <div class="doc-nombre">${esc(cfg.tienda_nombre)}</div>
        ${cfg.tienda_nit ? `<div>NIT ${esc(cfg.tienda_nit)}</div>` : ''}
        ${cfg.tienda_direccion ? `<div>${esc(cfg.tienda_direccion)}${cfg.tienda_ciudad ? ', ' + esc(cfg.tienda_ciudad) : ''}</div>` : ''}
        ${cfg.tienda_telefono ? `<div>Tel. ${esc(cfg.tienda_telefono)}</div>` : ''}
        ${cfg.tienda_email ? `<div>${esc(cfg.tienda_email)}</div>` : ''}
      </div>
    </div>`;
}

const detalleItem = (i) => [i.talla && `T. ${i.talla}`, i.color, i.referencia && `Ref. ${i.referencia}`].filter(Boolean).join(' · ');

function bloqueTotales(v, cfg) {
  const devuelto = (v.devoluciones || []).reduce((s, d) => s + d.valor, 0);
  return `
    <table class="doc-totales">
      <tr><td>Subtotal</td><td>${pesos(v.subtotal)}</td></tr>
      ${v.descuento ? `<tr><td>Descuento</td><td>− ${pesos(v.descuento)}</td></tr>` : ''}
      ${cfg.iva_porcentaje ? `<tr class="doc-suave"><td>Base gravable</td><td>${pesos(v.base_iva)}</td></tr>
        <tr class="doc-suave"><td>IVA ${numero(cfg.iva_porcentaje)}%${cfg.iva_incluido ? ' (incluido)' : ''}</td><td>${pesos(v.iva)}</td></tr>` : ''}
      <tr class="doc-total"><td>TOTAL</td><td>${pesos(v.total)}</td></tr>
      ${v.pagos.map((p) => `<tr><td>${esc(p.forma)}</td><td>${pesos(p.valor)}</td></tr>`).join('')}
      ${v.cambio ? `<tr><td>Recibido</td><td>${pesos(v.recibido)}</td></tr><tr class="doc-fuerte"><td>Cambio</td><td>${pesos(v.cambio)}</td></tr>` : ''}
      ${devuelto ? `<tr class="doc-fuerte"><td>Devuelto</td><td>− ${pesos(devuelto)}</td></tr>` : ''}
    </table>`;
}

export function facturaHTML(v, formato = estado.config.factura_formato, cfg = estado.config) {
  const anulada = v.estado === 'anulada' ? '<div class="doc-anulada">ANULADA</div>' : '';
  const cliente = v.cliente_nombre
    ? `<div class="doc-cliente"><strong>Cliente:</strong> ${esc(v.cliente_nombre)}${v.cliente_documento ? ` · CC/NIT ${esc(v.cliente_documento)}` : ''}${v.cliente_telefono ? ` · Tel. ${esc(v.cliente_telefono)}` : ''}</div>`
    : '';
  if (formato === 'ticket') {
    return `<div class="doc doc-ticket">
      ${anulada}
      ${encabezado(cfg, { conLogo: !!cfg.tienda_logo })}
      <div class="doc-linea"></div>
      <div class="doc-titulo">Factura de venta ${esc(v.numero_texto)}</div>
      <div>${esc(fechaCorta(v.fecha))}</div>
      <div>Atendió: ${esc(v.vendedor || '')}</div>
      ${cliente}
      <div class="doc-linea"></div>
      ${v.items.map((i) => `
        <div class="t-item">
          <div class="t-nombre">${esc(i.descripcion)}</div>
          ${detalleItem(i) ? `<div class="t-detalle">${esc(detalleItem(i))}</div>` : ''}
          <div class="t-fila"><span>${i.cantidad} × ${pesos(i.precio)}${i.descuento ? ` − ${pesos(i.descuento)}` : ''}</span><span>${pesos(i.total)}</span></div>
          ${i.devuelto ? `<div class="t-detalle">Devueltas: ${i.devuelto}</div>` : ''}
        </div>`).join('')}
      <div class="doc-linea"></div>
      ${bloqueTotales(v, cfg)}
      <div class="doc-linea"></div>
      <div class="doc-centro">Artículos: ${v.items.reduce((s, i) => s + i.cantidad, 0)}</div>
      ${cfg.factura_pie ? `<div class="doc-pie">${esc(cfg.factura_pie)}</div>` : ''}
      <div class="doc-barras">${barras(String(v.numero), { alto: 34, modulo: 1.4 })}</div>
    </div>`;
  }
  const conFotos = cfg.factura_fotos;
  return `<div class="doc doc-carta">
    ${anulada}
    <div class="doc-cabecera">
      ${encabezado(cfg)}
      <div class="doc-numero">
        <div class="doc-etiqueta">Factura de venta</div>
        <div class="doc-num">${esc(v.numero_texto)}</div>
        <div>${esc(fechaCorta(v.fecha))}</div>
        <div>Atendió: ${esc(v.vendedor || '')}</div>
      </div>
    </div>
    ${cliente}
    <table class="doc-items">
      <thead><tr>${conFotos ? '<th></th>' : ''}<th>Producto</th><th class="n">Cant.</th><th class="n">Precio</th><th class="n">Desc.</th><th class="n">Total</th></tr></thead>
      <tbody>
        ${v.items.map((i) => `<tr>
          ${conFotos ? `<td class="doc-foto">${i.imagen ? `<img src="${img(i.imagen)}" alt="">` : ''}</td>` : ''}
          <td><strong>${esc(i.descripcion)}</strong>${detalleItem(i) ? `<div class="doc-suave">${esc(detalleItem(i))}</div>` : ''}${i.devuelto ? `<div class="doc-suave">Devueltas: ${i.devuelto}</div>` : ''}</td>
          <td class="n">${i.cantidad}</td><td class="n">${pesos(i.precio)}</td><td class="n">${i.descuento ? pesos(i.descuento) : ''}</td><td class="n">${pesos(i.total)}</td>
        </tr>`).join('')}
      </tbody>
    </table>
    <div class="doc-final">
      <div class="doc-notas">
        ${v.nota ? `<p><strong>Nota:</strong> ${esc(v.nota)}</p>` : ''}
        ${v.estado === 'anulada' ? `<p><strong>Anulada:</strong> ${esc(v.anulada_motivo || '')}</p>` : ''}
        ${cfg.factura_pie ? `<p class="doc-pie">${esc(cfg.factura_pie)}</p>` : ''}
      </div>
      ${bloqueTotales(v, cfg)}
    </div>
  </div>`;
}

export function imprimirFactura(v, { formato, pdf = false } = {}) {
  formato = pdf ? 'carta' : (formato || estado.config.factura_formato || 'ticket');
  return imprimir(facturaHTML(v, formato), { formato, pdf: pdf ? `Factura ${v.numero_texto}` : null });
}

export function cierreHTML(r, cfg = estado.config) {
  const c = r.caja;
  const conteo = c.conteo || {};
  const filasConteo = Object.entries(conteo).map(([k, n]) => {
    const [tipo, valor] = k.split('_');
    return `<tr><td>${tipo === 'billetes' ? 'Billete' : 'Moneda'} ${pesos(valor)}</td><td class="n">${n}</td><td class="n">${pesos(n * valor)}</td></tr>`;
  }).join('');
  return `<div class="doc doc-ticket">
    ${encabezado(cfg, { conLogo: false })}
    <div class="doc-linea"></div>
    <div class="doc-titulo">${c.estado === 'cerrada' ? 'Cierre de caja' : 'Estado de caja'} #${c.id}</div>
    <div>Apertura: ${esc(fechaCorta(c.apertura))} (${esc(c.abrio || '')})</div>
    ${c.cierre ? `<div>Cierre: ${esc(fechaCorta(c.cierre))} (${esc(c.cerro || '')})</div>` : ''}
    <div class="doc-linea"></div>
    <table class="doc-totales">
      <tr><td>Facturas</td><td>${r.ventas.n}</td></tr>
      <tr class="doc-fuerte"><td>Total vendido</td><td>${pesos(r.ventas.total)}</td></tr>
      ${r.porForma.map((f) => `<tr><td>${esc(f.forma)}</td><td>${pesos(f.valor)}</td></tr>`).join('')}
      ${r.devoluciones.total ? `<tr><td>Devoluciones</td><td>− ${pesos(r.devoluciones.total)}</td></tr>` : ''}
      ${r.anuladas.n ? `<tr class="doc-suave"><td>Anuladas (${r.anuladas.n})</td><td>${pesos(r.anuladas.total)}</td></tr>` : ''}
    </table>
    <div class="doc-linea"></div>
    <div class="doc-titulo">Efectivo</div>
    <table class="doc-totales">
      <tr><td>Base</td><td>${pesos(c.base)}</td></tr>
      <tr><td>+ Ventas en efectivo</td><td>${pesos(r.ventasEfectivo)}</td></tr>
      ${r.ingresos ? `<tr><td>+ Ingresos</td><td>${pesos(r.ingresos)}</td></tr>` : ''}
      ${r.gastos ? `<tr><td>− Gastos</td><td>${pesos(r.gastos)}</td></tr>` : ''}
      ${r.retiros ? `<tr><td>− Retiros</td><td>${pesos(r.retiros)}</td></tr>` : ''}
      ${r.devoluciones.efectivo ? `<tr><td>− Devoluciones</td><td>${pesos(r.devoluciones.efectivo)}</td></tr>` : ''}
      <tr class="doc-total"><td>Debe haber</td><td>${pesos(r.efectivoEsperado)}</td></tr>
      ${c.efectivo_contado != null ? `<tr class="doc-fuerte"><td>Contado</td><td>${pesos(c.efectivo_contado)}</td></tr>
        <tr class="doc-fuerte"><td>${c.diferencia === 0 ? 'Cuadra exacto' : c.diferencia > 0 ? 'Sobra' : 'Falta'}</td><td>${pesos(Math.abs(c.diferencia))}</td></tr>` : ''}
    </table>
    ${r.movimientos.length ? `<div class="doc-linea"></div><div class="doc-titulo">Movimientos</div>
      <table class="doc-totales">${r.movimientos.map((m) => `<tr><td>${m.tipo === 'gasto' ? 'Gasto' : m.tipo === 'ingreso' ? 'Ingreso' : 'Retiro'}: ${esc(m.concepto)}</td><td>${m.tipo === 'ingreso' ? '' : '− '}${pesos(m.valor)}</td></tr>`).join('')}</table>` : ''}
    ${filasConteo ? `<div class="doc-linea"></div><div class="doc-titulo">Conteo</div><table class="doc-totales doc-conteo">${filasConteo}</table>` : ''}
    ${c.nota ? `<div class="doc-linea"></div><div>Nota: ${esc(c.nota)}</div>` : ''}
    <div class="doc-firmas"><div>Entrega</div><div>Recibe</div></div>
  </div>`;
}

export function imprimirCierre(r, { pdf = false } = {}) {
  return imprimir(cierreHTML(r), { formato: 'ticket', pdf: pdf ? `Cierre de caja ${r.caja.id}` : null });
}

// etiquetas: [{ producto, variante, cantidad }]
export function etiquetasHTML(etiquetas, cfg = estado.config) {
  return `<div class="etiquetas">${etiquetas.flatMap(({ producto, variante, cantidad }) => Array.from({ length: cantidad }, () => `
    <div class="etiqueta">
      <div class="e-tienda">${esc(cfg.tienda_nombre)}</div>
      <div class="e-nombre">${esc(producto.nombre)}</div>
      <div class="e-variante">${esc([variante.talla && `Talla ${variante.talla}`, variante.color].filter(Boolean).join(' · '))}</div>
      <div class="e-barras">${barras(variante.codigo, { alto: 38, modulo: 1.5 })}</div>
      <div class="e-pie"><span>${esc(variante.codigo)}</span><strong>${pesos(variante.precio)}</strong></div>
    </div>`)).join('')}</div>`;
}

export function imprimirEtiquetas(etiquetas, { pdf = false } = {}) {
  return imprimir(etiquetasHTML(etiquetas), { formato: 'etiquetas', pdf: pdf ? 'Etiquetas' : null });
}
