// Punto de venta: catálogo con fotos a la izquierda y la venta actual a la derecha.
import { api, estado, esAdmin } from '../api.js';
import { $, $$, esc, pesos, numero, foto, img, aviso, modal, verFoto, debounce, leerPesos, prepararCamposPesos, pedirTexto } from '../ui.js';
import { abrirFactura } from '../factura-modal.js';
import { pedirApertura } from './caja.js';

// La venta en curso sobrevive aunque se cambie de pantalla.
const venta = { lineas: [], cliente: null, descuento: 0, nota: '' };
let filtros = { texto: '', categoria: '', conStock: true };

const puedeCambiarPrecio = () => esAdmin() || estado.config.vendedor_cambia_precio;
const puedeDescontar = () => esAdmin() || estado.config.vendedor_descuento;

function totales() {
  const subtotal = venta.lineas.reduce((s, l) => s + Math.max(l.precio * l.cantidad - l.descuento, 0), 0);
  const descLineas = venta.lineas.reduce((s, l) => s + l.descuento, 0);
  const desc = Math.min(venta.descuento, subtotal);
  const neto = subtotal - desc;
  const tasa = estado.config.iva_porcentaje / 100;
  let iva; let total;
  if (estado.config.iva_incluido) { total = neto; iva = total - Math.round(total / (1 + tasa)); } else { iva = Math.round(neto * tasa); total = neto + iva; }
  const unidades = venta.lineas.reduce((s, l) => s + l.cantidad, 0);
  return { subtotal, descLineas, desc, iva, total, unidades };
}

// Interpreta «10%» o «5.000» sobre una base.
function leerDescuento(texto, base) {
  const t = String(texto || '').trim();
  if (!t) return 0;
  if (t.endsWith('%')) return Math.round(base * Math.min(Number(t.replace(/[^\d.,]/g, '').replace(',', '.')) || 0, 100) / 100);
  return Math.min(leerPesos(t), base);
}

export async function montar(cont) {
  const cats = estado.categorias.filter((c) => c.productos > 0);
  cont.innerHTML = `
    <div class="pos">
      <section class="pos-catalogo">
        <div class="pos-barra">
          <div class="arriba">
            <div class="buscador"><input type="search" id="buscar" placeholder="Buscar por nombre, talla, color o referencia… o escanea el código" autocomplete="off"></div>
            <label class="check"><input type="checkbox" id="con-stock" ${filtros.conStock ? 'checked' : ''}> Solo con existencias</label>
          </div>
          <div class="chips" id="cats">
            <button class="chip" data-cat="">Todo</button>
            ${cats.map((c) => `<button class="chip" data-cat="${c.id}">${esc(c.nombre)}</button>`).join('')}
          </div>
        </div>
        <div class="pos-rejilla" id="rejilla"></div>
      </section>
      <aside class="carrito">
        <div class="carrito-cab">
          <div class="titulo"><h2>Venta actual</h2><button class="btn-texto peligro" id="vaciar">Vaciar</button></div>
          <div class="cliente-sel" id="cliente" tabindex="0"></div>
        </div>
        <div class="carrito-lista" id="lista"></div>
        <div class="carrito-pie" id="pie"></div>
      </aside>
    </div>`;

  let productos = [];
  const buscar = $('#buscar', cont);
  buscar.value = filtros.texto;

  const pintarCats = () => $$('[data-cat]', cont).forEach((b) => b.classList.toggle('activo', b.dataset.cat === String(filtros.categoria)));

  async function cargar() {
    productos = await api('productos.listar', { texto: filtros.texto, categoria_id: filtros.categoria || undefined, conStock: filtros.conStock });
    pintarRejilla();
  }

  function pintarRejilla() {
    const r = $('#rejilla', cont);
    if (!productos.length) {
      r.innerHTML = `<div class="vacio" style="grid-column:1/-1"><span class="grande">🔎</span>${filtros.texto || filtros.categoria ? 'No hay productos con esa búsqueda.' : 'Todavía no hay productos. Créalos en «Productos».'}</div>`;
      return;
    }
    r.innerHTML = productos.map((p) => {
      const tallas = [...new Set(p.variantes.filter((v) => v.stock > 0 && v.talla).map((v) => v.talla))];
      const precios = p.variantes.map((v) => v.precio);
      const min = Math.min(...precios); const max = Math.max(...precios);
      return `<button class="tarjeta ${p.stock <= 0 ? 'agotado' : ''}" data-p="${p.id}" title="${esc(p.nombre)}">
        ${foto(p.imagen, p.nombre)}
        <span class="stock ${p.stock <= 0 ? 'cero' : ''}">${p.stock <= 0 ? 'Agotado' : p.stock + ' und.'}</span>
        <span class="tarjeta-info">
          <span class="tarjeta-nombre">${esc(p.nombre)}</span>
          <span class="tarjeta-precio">${min === max ? pesos(min) : `${pesos(min)} – ${pesos(max)}`}</span>
          <span class="tarjeta-tallas">${tallas.length ? 'Tallas: ' + esc(tallas.join(', ')) : esc(p.variantes.map((v) => v.color).filter(Boolean).join(', ') || p.categoria || '')}</span>
        </span>
      </button>`;
    }).join('');
  }

  function agregar(producto, variante, cantidad = 1) {
    const ya = venta.lineas.find((l) => l.variante.id === variante.id);
    const enVenta = (ya ? ya.cantidad : 0) + cantidad;
    if (!estado.config.vender_sin_stock && enVenta > variante.stock) {
      aviso(`De ${producto.nombre} ${[variante.talla, variante.color].filter(Boolean).join(' ')} solo hay ${variante.stock}.`, 'error');
      return false;
    }
    if (ya) ya.cantidad = enVenta;
    else venta.lineas.push({ producto, variante, cantidad, precio: variante.precio, descuento: 0 });
    pintarVenta();
    const el = $(`[data-linea="${variante.id}"]`, cont);
    if (el) { el.scrollIntoView({ block: 'nearest' }); el.animate([{ background: '#f6e9ee' }, { background: 'transparent' }], 700); }
    return true;
  }

  function elegirVariante(p, varianteInicial) {
    const activas = p.variantes;
    if (activas.length === 1 && !varianteInicial) { agregar(p, activas[0]); return; }
    const tallas = [...new Set(activas.map((v) => v.talla))];
    const colores = [...new Set(activas.map((v) => v.color))];
    let sel = varianteInicial ? { talla: varianteInicial.talla, color: varianteInicial.color } : {
      talla: tallas.length === 1 ? tallas[0] : null, color: colores.length === 1 ? colores[0] : null,
    };
    let cantidad = 1;
    const disponible = (v) => estado.config.vender_sin_stock || v.stock > 0;
    const m = modal({
      titulo: p.nombre,
      clase: 'modal-grande',
      contenido: '<div class="elegir" data-cuerpo></div>',
      botones: '<button class="btn" data-cerrar>Cancelar</button><button class="btn btn-primario btn-grande" data-agregar>Agregar a la venta</button>',
    });
    const actual = () => activas.find((v) => v.talla === sel.talla && v.color === sel.color);
    const pintar = () => {
      const v = actual();
      const fotoVer = (v && v.imagen) || (sel.color && (activas.find((x) => x.color === sel.color && x.imagen) || {}).imagen) || p.imagen;
      $('[data-cuerpo]', m.el).innerHTML = `
        <div>${fotoVer ? `<img class="elegir-foto" src="${img(fotoVer, false)}" data-zoom="${fotoVer}" alt="">` : foto('', p.nombre, 'elegir-foto')}</div>
        <div>
          <div class="nota">${esc([p.categoria, p.marca, p.referencia && 'Ref. ' + p.referencia].filter(Boolean).join(' · '))}</div>
          <div class="elegir-precio">${pesos(v ? v.precio : p.precio)}</div>
          ${p.descripcion ? `<p class="nota">${esc(p.descripcion)}</p>` : ''}
          ${tallas.length > 1 || tallas[0] ? `<h3>Talla</h3><div class="opciones">${tallas.map((t) => {
    const hay = activas.filter((x) => x.talla === t && (!sel.color || x.color === sel.color));
    const stock = hay.reduce((s, x) => s + x.stock, 0);
    return `<button class="opcion ${sel.talla === t ? 'activo' : ''}" data-talla="${esc(t)}" ${hay.some(disponible) ? '' : 'disabled'}>${esc(t || 'Única')}<small>${stock} und.</small></button>`;
  }).join('')}</div>` : ''}
          ${colores.length > 1 || colores[0] ? `<h3>Color</h3><div class="opciones">${colores.map((c) => {
    const hay = activas.filter((x) => x.color === c && (!sel.talla || x.talla === sel.talla));
    const stock = hay.reduce((s, x) => s + x.stock, 0);
    return `<button class="opcion ${sel.color === c ? 'activo' : ''}" data-color="${esc(c)}" ${hay.some(disponible) ? '' : 'disabled'}>${esc(c || 'Sin color')}<small>${stock} und.</small></button>`;
  }).join('')}</div>` : ''}
          <h3>Cantidad</h3>
          <div class="cantidad"><button data-menos>−</button><input value="${cantidad}" data-cant inputmode="numeric"><button data-mas>+</button></div>
          <p class="nota" style="margin-top:12px">${v ? `Código ${esc(v.codigo)} · <strong>${v.stock}</strong> disponibles` : 'Escoge la talla y el color.'}</p>
        </div>`;
      $('[data-agregar]', m.el).disabled = !v || !disponible(v);
    };
    m.el.addEventListener('click', (e) => {
      const t = e.target.closest('[data-talla]'); const c = e.target.closest('[data-color]');
      if (t) { sel.talla = t.dataset.talla; if (sel.color != null && !activas.some((x) => x.talla === sel.talla && x.color === sel.color)) sel.color = colores.length === 1 ? colores[0] : null; pintar(); }
      if (c) { sel.color = c.dataset.color; if (sel.talla != null && !activas.some((x) => x.talla === sel.talla && x.color === sel.color)) sel.talla = tallas.length === 1 ? tallas[0] : null; pintar(); }
      if (e.target.closest('[data-mas]')) { cantidad++; $('[data-cant]', m.el).value = cantidad; }
      if (e.target.closest('[data-menos]')) { cantidad = Math.max(1, cantidad - 1); $('[data-cant]', m.el).value = cantidad; }
      const z = e.target.closest('[data-zoom]'); if (z) verFoto(z.dataset.zoom, p.nombre);
    });
    m.el.addEventListener('input', (e) => { if (e.target.matches('[data-cant]')) cantidad = Math.max(1, parseInt(e.target.value, 10) || 1); });
    $('[data-agregar]', m.el).addEventListener('click', () => { const v = actual(); if (v && agregar(p, v, cantidad)) m.cerrar(); });
    pintar();
  }

  function pintarVenta() {
    const lista = $('#lista', cont);
    const cli = $('#cliente', cont);
    cli.className = 'cliente-sel' + (venta.cliente ? ' con-cliente' : '');
    cli.innerHTML = venta.cliente
      ? `👤 <span><strong>${esc(venta.cliente.nombre)}</strong>${venta.cliente.documento ? ` · ${esc(venta.cliente.documento)}` : ''}</span><button class="btn-icono x" data-quitar-cliente title="Quitar cliente">✕</button>`
      : '👤 <span>Cliente (opcional) — clic para escoger</span>';
    if (!venta.lineas.length) {
      lista.innerHTML = '<div class="carrito-vacio"><span class="grande">🛍️</span>Toca un producto para agregarlo<br><small>o escanea su código de barras</small></div>';
    } else {
      const editable = puedeCambiarPrecio();
      lista.innerHTML = venta.lineas.map((l) => `
        <div class="linea" data-linea="${l.variante.id}">
          ${foto(l.variante.imagen || l.producto.imagen, l.producto.nombre)}
          <div>
            <div class="linea-nombre">${esc(l.producto.nombre)}</div>
            <div class="linea-var">${esc([l.variante.talla && 'Talla ' + l.variante.talla, l.variante.color].filter(Boolean).join(' · ') || ' ')}</div>
            <div class="linea-ctrl">
              <div class="cantidad"><button data-menos title="Una menos">−</button><input value="${l.cantidad}" data-cant inputmode="numeric"><button data-mas title="Una más">+</button></div>
              ${editable ? `<input class="linea-precio" data-precio data-pesos value="${numero(l.precio)}" title="Precio por unidad">` : `<span class="nota">${pesos(l.precio)} c/u</span>`}
              ${puedeDescontar() ? '<button class="btn-mini" data-desc title="Descuento para esta línea">% Desc.</button>' : ''}
            </div>
          </div>
          <div>
            <div class="linea-total">${pesos(l.precio * l.cantidad - l.descuento)}${l.descuento ? `<small>− ${pesos(l.descuento)}</small>` : ''}</div>
            <button class="btn-icono" data-quitar title="Quitar de la venta">🗑</button>
          </div>
        </div>`).join('');
      prepararCamposPesos(lista);
    }
    pintarPie();
  }

  function pintarPie() {
    const t = totales();
    $('#pie', cont).innerHTML = `
      <div class="suma"><span>Subtotal (${t.unidades} ${t.unidades === 1 ? 'prenda' : 'prendas'})</span><span>${pesos(t.subtotal)}</span></div>
      ${t.descLineas ? `<div class="suma verde"><span>Descuentos en productos</span><span>− ${pesos(t.descLineas)}</span></div>` : ''}
      ${puedeDescontar() ? `<div class="suma"><button class="btn-texto" data-desc-general>${t.desc ? 'Descuento general' : '+ Descuento general'}</button><span class="verde">${t.desc ? '− ' + pesos(t.desc) : ''}</span></div>` : ''}
      ${estado.config.iva_porcentaje ? `<div class="suma"><span>IVA ${numero(estado.config.iva_porcentaje)}%${estado.config.iva_incluido ? ' (incluido)' : ''}</span><span>${pesos(t.iva)}</span></div>` : ''}
      <div class="suma total"><span>TOTAL</span><span>${pesos(t.total)}</span></div>
      <button class="btn btn-primario btn-grande btn-bloque" data-cobrar ${venta.lineas.length ? '' : 'disabled'}>Cobrar (F9)</button>`;
  }

  // ---------- Eventos ----------
  const buscarDebounce = debounce(() => { filtros.texto = buscar.value.trim(); cargar(); }, 180);
  buscar.addEventListener('input', buscarDebounce);
  buscar.addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const codigo = buscar.value.trim();
    if (!codigo) return;
    // Lector de código de barras: escribe rápido y termina con Enter.
    const r = await api('productos.porCodigo', { codigo }).catch(() => null);
    if (r && r.producto) {
      const v = r.variante_id && r.producto.variantes.find((x) => x.id === r.variante_id);
      if (v) agregar(r.producto, v); else elegirVariante(r.producto);
      buscar.value = ''; filtros.texto = ''; cargar();
    } else if (productos.length === 1) {
      elegirVariante(productos[0]);
    }
  });
  $('#con-stock', cont).addEventListener('change', (e) => { filtros.conStock = e.target.checked; cargar(); });
  $('#cats', cont).addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]'); if (!b) return;
    filtros.categoria = b.dataset.cat; pintarCats(); cargar();
  });
  $('#rejilla', cont).addEventListener('click', (e) => {
    const b = e.target.closest('[data-p]'); if (!b) return;
    const p = productos.find((x) => x.id === Number(b.dataset.p));
    if (p) elegirVariante(p);
  });
  $('#vaciar', cont).addEventListener('click', () => {
    venta.lineas = []; venta.cliente = null; venta.descuento = 0; venta.nota = '';
    pintarVenta();
  });
  $('#cliente', cont).addEventListener('click', (e) => {
    if (e.target.closest('[data-quitar-cliente]')) { e.stopPropagation(); venta.cliente = null; pintarVenta(); return; }
    escogerCliente();
  });
  $('#cliente', cont).addEventListener('keydown', (e) => { if (e.key === 'Enter') escogerCliente(); });

  const lista = $('#lista', cont);
  const lineaDe = (el) => venta.lineas.find((l) => l.variante.id === Number(el.closest('[data-linea]').dataset.linea));
  lista.addEventListener('click', async (e) => {
    const fila = e.target.closest('[data-linea]'); if (!fila) return;
    const l = lineaDe(fila);
    if (e.target.closest('[data-quitar]')) { venta.lineas = venta.lineas.filter((x) => x !== l); pintarVenta(); }
    else if (e.target.closest('[data-mas]')) { if (estado.config.vender_sin_stock || l.cantidad < l.variante.stock) { l.cantidad++; pintarVenta(); } else aviso(`Solo hay ${l.variante.stock} disponibles.`, 'error'); }
    else if (e.target.closest('[data-menos]')) { if (l.cantidad > 1) { l.cantidad--; l.descuento = Math.min(l.descuento, l.precio * l.cantidad); pintarVenta(); } }
    else if (e.target.closest('[data-desc]')) {
      const base = l.precio * l.cantidad;
      const v = await pedirTexto(`Descuento para «${l.producto.nombre}» (${pesos(base)}). Escribe un valor (5000) o un porcentaje (10%).`, { titulo: 'Descuento', valor: l.descuento ? numero(l.descuento) : '', requerido: false });
      if (v != null) { l.descuento = leerDescuento(v, base); pintarVenta(); }
    } else if (e.target.closest('.foto')) verFoto(l.variante.imagen || l.producto.imagen, l.producto.nombre);
  });
  lista.addEventListener('change', (e) => {
    const fila = e.target.closest('[data-linea]'); if (!fila) return;
    const l = lineaDe(fila);
    if (e.target.matches('[data-cant]')) {
      let n = Math.max(1, parseInt(e.target.value, 10) || 1);
      if (!estado.config.vender_sin_stock && n > l.variante.stock) { n = l.variante.stock; aviso(`Solo hay ${l.variante.stock} disponibles.`, 'error'); }
      l.cantidad = n;
    }
    if (e.target.matches('[data-precio]')) l.precio = Math.max(leerPesos(e.target.value), 0);
    l.descuento = Math.min(l.descuento, l.precio * l.cantidad);
    pintarVenta();
  });
  $('#pie', cont).addEventListener('click', async (e) => {
    if (e.target.closest('[data-cobrar]')) cobrar();
    if (e.target.closest('[data-desc-general]')) {
      const { subtotal } = totales();
      const v = await pedirTexto(`Descuento sobre toda la venta (${pesos(subtotal)}). Escribe un valor (10000) o un porcentaje (15%).`, { titulo: 'Descuento general', valor: venta.descuento ? numero(venta.descuento) : '', requerido: false });
      if (v != null) { venta.descuento = leerDescuento(v, subtotal); pintarPie(); }
    }
  });

  function escogerCliente() {
    const m = modal({
      titulo: 'Cliente',
      contenido: `
        <div class="buscador"><input type="search" data-b placeholder="Buscar por nombre, documento o teléfono" autofocus></div>
        <div class="tabla-caja" style="max-height:260px;margin:10px 0 16px"><table class="tabla"><tbody data-res></tbody></table></div>
        <div class="seccion-titulo">O escríbelo solo para esta factura</div>
        <form class="form" data-nuevo>
          <div class="fila-3"><label>Nombre<input name="nombre" required></label><label>Cédula o NIT<input name="documento"></label><label>Teléfono<input name="telefono"></label></div>
          <label class="check"><input type="checkbox" name="guardar" checked> Guardarlo en la lista de clientes</label>
        </form>`,
      botones: '<button class="btn" data-cerrar>Cancelar</button><button class="btn btn-primario" data-usar>Usar estos datos</button>',
    });
    let lista = [];
    const pintar = async () => {
      lista = await api('clientes.listar', { texto: $('[data-b]', m.el).value });
      $('[data-res]', m.el).innerHTML = lista.slice(0, 50).map((c) => `<tr class="clic" data-c="${c.id}"><td><strong>${esc(c.nombre)}</strong></td><td>${esc(c.documento)}</td><td>${esc(c.telefono)}</td><td class="n tenue">${c.compras} compras</td></tr>`).join('')
        || '<tr><td class="tenue">No hay clientes con esa búsqueda.</td></tr>';
    };
    $('[data-b]', m.el).addEventListener('input', debounce(pintar, 150));
    $('[data-res]', m.el).addEventListener('click', (e) => {
      const f = e.target.closest('[data-c]'); if (!f) return;
      const c = lista.find((x) => x.id === Number(f.dataset.c));
      venta.cliente = { id: c.id, nombre: c.nombre, documento: c.documento, telefono: c.telefono };
      m.cerrar(); pintarVenta();
    });
    $('[data-usar]', m.el).addEventListener('click', () => {
      const f = $('[data-nuevo]', m.el);
      if (!f.nombre.value.trim()) { f.nombre.focus(); return aviso('Escribe el nombre del cliente.', 'error'); }
      venta.cliente = { nombre: f.nombre.value.trim(), documento: f.documento.value.trim(), telefono: f.telefono.value.trim(), guardar: f.guardar.checked };
      m.cerrar(); pintarVenta();
    });
    pintar();
  }

  function cobrar() {
    if (!venta.lineas.length) return;
    const t = totales();
    const formas = estado.config.formas_pago;
    let pagos = [{ forma: formas[0] || 'Efectivo', valor: t.total }];
    const esEf = (f) => f.toLowerCase() === 'efectivo';
    const m = modal({
      titulo: 'Cobrar',
      clase: 'modal-grande',
      contenido: `<div class="cobro">
        <div class="form">
          <div class="cobro-total"><small>TOTAL A PAGAR</small><div>${pesos(t.total)}</div></div>
          <div class="seccion-titulo">Forma de pago</div>
          <div class="formas">${formas.map((f) => `<button type="button" class="forma" data-forma="${esc(f)}">${esc(f)}</button>`).join('')}</div>
          <label>Nota para la factura (opcional)<input data-nota value="${esc(venta.nota)}" placeholder="Ej.: separado, regalo, cambio de talla…"></label>
        </div>
        <div class="form">
          <div class="seccion-titulo">Pagos</div>
          <div class="pagos-lista" data-pagos></div>
          <button type="button" class="btn-texto" data-otro style="justify-self:start">+ Pago mixto (otra forma de pago)</button>
          <div data-billetes></div>
          <div class="cambio" data-cambio></div>
        </div>
      </div>`,
      botones: '<button class="btn" data-cerrar>Volver</button><button class="btn btn-verde btn-grande" data-confirmar>✔ Confirmar venta (Enter)</button>',
    });
    const pintarPagos = () => {
      $('[data-pagos]', m.el).innerHTML = pagos.map((p, i) => `
        <div class="pago-fila" data-i="${i}">
          <select data-f>${formas.map((f) => `<option ${f === p.forma ? 'selected' : ''}>${esc(f)}</option>`).join('')}</select>
          <input data-v data-pesos value="${numero(p.valor)}">
          ${pagos.length > 1 ? '<button type="button" class="btn-icono" data-x title="Quitar">✕</button>' : '<span></span>'}
        </div>`).join('');
      prepararCamposPesos($('[data-pagos]', m.el));
      $$('[data-forma]', m.el).forEach((b) => b.classList.toggle('activo', pagos.some((p) => p.forma === b.dataset.forma)));
      const hayEf = pagos.some((p) => esEf(p.forma));
      const otros = pagos.filter((p) => !esEf(p.forma)).reduce((s, p) => s + p.valor, 0);
      const faltaEf = Math.max(t.total - otros, 0);
      const sugeridos = [...new Set([faltaEf, ...[10000, 20000, 50000, 100000].map((b) => Math.ceil(faltaEf / b) * b), 200000].filter((x) => x >= faltaEf))].sort((a, b) => a - b).slice(0, 5);
      $('[data-billetes]', m.el).innerHTML = hayEf && faltaEf > 0
        ? `<div class="seccion-titulo">El cliente paga en efectivo con…</div><div class="billetes">${sugeridos.map((s) => `<button type="button" class="chip" data-billete="${s}">${s === faltaEf ? 'Exacto' : pesos(s)}</button>`).join('')}</div>`
        : '';
      pintarCambio();
    };
    const pintarCambio = () => {
      const recibido = pagos.reduce((s, p) => s + p.valor, 0);
      const ef = pagos.filter((p) => esEf(p.forma)).reduce((s, p) => s + p.valor, 0);
      const dif = recibido - t.total;
      const c = $('[data-cambio]', m.el);
      if (dif < 0) { c.className = 'cambio falta'; c.innerHTML = `Falta<div>${pesos(-dif)}</div>`; }
      else if (dif > ef) { c.className = 'cambio falta'; c.innerHTML = 'Los pagos que no son en efectivo suman más que el total.'; }
      else { c.className = 'cambio ok'; c.innerHTML = dif ? `Cambio para el cliente<div>${pesos(dif)}</div>` : 'Pago exacto<div>✔</div>'; }
      $('[data-confirmar]', m.el).disabled = dif < 0 || dif > ef;
    };
    m.el.addEventListener('click', (e) => {
      const f = e.target.closest('[data-forma]');
      if (f) {
        // Con un solo pago, tocar una forma lo cambia; si ya hay varios, se agrega.
        if (pagos.length === 1) pagos[0].forma = f.dataset.forma;
        else if (!pagos.some((p) => p.forma === f.dataset.forma)) {
          const resto = Math.max(t.total - pagos.reduce((s, p) => s + p.valor, 0), 0);
          pagos.push({ forma: f.dataset.forma, valor: resto });
        }
        pintarPagos();
      }
      if (e.target.closest('[data-otro]')) {
        const resto = Math.max(t.total - pagos.reduce((s, p) => s + p.valor, 0), 0);
        const usada = new Set(pagos.map((p) => p.forma));
        pagos.push({ forma: formas.find((x) => !usada.has(x)) || formas[0], valor: resto });
        pintarPagos();
      }
      const x = e.target.closest('[data-x]');
      if (x) { pagos.splice(Number(x.closest('[data-i]').dataset.i), 1); pintarPagos(); }
      const b = e.target.closest('[data-billete]');
      if (b) {
        const ef = pagos.find((p) => esEf(p.forma));
        ef.valor = Number(b.dataset.billete);
        pintarPagos();
      }
    });
    m.el.addEventListener('input', (e) => {
      const fila = e.target.closest('[data-i]'); if (!fila) return;
      const p = pagos[Number(fila.dataset.i)];
      if (e.target.matches('[data-v]')) { p.valor = leerPesos(e.target.value); pintarCambio(); }
    });
    m.el.addEventListener('change', (e) => {
      const fila = e.target.closest('[data-i]');
      if (fila && e.target.matches('[data-f]')) { pagos[Number(fila.dataset.i)].forma = e.target.value; pintarPagos(); }
    });
    m.el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.target.matches('textarea, button')) { e.preventDefault(); $('[data-confirmar]', m.el).click(); }
    });
    let enviando = false;
    $('[data-confirmar]', m.el).addEventListener('click', async () => {
      if (enviando || $('[data-confirmar]', m.el).disabled) return;
      enviando = true;
      venta.nota = $('[data-nota]', m.el).value;
      const datos = {
        items: venta.lineas.map((l) => ({ variante_id: l.variante.id, cantidad: l.cantidad, precio: l.precio, descuento: l.descuento })),
        descuento: venta.descuento,
        pagos,
        nota: venta.nota,
        cliente_id: venta.cliente && venta.cliente.id,
        cliente: venta.cliente && !venta.cliente.id ? venta.cliente : null,
      };
      try {
        const hecha = await api('ventas.crear', datos, { silencioso: true });
        m.cerrar();
        venta.lineas = []; venta.cliente = null; venta.descuento = 0; venta.nota = '';
        pintarVenta();
        cargar();
        aviso(`Venta ${hecha.numero_texto} registrada.`);
        abrirFactura(hecha, { recienHecha: true });
      } catch (err) {
        if (err.codigo === 'CAJA_CERRADA') {
          if (await pedirApertura()) { enviando = false; $('[data-confirmar]', m.el).click(); return; }
        } else aviso(err.message, 'error', 6000);
      }
      enviando = false;
    });
    pintarPagos();
    setTimeout(() => { const i = $('[data-v]', m.el); if (i) { i.focus(); i.select(); } }, 30);
  }

  const teclas = (e) => {
    if (e.key === 'F9' && !$('.modal-fondo')) { e.preventDefault(); cobrar(); }
    if (e.key === '/' && !$('.modal-fondo') && document.activeElement.tagName !== 'INPUT') { e.preventDefault(); buscar.focus(); }
  };
  document.addEventListener('keydown', teclas);

  pintarCats();
  pintarVenta();
  await cargar();
  buscar.focus();
  return () => document.removeEventListener('keydown', teclas);
}
