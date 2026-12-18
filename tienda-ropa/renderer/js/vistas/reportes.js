// Reportes del administrador: ventas, ganancia, lo más vendido (con fotos),
// categorías, tallas, formas de pago, vendedores e inventario.
import { api } from '../api.js';
import { $, esc, pesos, numero, porcentaje, foto, hoy, sumarDias, diaLargo, csv } from '../ui.js';

const PERIODOS = [
  ['hoy', 'Hoy'], ['7', 'Últimos 7 días'], ['mes', 'Este mes'], ['mes-ant', 'Mes anterior'], ['30', 'Últimos 30 días'], ['anio', 'Este año'],
];
let rango = { desde: sumarDias(hoy(), -6), hasta: hoy(), periodo: '7' };

function calcular(p) {
  const h = hoy();
  const [a, m] = h.split('-').map(Number);
  const dos = (n) => String(n).padStart(2, '0');
  if (p === 'hoy') return { desde: h, hasta: h };
  if (p === '7') return { desde: sumarDias(h, -6), hasta: h };
  if (p === '30') return { desde: sumarDias(h, -29), hasta: h };
  if (p === 'mes') return { desde: `${a}-${dos(m)}-01`, hasta: h };
  if (p === 'anio') return { desde: `${a}-01-01`, hasta: h };
  if (p === 'mes-ant') {
    const am = m === 1 ? a - 1 : a; const mm = m === 1 ? 12 : m - 1;
    return { desde: `${am}-${dos(mm)}-01`, hasta: sumarDias(`${a}-${dos(m)}-01`, -1) };
  }
  return rango;
}

// Barras verticales de una sola serie, con su valor al pasar el mouse.
function graficoDias(dias) {
  const ancho = 900; const alto = 230; const izq = 64; const abajo = 26; const arriba = 10;
  const max = Math.max(...dias.map((d) => d.total), 1);
  const paso = (ancho - izq) / dias.length;
  const barra = Math.max(Math.min(paso - 2, 46), 2);
  const y = (v) => arriba + (alto - abajo - arriba) * (1 - v / max);
  const lineas = [0, 0.5, 1].map((f) => {
    const v = max * f;
    return `<line class="eje" x1="${izq}" x2="${ancho}" y1="${y(v)}" y2="${y(v)}"/><text x="${izq - 8}" y="${y(v) + 4}" text-anchor="end">${v >= 1e6 ? numero(Math.round(v / 1e5) / 10) + ' M' : numero(Math.round(v / 1000)) + ' mil'}</text>`;
  }).join('');
  const cadaCuanto = Math.ceil(dias.length / 12);
  const barras = dias.map((d, i) => {
    const x = izq + i * paso + (paso - barra) / 2;
    const top = y(d.total); const base = y(0);
    const r = Math.min(4, barra / 2, base - top);
    const forma = d.total > 0
      ? `<path class="barra" d="M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + barra - r} Q${x + barra},${top} ${x + barra},${top + r} V${base} Z"/>`
      : '';
    const etiqueta = i % cadaCuanto === 0 ? `<text x="${x + barra / 2}" y="${alto - 8}" text-anchor="middle">${Number(d.dia.slice(8))}/${Number(d.dia.slice(5, 7))}</text>` : '';
    // Área sensible más grande que la barra.
    return `<g data-tip="${esc(diaLargo(d.dia))}: ${esc(pesos(d.total))} · ${d.facturas} facturas">${forma}<rect x="${izq + i * paso}" y="${arriba}" width="${paso}" height="${alto - abajo - arriba}" fill="transparent"/>${etiqueta}</g>`;
  }).join('');
  return `<svg class="grafico" viewBox="0 0 ${ancho} ${alto}" preserveAspectRatio="none" role="img" aria-label="Ventas por día">${lineas}${barras}</svg>`;
}

function barrasH(filas, etiqueta, valor, formato = pesos) {
  if (!filas.length) return '<p class="nota">Sin datos en este periodo.</p>';
  const max = Math.max(...filas.map(valor), 1);
  return `<div class="barras-h">${filas.map((f) => `<div class="barra-h">
    <span class="etq" title="${esc(etiqueta(f))}">${esc(etiqueta(f))}</span>
    <span class="pista"><span class="relleno" style="width:${Math.max((valor(f) / max) * 100, 1)}%"></span></span>
    <span class="fuerte">${formato(valor(f))}</span></div>`).join('')}</div>`;
}

export async function montar(cont) {
  cont.innerHTML = `<div class="pagina">
    <div class="cabecera"><div><h1>Reportes</h1><div class="sub" data-sub></div></div>
      <div class="acciones">
        <div class="chips" data-periodos>${PERIODOS.map(([id, t]) => `<button class="chip" data-p="${id}">${t}</button>`).join('')}</div>
        <input type="date" data-d style="width:auto"><span class="tenue">a</span><input type="date" data-h style="width:auto">
        <button class="btn" data-excel>Exportar</button>
      </div></div>
    <div data-cuerpo></div></div>`;
  let r = null;
  const tip = document.createElement('div');
  tip.className = 'tooltip-grafico';
  tip.hidden = true;
  document.body.appendChild(tip);

  async function cargar() {
    $('[data-d]', cont).value = rango.desde;
    $('[data-h]', cont).value = rango.hasta;
    cont.querySelectorAll('[data-p]').forEach((b) => b.classList.toggle('activo', b.dataset.p === rango.periodo));
    r = await api('reportes.resumen', { desde: rango.desde, hasta: rango.hasta });
    const k = r.kpi;
    $('[data-sub]', cont).textContent = rango.desde === rango.hasta ? diaLargo(rango.desde) : `Del ${diaLargo(rango.desde)} al ${diaLargo(rango.hasta)}`;
    $('[data-cuerpo]', cont).innerHTML = `
      <div class="kpis">
        <div class="kpi destacado"><div class="kpi-titulo">Ventas netas</div><div class="kpi-valor">${pesos(k.ventasNetas)}</div><div class="kpi-sub">${k.facturas} facturas · ${numero(k.unidades)} prendas</div></div>
        <div class="kpi"><div class="kpi-titulo">Ganancia (sin IVA)</div><div class="kpi-valor ${k.ganancia < 0 ? 'rojo' : 'verde'}">${pesos(k.ganancia)}</div><div class="kpi-sub">Margen ${porcentaje(k.margen)}</div></div>
        <div class="kpi"><div class="kpi-titulo">Ganancia menos gastos</div><div class="kpi-valor">${pesos(k.gananciaMenosGastos)}</div><div class="kpi-sub">Gastos de caja ${pesos(k.gastos)}</div></div>
        <div class="kpi"><div class="kpi-titulo">Ticket promedio</div><div class="kpi-valor">${pesos(k.ticketPromedio)}</div><div class="kpi-sub">Descuentos dados ${pesos(k.descuentos)}</div></div>
        <div class="kpi"><div class="kpi-titulo">Devoluciones</div><div class="kpi-valor">${pesos(k.devoluciones)}</div><div class="kpi-sub">${k.devolucionesN} · anuladas ${k.anuladas}</div></div>
        <div class="kpi"><div class="kpi-titulo">IVA cobrado</div><div class="kpi-valor">${pesos(k.iva)}</div><div class="kpi-sub">Costo vendido ${pesos(k.costo)}</div></div>
      </div>
      <div class="panel"><div class="panel-cab"><h2>Ventas por día</h2><span class="nota">Pasa el mouse sobre una barra para ver el valor</span></div>
        <div class="panel-cuerpo" data-grafico>${graficoDias(r.dias)}</div></div>
      <div class="espacio"></div>
      <div class="panel"><div class="panel-cab"><h2>Lo más vendido</h2></div><div class="panel-cuerpo">
        ${r.top.length ? `<div class="top">${r.top.map((t, i) => `<div class="top-item">${foto(t.imagen, t.nombre)}<span class="pos-num">${i + 1}</span>
          <div class="nombre">${esc(t.nombre)}</div><small>${t.unidades} vendidas · ${pesos(t.valor)}</small><br><small class="${t.stock <= 0 ? 'rojo' : ''}">Quedan ${t.stock}</small></div>`).join('')}</div>`
    : '<p class="nota">No hubo ventas en este periodo.</p>'}
      </div></div>
      <div class="espacio"></div>
      <div class="rejilla-3">
        <div class="panel"><div class="panel-cab"><h2>Por categoría</h2></div><div class="panel-cuerpo">${barrasH(r.porCategoria, (f) => f.categoria, (f) => f.valor)}</div></div>
        <div class="panel"><div class="panel-cab"><h2>Formas de pago</h2></div><div class="panel-cuerpo">${barrasH(r.porForma, (f) => f.forma, (f) => f.valor)}</div></div>
        <div class="panel"><div class="panel-cab"><h2>Tallas más vendidas</h2></div><div class="panel-cuerpo">${barrasH(r.porTalla.slice(0, 10), (f) => f.talla, (f) => f.unidades, (n) => `${n} und.`)}</div></div>
        <div class="panel"><div class="panel-cab"><h2>Colores más vendidos</h2></div><div class="panel-cuerpo">${barrasH(r.porColor, (f) => f.color, (f) => f.unidades, (n) => `${n} und.`)}</div></div>
        <div class="panel"><div class="panel-cab"><h2>Por vendedor</h2></div><div class="panel-cuerpo">${barrasH(r.porVendedor, (f) => `${f.vendedor} (${f.facturas})`, (f) => f.total)}</div></div>
        <div class="panel"><div class="panel-cab"><h2>Horas de más venta</h2></div><div class="panel-cuerpo">${barrasH(r.porHora, (f) => `${f.hora % 12 || 12}:00 ${f.hora < 12 ? 'a. m.' : 'p. m.'}`, (f) => f.total)}</div></div>
      </div>
      <div class="espacio"></div>
      <div class="rejilla-2">
        <div class="panel"><div class="panel-cab"><h2>Gastos de caja</h2><span class="fuerte">${pesos(k.gastos)}</span></div><div class="panel-cuerpo">${barrasH(r.gastos, (f) => f.concepto, (f) => f.valor)}</div></div>
        <div class="panel"><div class="panel-cab"><h2>Inventario hoy</h2></div><div class="panel-cuerpo">
          <table class="desglose">
            <tr><td>Productos activos</td><td class="n">${numero(r.inventario.productos)}</td></tr>
            <tr><td>Prendas en existencia</td><td class="n">${numero(r.inventario.unidades)}</td></tr>
            <tr><td>Valor a costo</td><td class="n">${pesos(r.inventario.costo)}</td></tr>
            <tr><td>Valor a precio de venta</td><td class="n">${pesos(r.inventario.venta)}</td></tr>
            <tr><td>Tallas/colores agotados</td><td class="n ${r.inventario.agotados ? 'rojo' : ''}">${numero(r.inventario.agotados)}</td></tr>
          </table></div></div>
      </div>`;
  }

  cont.addEventListener('click', (e) => {
    const b = e.target.closest('[data-p]');
    if (b) { rango = { ...calcular(b.dataset.p), periodo: b.dataset.p }; cargar(); }
    if (e.target.closest('[data-excel]') && r) {
      api('sistema.guardarArchivo', {
        nombre: `Ventas por día ${rango.desde} a ${rango.hasta}.csv`,
        contenido: csv(r.dias, [{ titulo: 'Día', valor: (d) => d.dia }, { titulo: 'Facturas', valor: (d) => d.facturas }, { titulo: 'Ventas netas', valor: (d) => d.total }]),
      });
    }
  });
  cont.addEventListener('change', (e) => {
    if (e.target.matches('[data-d]')) { rango = { ...rango, desde: e.target.value, periodo: '' }; if (rango.hasta < rango.desde) rango.hasta = rango.desde; cargar(); }
    if (e.target.matches('[data-h]')) { rango = { ...rango, hasta: e.target.value, periodo: '' }; if (rango.hasta < rango.desde) rango.desde = rango.hasta; cargar(); }
  });
  cont.addEventListener('mousemove', (e) => {
    const g = e.target.closest('[data-tip]');
    if (!g) { tip.hidden = true; return; }
    tip.hidden = false;
    tip.textContent = g.dataset.tip;
    tip.style.left = `${e.clientX + 14}px`;
    tip.style.top = `${e.clientY - 34}px`;
  });
  cont.addEventListener('mouseleave', () => { tip.hidden = true; });

  await cargar();
  return () => tip.remove();
}
