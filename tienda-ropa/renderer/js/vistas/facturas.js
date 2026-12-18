// Facturas del día (o de cualquier rango), con totales por forma de pago.
import { api, estado, esAdmin } from '../api.js';
import { $, esc, pesos, foto, hoy, sumarDias, diaLargo, hora, fechaCorta, debounce, csv } from '../ui.js';
import { abrirFactura } from '../factura-modal.js';

let filtro = { desde: hoy(), hasta: hoy(), texto: '', forma: '', estado: '' };

export async function montar(cont) {
  // Al volver otro día, arranca en el día de hoy.
  if (filtro.hasta < hoy() && filtro.desde === filtro.hasta) filtro = { ...filtro, desde: hoy(), hasta: hoy() };
  cont.innerHTML = `<div class="pagina">
    <div class="cabecera">
      <div><h1>Facturas</h1><div class="sub" data-sub></div></div>
      <div class="acciones">
        <button class="btn" data-dia="-1" title="Día anterior">‹</button>
        <input type="date" data-desde value="${filtro.desde}" style="width:auto">
        <span class="tenue">a</span>
        <input type="date" data-hasta value="${filtro.hasta}" style="width:auto">
        <button class="btn" data-dia="1" title="Día siguiente">›</button>
        <button class="btn" data-hoy>Hoy</button>
        <button class="btn" data-excel>Exportar a Excel</button>
      </div>
    </div>
    <div class="kpis" data-kpis></div>
    <div class="panel">
      <div class="panel-cab">
        <div class="buscador" style="max-width:420px"><input type="search" data-texto placeholder="Buscar por número (en todas las fechas), cliente o producto" value="${esc(filtro.texto)}"></div>
        <div class="acciones">
          <select data-forma style="width:auto"><option value="">Todas las formas de pago</option>${estado.config.formas_pago.map((f) => `<option ${f === filtro.forma ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select>
          <select data-estado style="width:auto"><option value="">Activas y anuladas</option><option value="activa" ${filtro.estado === 'activa' ? 'selected' : ''}>Solo activas</option><option value="anulada" ${filtro.estado === 'anulada' ? 'selected' : ''}>Solo anuladas</option></select>
        </div>
      </div>
      <div class="tabla-caja"><table class="tabla">
        <thead><tr><th>Factura</th><th>Hora</th><th>Productos</th><th>Cliente</th><th>Vendedor</th><th>Pago</th><th class="n">Total</th></tr></thead>
        <tbody data-filas></tbody>
      </table></div>
    </div>
  </div>`;

  let datos = null;
  async function cargar() {
    datos = await api('ventas.listar', filtro);
    const t = datos.totales;
    const unDia = filtro.desde === filtro.hasta;
    $('[data-sub]', cont).textContent = /^\s*[a-z]*-?\s*\d+\s*$/i.test(filtro.texto) && filtro.texto
      ? 'Buscando la factura en todas las fechas'
      : unDia ? diaLargo(filtro.desde) : `Del ${diaLargo(filtro.desde)} al ${diaLargo(filtro.hasta)}`;
    const formas = Object.entries(t.porForma).sort((a, b) => b[1] - a[1]);
    $('[data-kpis]', cont).innerHTML = `
      <div class="kpi destacado"><div class="kpi-titulo">Vendido${t.devuelto ? ' (neto)' : ''}</div><div class="kpi-valor">${pesos(t.neto)}</div><div class="kpi-sub">${t.facturas} facturas · ${t.unidades} prendas</div></div>
      ${formas.map(([f, v]) => `<div class="kpi"><div class="kpi-titulo">${esc(f)}</div><div class="kpi-valor">${pesos(v)}</div></div>`).join('')}
      <div class="kpi"><div class="kpi-titulo">Ticket promedio</div><div class="kpi-valor">${pesos(t.promedio)}</div>${t.anuladas ? `<div class="kpi-sub">${t.anuladas} anuladas</div>` : ''}</div>
      ${t.devuelto ? `<div class="kpi"><div class="kpi-titulo">Devoluciones</div><div class="kpi-valor rojo">− ${pesos(t.devuelto)}</div></div>` : ''}
      ${esAdmin() && t.costo != null ? `<div class="kpi"><div class="kpi-titulo">Costo de lo vendido</div><div class="kpi-valor">${pesos(t.costo)}</div></div>` : ''}`;
    $('[data-filas]', cont).innerHTML = datos.ventas.length ? datos.ventas.map((v) => `
      <tr class="clic ${v.estado === 'anulada' ? 'anulada' : ''}" data-id="${v.id}">
        <td class="fuerte">${esc(v.numero_texto)} ${v.estado === 'anulada' ? '<span class="insignia rojo">Anulada</span>' : ''}${v.devuelto ? '<span class="insignia ambar">Devolución</span>' : ''}</td>
        <td>${unDia ? hora(v.fecha) : esc(fechaCorta(v.fecha))}</td>
        <td><div class="celda-prod">${foto(v.imagen, v.productos)}<div style="max-width:320px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(v.productos)}<small>${v.unidades} ${v.unidades === 1 ? 'prenda' : 'prendas'}</small></div></div></td>
        <td>${esc(v.cliente || '—')}</td>
        <td>${esc(v.vendedor)}</td>
        <td>${v.pagos.map((p) => `<span class="insignia">${esc(p.forma)}</span>`).join(' ')}</td>
        <td class="n fuerte">${pesos(v.total)}</td>
      </tr>`).join('')
      : '<tr><td colspan="7"><div class="vacio"><span class="grande">🧾</span>No hay facturas en estas fechas.</div></td></tr>';
  }

  const poner = (desde, hasta) => {
    filtro.desde = desde; filtro.hasta = hasta;
    $('[data-desde]', cont).value = desde; $('[data-hasta]', cont).value = hasta;
    cargar();
  };
  cont.addEventListener('click', (e) => {
    const d = e.target.closest('[data-dia]');
    if (d) { const n = Number(d.dataset.dia); const dia = sumarDias(n < 0 ? filtro.desde : filtro.hasta, n); poner(dia, dia); }
    if (e.target.closest('[data-hoy]')) poner(hoy(), hoy());
    const fila = e.target.closest('tr[data-id]');
    if (fila) abrirFactura(Number(fila.dataset.id), { alCambiar: cargar });
    if (e.target.closest('[data-excel]')) exportar();
  });
  cont.addEventListener('change', (e) => {
    if (e.target.matches('[data-desde]')) { filtro.desde = e.target.value; if (filtro.hasta < filtro.desde) poner(filtro.desde, filtro.desde); else cargar(); }
    if (e.target.matches('[data-hasta]')) { filtro.hasta = e.target.value; if (filtro.hasta < filtro.desde) poner(filtro.hasta, filtro.hasta); else cargar(); }
    if (e.target.matches('[data-forma]')) { filtro.forma = e.target.value; cargar(); }
    if (e.target.matches('[data-estado]')) { filtro.estado = e.target.value; cargar(); }
  });
  $('[data-texto]', cont).addEventListener('input', debounce((e) => { filtro.texto = e.target.value.trim(); cargar(); }, 250));

  function exportar() {
    if (!datos || !datos.ventas.length) return;
    const contenido = csv(datos.ventas, [
      { titulo: 'Factura', valor: (v) => v.numero_texto },
      { titulo: 'Fecha', valor: (v) => v.fecha },
      { titulo: 'Estado', valor: (v) => v.estado },
      { titulo: 'Cliente', valor: (v) => v.cliente },
      { titulo: 'Documento', valor: (v) => v.documento },
      { titulo: 'Vendedor', valor: (v) => v.vendedor },
      { titulo: 'Productos', valor: (v) => v.productos },
      { titulo: 'Prendas', valor: (v) => v.unidades },
      { titulo: 'Formas de pago', valor: (v) => v.pagos.map((p) => `${p.forma} ${p.valor}`).join(' + ') },
      { titulo: 'Descuento', valor: (v) => v.descuento },
      { titulo: 'Total', valor: (v) => v.total },
      { titulo: 'Devuelto', valor: (v) => v.devuelto },
      ...(esAdmin() ? [{ titulo: 'Costo', valor: (v) => v.costo_total }] : []),
    ]);
    api('sistema.guardarArchivo', { nombre: `Facturas ${filtro.desde} a ${filtro.hasta}.csv`, contenido });
  }

  await cargar();
}
