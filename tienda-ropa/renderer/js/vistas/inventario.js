// Inventario por talla y color: existencias, entradas de mercancía, conteo físico,
// salidas y el kardex de movimientos.
import { api, estado, esAdmin } from '../api.js';
import { $, $$, esc, pesos, numero, foto, aviso, confirmar, debounce, leerPesos, prepararCamposPesos, hoy, sumarDias, fechaCorta, csv } from '../ui.js';

let pestana = 'existencias';
const normalizar = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const TIPOS = { venta: 'Venta', anulación: 'Anulación', devolución: 'Devolución', entrada: 'Entrada', salida: 'Salida', ajuste: 'Ajuste / conteo', inicial: 'Existencia inicial' };

export async function montar(cont) {
  const admin = esAdmin();
  const pestanas = [
    ['existencias', 'Existencias'],
    ...(admin ? [['entrada', 'Entrada de mercancía'], ['conteo', 'Conteo físico'], ['salida', 'Salidas']] : []),
    ['movimientos', 'Movimientos (kardex)'],
  ];
  if (!pestanas.some(([id]) => id === pestana)) pestana = 'existencias';
  cont.innerHTML = `<div class="pagina">
    <div class="cabecera"><div><h1>Inventario</h1><div class="sub">Por talla y color</div></div></div>
    <div class="pestanas">${pestanas.map(([id, t]) => `<button class="pestana" data-tab="${id}">${t}</button>`).join('')}</div>
    <div data-cuerpo></div></div>`;
  const cuerpo = $('[data-cuerpo]', cont);
  const abrir = (id) => {
    pestana = id;
    $$('[data-tab]', cont).forEach((b) => b.classList.toggle('activo', b.dataset.tab === id));
    cuerpo.innerHTML = '';
    if (id === 'existencias') existencias(cuerpo);
    else if (id === 'movimientos') movimientos(cuerpo);
    else hoja(cuerpo, id, () => abrir(id));
  };
  $$('[data-tab]', cont).forEach((b) => b.addEventListener('click', () => abrir(b.dataset.tab)));
  abrir(pestana);
}

async function existencias(el) {
  const admin = esAdmin();
  const f = { texto: '', categoria_id: '', filtro: '' };
  el.innerHTML = `
    <div class="kpis" data-kpis></div>
    <div class="panel">
      <div class="panel-cab">
        <div class="acciones" style="flex:1">
          <div class="buscador" style="max-width:380px"><input type="search" data-t placeholder="Buscar producto, talla, color o código"></div>
          <select data-c style="width:auto"><option value="">Todas las categorías</option>${estado.categorias.map((c) => `<option value="${c.id}">${esc(c.nombre)}</option>`).join('')}</select>
          <div class="chips"><button class="chip activo" data-f="">Todo</button><button class="chip" data-f="bajo">Por agotarse</button><button class="chip" data-f="cero">En cero</button><button class="chip" data-f="negativo">Negativos</button></div>
        </div>
        <button class="btn" data-excel>Exportar a Excel</button>
      </div>
      <div class="tabla-caja" style="max-height:calc(100vh - 330px)"><table class="tabla">
        <thead><tr><th>Producto</th><th>Talla</th><th>Color</th><th>Código</th><th class="n">Precio</th>${admin ? '<th class="n">Costo</th>' : ''}<th class="n">Existencias</th></tr></thead>
        <tbody data-filas></tbody></table></div>
    </div>`;
  let datos = null;
  const cargar = async () => {
    datos = await api('inventario.existencias', f);
    const t = datos.totales;
    $('[data-kpis]', el).innerHTML = `
      <div class="kpi"><div class="kpi-titulo">Prendas</div><div class="kpi-valor">${numero(t.unidades)}</div><div class="kpi-sub">${t.referencias} tallas/colores</div></div>
      <div class="kpi"><div class="kpi-titulo">Valor a precio de venta</div><div class="kpi-valor">${pesos(t.valorVenta)}</div></div>
      ${admin ? `<div class="kpi"><div class="kpi-titulo">Valor a costo</div><div class="kpi-valor">${pesos(t.valorCosto)}</div></div>` : ''}`;
    $('[data-filas]', el).innerHTML = datos.filas.map((r) => `<tr>
      <td><div class="celda-prod">${foto(r.imagen, r.nombre)}<div><strong>${esc(r.nombre)}</strong><small>${esc([r.referencia, r.categoria].filter(Boolean).join(' · '))}</small></div></div></td>
      <td>${esc(r.talla || '—')}</td><td>${esc(r.color || '—')}</td><td class="tenue">${esc(r.codigo || '')}</td>
      <td class="n">${pesos(r.precio)}</td>${admin ? `<td class="n">${pesos(r.costo)}</td>` : ''}
      <td class="n"><span class="insignia ${r.stock < 0 ? 'rojo' : r.stock === 0 ? 'rojo' : r.stock <= Math.max(r.stock_minimo, 1) ? 'ambar' : 'verde'}">${r.stock}</span></td></tr>`).join('')
      || `<tr><td colspan="7"><div class="vacio">Nada que mostrar.</div></td></tr>`;
  };
  $('[data-t]', el).addEventListener('input', debounce((e) => { f.texto = e.target.value; cargar(); }, 200));
  $('[data-c]', el).addEventListener('change', (e) => { f.categoria_id = e.target.value; cargar(); });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-f]');
    if (b) { f.filtro = b.dataset.f; $$('[data-f]', el).forEach((x) => x.classList.toggle('activo', x === b)); cargar(); }
    if (e.target.closest('[data-excel]') && datos) {
      api('sistema.guardarArchivo', {
        nombre: `Inventario ${hoy()}.csv`,
        contenido: csv(datos.filas, [
          { titulo: 'Producto', valor: (r) => r.nombre }, { titulo: 'Referencia', valor: (r) => r.referencia },
          { titulo: 'Categoría', valor: (r) => r.categoria }, { titulo: 'Talla', valor: (r) => r.talla }, { titulo: 'Color', valor: (r) => r.color },
          { titulo: 'Código', valor: (r) => r.codigo }, { titulo: 'Precio', valor: (r) => r.precio },
          ...(admin ? [{ titulo: 'Costo', valor: (r) => r.costo }] : []), { titulo: 'Existencias', valor: (r) => r.stock },
        ]),
      });
    }
  });
  cargar();
}

// Hoja para entradas, conteos y salidas: se buscan las prendas y se anotan cantidades.
function hoja(el, tipo, alTerminar) {
  const textos = {
    entrada: { ayuda: 'Mercancía que llega (compra al proveedor, confección propia…). Si escribes el costo, el costo del producto queda en el promedio.', boton: 'Guardar entrada', col: 'Entran' },
    conteo: { ayuda: 'Cuenta lo que hay en la estantería y escríbelo. Al guardar, el sistema queda con lo contado y la diferencia queda registrada.', boton: 'Guardar conteo', col: 'Contado' },
    salida: { ayuda: 'Prendas que salen sin venderse: dañadas, perdidas, devueltas al proveedor, regalos…', boton: 'Guardar salida', col: 'Salen' },
  }[tipo];
  const lineas = [];
  el.innerHTML = `
    <div class="panel"><div class="panel-cuerpo form">
      <p class="nota">${textos.ayuda}</p>
      <div style="position:relative">
        <div class="buscador"><input type="search" data-b placeholder="Busca la prenda o escanea su código y presiona Enter" autocomplete="off"></div>
        <div class="panel" data-res style="position:absolute;left:0;right:0;top:46px;z-index:5;max-height:330px;overflow:auto" hidden></div>
      </div>
      <div class="tabla-caja"><table class="tabla">
        <thead><tr><th>Producto</th><th>Talla</th><th>Color</th><th class="n">Hay ahora</th><th class="n">${textos.col}</th>${tipo === 'entrada' ? '<th class="n">Costo unitario</th>' : ''}${tipo === 'conteo' ? '<th class="n">Diferencia</th>' : ''}<th></th></tr></thead>
        <tbody data-lineas></tbody></table></div>
      <div class="fila-2">
        ${tipo === 'entrada' ? '<label>Proveedor o factura de compra<input data-proveedor placeholder="Ej.: Textiles El Valle, factura 3302"></label>' : ''}
        <label>${tipo === 'salida' ? 'Motivo (obligatorio)' : 'Nota'}<input data-nota placeholder="${tipo === 'salida' ? 'Ej.: prenda manchada' : 'Opcional'}"></label>
      </div>
      <div class="acciones"><button class="btn btn-primario btn-grande" data-guardar>${textos.boton}</button><span class="nota" data-resumen></span></div>
    </div></div>`;
  const pintar = () => {
    $('[data-lineas]', el).innerHTML = lineas.map((l, i) => `<tr data-i="${i}">
      <td><div class="celda-prod">${foto(l.imagen, l.nombre)}<div><strong>${esc(l.nombre)}</strong><small>${esc(l.codigo || '')}</small></div></div></td>
      <td>${esc(l.talla || '—')}</td><td>${esc(l.color || '—')}</td><td class="n">${l.stock}</td>
      <td class="n"><input type="number" class="num" min="0" data-k="cantidad" value="${l.cantidad}" style="width:90px"></td>
      ${tipo === 'entrada' ? `<td class="n"><input data-k="costo" data-pesos value="${l.costo === '' ? '' : numero(l.costo)}" placeholder="${pesos(l.costoActual)}" style="width:120px"></td>` : ''}
      ${tipo === 'conteo' ? `<td class="n fuerte" data-dif></td>` : ''}
      <td><button class="btn-icono" data-x title="Quitar">✕</button></td></tr>`).join('')
      || `<tr><td colspan="8"><div class="vacio">Busca arriba las prendas ${tipo === 'conteo' ? 'que vas a contar' : tipo === 'entrada' ? 'que llegaron' : 'que salen'}.</div></td></tr>`;
    prepararCamposPesos($('[data-lineas]', el));
    resumen();
  };
  const resumen = () => {
    const unidades = lineas.reduce((s, l) => s + (Number(l.cantidad) || 0), 0);
    if (tipo === 'conteo') {
      $$('[data-i]', el).forEach((tr) => {
        const l = lineas[Number(tr.dataset.i)];
        const d = (Number(l.cantidad) || 0) - l.stock;
        const td = $('[data-dif]', tr);
        td.textContent = d === 0 ? '✔' : (d > 0 ? '+' : '') + d;
        td.className = 'n fuerte ' + (d === 0 ? 'verde' : d > 0 ? 'ambar' : 'rojo');
      });
    }
    $('[data-resumen]', el).textContent = lineas.length ? `${lineas.length} líneas · ${unidades} prendas` : '';
  };
  const agregar = (r) => {
    const ya = lineas.find((l) => l.variante_id === r.id);
    if (ya) { if (tipo !== 'conteo') ya.cantidad = (Number(ya.cantidad) || 0) + 1; }
    else lineas.push({ variante_id: r.id, nombre: r.nombre, talla: r.talla, color: r.color, codigo: r.codigo, imagen: r.imagen, stock: r.stock, cantidad: tipo === 'conteo' ? r.stock : 1, costo: '', costoActual: r.costo });
    pintar();
    const fila = $(`[data-i="${lineas.findIndex((l) => l.variante_id === r.id)}"] [data-k="cantidad"]`, el);
    if (fila) { fila.focus(); fila.select(); }
  };
  const b = $('[data-b]', el);
  const res = $('[data-res]', el);
  let resultados = [];
  const buscar = async () => {
    const t = b.value.trim();
    if (!t) { res.hidden = true; return; }
    resultados = (await api('inventario.existencias', { texto: t })).filas.slice(0, 40);
    res.hidden = false;
    res.innerHTML = resultados.length ? `<table class="tabla"><tbody>${resultados.map((r, i) => `<tr class="clic" data-r="${i}">
      <td><div class="celda-prod">${foto(r.imagen, r.nombre)}<div><strong>${esc(r.nombre)}</strong><small>${esc(r.codigo || '')}</small></div></div></td>
      <td>${esc(r.talla || '—')}</td><td>${esc(r.color || '—')}</td><td class="n">Hay ${r.stock}</td></tr>`).join('')}</tbody></table>`
      : '<div class="vacio">No se encontró.</div>';
  };
  b.addEventListener('input', debounce(buscar, 180));
  b.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const t = b.value.trim();
    const exacto = (await api('inventario.existencias', { texto: t })).filas.find((r) => r.codigo === t);
    if (exacto) agregar(exacto); else if (resultados.length === 1) agregar(resultados[0]); else return;
    b.value = ''; res.hidden = true;
  });
  res.addEventListener('click', (e) => {
    const tr = e.target.closest('[data-r]'); if (!tr) return;
    agregar(resultados[Number(tr.dataset.r)]);
    b.value = ''; res.hidden = true; b.focus();
  });
  el.addEventListener('click', (e) => { if (!e.target.closest('[data-res], [data-b]')) res.hidden = true; });
  const tbody = $('[data-lineas]', el);
  tbody.addEventListener('input', (e) => {
    const tr = e.target.closest('[data-i]'); if (!tr) return;
    const l = lineas[Number(tr.dataset.i)];
    if (e.target.dataset.k === 'cantidad') l.cantidad = e.target.value;
    if (e.target.dataset.k === 'costo') l.costo = e.target.value.trim() === '' ? '' : leerPesos(e.target.value);
    resumen();
  });
  tbody.addEventListener('click', (e) => {
    const x = e.target.closest('[data-x]'); if (!x) return;
    lineas.splice(Number(x.closest('[data-i]').dataset.i), 1); pintar();
  });
  $('[data-guardar]', el).addEventListener('click', async () => {
    if (!lineas.length) return aviso('Agrega al menos una prenda.', 'error');
    const nota = $('[data-nota]', el).value;
    try {
      if (tipo === 'entrada') {
        const r = await api('inventario.entrada', { items: lineas.map((l) => ({ variante_id: l.variante_id, cantidad: Number(l.cantidad), costo: l.costo })), proveedor: $('[data-proveedor]', el).value, nota });
        aviso(`Entraron ${r.unidades} prendas.`);
      } else if (tipo === 'conteo') {
        if (!(await confirmar('El inventario quedará con lo que contaste. ¿Guardar el conteo?', { si: 'Guardar' }))) return;
        const r = await api('inventario.ajuste', { items: lineas.map((l) => ({ variante_id: l.variante_id, contado: Number(l.cantidad) })), nota });
        aviso(r.cambios ? `Listo: ${r.cambios} tallas/colores corregidos.` : 'Todo cuadraba; no hubo cambios.');
      } else {
        const r = await api('inventario.salida', { items: lineas.map((l) => ({ variante_id: l.variante_id, cantidad: Number(l.cantidad) })), motivo: nota });
        aviso(`Salieron ${r.unidades} prendas.`);
      }
      alTerminar();
    } catch (_) { /* aviso */ }
  });
  pintar();
  b.focus();
}

async function movimientos(el) {
  const f = { desde: sumarDias(hoy(), -7), hasta: hoy(), tipo: '', texto: '' };
  el.innerHTML = `<div class="panel">
    <div class="panel-cab"><div class="acciones">
      <input type="date" data-d value="${f.desde}" style="width:auto"><span class="tenue">a</span><input type="date" data-h value="${f.hasta}" style="width:auto">
      <select data-tipo style="width:auto"><option value="">Todos los movimientos</option>${Object.entries(TIPOS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
      <div class="buscador" style="min-width:260px"><input type="search" data-t placeholder="Filtrar por producto, talla o color"></div>
    </div></div>
    <div class="tabla-caja" style="max-height:calc(100vh - 260px)"><table class="tabla">
      <thead><tr><th>Fecha</th><th>Producto</th><th>Talla / color</th><th>Movimiento</th><th>Referencia / nota</th><th>Usuario</th><th class="n">Cantidad</th><th class="n">Quedó</th></tr></thead>
      <tbody data-filas></tbody></table></div></div>`;
  let filas = [];
  const pintar = () => {
    const palabras = normalizar(f.texto).split(/\s+/).filter(Boolean);
    const visibles = filas.filter((m) => palabras.every((p) => normalizar(`${m.nombre} ${m.producto_referencia} ${m.talla} ${m.color}`).includes(p)));
    $('[data-filas]', el).innerHTML = visibles.map((m) => `<tr>
      <td style="white-space:nowrap">${esc(fechaCorta(m.fecha))}</td>
      <td><div class="celda-prod">${foto(m.imagen, m.nombre)}<div><strong>${esc(m.nombre)}</strong><small>${esc(m.producto_referencia || '')}</small></div></div></td>
      <td>${esc([m.talla, m.color].filter(Boolean).join(' / ') || '—')}</td>
      <td><span class="insignia ${m.cantidad > 0 ? 'verde' : 'rojo'}">${esc(TIPOS[m.tipo] || m.tipo)}</span></td>
      <td>${esc([m.referencia, m.nota].filter(Boolean).join(' · '))}</td>
      <td>${esc(m.usuario || '')}</td>
      <td class="n fuerte ${m.cantidad > 0 ? 'verde' : 'rojo'}">${m.cantidad > 0 ? '+' : ''}${m.cantidad}</td>
      <td class="n">${m.saldo}</td></tr>`).join('') || '<tr><td colspan="8"><div class="vacio">No hay movimientos en esas fechas.</div></td></tr>';
  };
  const cargar = async () => { filas = await api('inventario.movimientos', { desde: f.desde, hasta: f.hasta, tipo: f.tipo }); pintar(); };
  $('[data-d]', el).addEventListener('change', (e) => { f.desde = e.target.value; cargar(); });
  $('[data-h]', el).addEventListener('change', (e) => { f.hasta = e.target.value; cargar(); });
  $('[data-tipo]', el).addEventListener('change', (e) => { f.tipo = e.target.value; cargar(); });
  $('[data-t]', el).addEventListener('input', debounce((e) => { f.texto = e.target.value; pintar(); }, 150));
  cargar();
}
