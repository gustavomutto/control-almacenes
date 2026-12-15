/* Punto de venta: búsqueda de productos, líneas, pagos, totales y vista previa. */
(function () {
  const $ = (s) => document.querySelector(s);
  const nf = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
  const nfCant = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 });
  const pesos = (v) => '$ ' + nf.format(Math.round(Number(v) || 0));
  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const A = window.APP;
  let items = [];
  let pagos = [{ metodo: A.metodos[0] || 'Efectivo', valor: null }];
  let enviando = false;
  // Cliente registrado escogido (con su crédito) y si queda material por entregar.
  let clienteSel = null;
  let pendienteModo = false;
  const conEntregas = Boolean(document.querySelector('#fPendiente'));
  const CREDITO = 'Crédito';
  const esCredito = (m) => /cr[eé]dito/i.test(String(m || ''));
  const conInventario = (i) => {
    if (!i.producto_id) return false;
    const p = A.productos.find((x) => x.id === i.producto_id);
    return Boolean(p && p.stock);
  };
  const metodosVenta = () =>
    clienteSel && clienteSel.credito === 'autorizado' ? A.metodos.concat([CREDITO]) : A.metodos.slice();
  const pendienteDe = (i) =>
    pendienteModo && conInventario(i) ? Math.max(0, i.cantidad - Math.min(Math.max(Number(i.lleva) || 0, 0), i.cantidad)) : 0;
  // Si esta venta sale de una cotización: { id, numero, fecha, ... }. Viaja con la venta
  // aunque se deje en espera, para que la factura quede enlazada a su cotización.
  let origen = null;

  // Ventas en espera (se conecta más abajo; así `pintar()` ya puede llamarlo sin romperse).
  let espera = { autoguardar() {}, alCobrar() {} };
  const IVA_DEFECTO = document.querySelector('#fIva').checked;

  // ---------- Totales ----------
  function totales() {
    const subtotal = items.reduce((a, i) => a + i.cantidad * i.precio, 0);
    const desc = Math.min(Math.max(Number($('#fDescuento').value) || 0, 0), subtotal);
    const base = subtotal - desc;
    const iva = $('#fIva').checked ? Math.round(base * 0.19) : 0;
    return { subtotal, descuento: desc, iva, total: base + iva };
  }

  // ---------- Búsqueda ----------
  const buscar = $('#buscar');
  const sugerencias = $('#sugerencias');
  let marcada = -1;

  function candidatos(texto) {
    const t = texto.trim().toLowerCase();
    if (!t) return [];
    // Primero el código exacto (lector o escrito), luego códigos que empiezan así, luego el nombre.
    const exacto = A.productos.filter((p) => p.codigo && p.codigo.toLowerCase() === t);
    const porCodigo = A.productos.filter((p) => p.codigo && p.codigo.toLowerCase() !== t && p.codigo.toLowerCase().startsWith(t));
    const porNombre = A.productos.filter((p) => p.nombre.toLowerCase().includes(t) && !exacto.includes(p) && !porCodigo.includes(p));
    return exacto.concat(porCodigo, porNombre).slice(0, 8);
  }

  function pintarSugerencias() {
    const { termino } = partirCantidad(buscar.value);
    const lista = candidatos(termino);
    if (lista.length === 0) {
      sugerencias.hidden = true;
      sugerencias.innerHTML = '';
      marcada = -1;
      return;
    }
    sugerencias.innerHTML = lista
      .map(
        (p, idx) =>
          `<li data-id="${p.id}" class="${idx === marcada ? 'marcada' : ''}">
             <span>${p.codigo ? '<small class="cat-codigo">' + esc(p.codigo) + '</small> ' : ''}${esc(p.nombre)}</span>
             <span class="sug-precio">${pesos(p.precio)}${p.stock ? ' · ' + nfCant.format(p.existencias) + ' ' + esc(p.unidad) : ''}</span>
           </li>`
      )
      .join('');
    sugerencias.hidden = false;
  }

  // "3*lamina" => cantidad 3, término "lamina"
  function partirCantidad(texto) {
    const m = String(texto).match(/^\s*(\d+(?:[.,]\d+)?)\s*\*\s*(.*)$/);
    if (m) return { cantidad: Number(m[1].replace(',', '.')), termino: m[2] };
    return { cantidad: 1, termino: texto };
  }

  function agregarProducto(producto, cantidad) {
    // Las unidades con defecto van en su propia línea: no se juntan con las normales.
    // Los productos que se venden por color se juntan solo con la línea que todavía no tiene
    // color: así 6 PLATA y 4 MARMOL quedan en dos líneas.
    const existente = items.find(
      (i) => i.producto_id === producto.id && !i.defecto && (!producto.usaColor || !i.color)
    );
    if (existente) existente.cantidad += cantidad;
    else
      items.push({
        producto_id: producto.id,
        descripcion: producto.nombre,
        cantidad,
        precio: producto.precio,
        unidad: producto.unidad,
        existencias: producto.existencias,
        stock: producto.stock,
        color: producto.usaColor ? '' : undefined,
      });
    buscar.value = '';
    sugerencias.hidden = true;
    marcada = -1;
    pintar();
  }

  // Puerta de entrada para los botones de facturación rápida (public/js/rapidos.js).
  // Devuelve el producto agregado, o null si ese producto ya no está en el catálogo.
  window.POS = {
    agregar(productoId, cantidad) {
      const p = A.productos.find((x) => x.id === Number(productoId));
      if (!p) return null;
      const c = Number(cantidad);
      agregarProducto(p, Number.isFinite(c) && c >= 0 ? c : 1);
      return p;
    },
    // Lleva el cursor a la primera línea que está en 0, para escribir la cantidad.
    enfocarCero() {
      const idx = items.findIndex((i) => !(Number(i.cantidad) > 0));
      if (idx < 0) return false;
      const campo = document.querySelector('#itemsFactura input[data-campo="cantidad"][data-idx="' + idx + '"]');
      if (campo) { campo.focus(); campo.select(); }
      return true;
    },
    enfocarBuscador() {
      buscar.focus();
    },
  };

  buscar.addEventListener('input', () => {
    marcada = -1;
    pintarSugerencias();
  });

  buscar.addEventListener('keydown', (e) => {
    const lista = candidatos(partirCantidad(buscar.value).termino);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      marcada = Math.min(marcada + 1, lista.length - 1);
      pintarSugerencias();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      marcada = Math.max(marcada - 1, 0);
      pintarSugerencias();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const { cantidad } = partirCantidad(buscar.value);
      const elegido = lista[marcada >= 0 ? marcada : 0];
      if (elegido) agregarProducto(elegido, cantidad);
    } else if (e.key === 'Escape') {
      sugerencias.hidden = true;
    }
  });

  sugerencias.addEventListener('click', (e) => {
    const li = e.target.closest('li');
    if (!li) return;
    const p = A.productos.find((x) => x.id === Number(li.dataset.id));
    if (p) agregarProducto(p, partirCantidad(buscar.value).cantidad);
  });

  // ---------- Tabla de líneas ----------
  function pintarItems() {
    const cuerpo = $('#itemsFactura');
    $('#vacioFactura').hidden = items.length > 0;
    cuerpo.innerHTML = items
      .map((i, idx) => {
        const falta = i.stock && i.cantidad > i.existencias;
        return `<tr${falta ? ' class="sin-stock"' : ''}>
          <td>${esc(i.descripcion)}${i.detalle ? ` <small>${esc(i.detalle)}</small>` : ''}${falta ? ` <small>(solo hay ${nfCant.format(i.existencias)})</small>` : ''}
            ${selectorColor(i, idx)}
            ${
              i.defecto
                ? `<button type="button" class="defecto-marca" data-defecto="${idx}" title="Quitar la marca de defecto">Con defecto: ${esc(i.defecto)} ×</button>`
                : i.producto_id
                ? `<button type="button" class="defecto-btn" data-defecto="${idx}" title="Vender esta unidad con defecto, a menor precio">defecto</button>`
                : ''
            }</td>
          <td class="n"><input class="in n" type="number" min="0" step="0.01" value="${i.cantidad}" data-idx="${idx}" data-campo="cantidad"></td>
          <td class="n"><input class="in n" type="number" min="0" step="1" value="${i.precio}" data-idx="${idx}" data-campo="precio"></td>
          <td class="n">${pesos(i.cantidad * i.precio)}</td>
          ${
            pendienteModo
              ? conInventario(i)
                ? `<td class="n col-lleva"><input class="in n" type="number" min="0" step="0.01" value="${Number(i.lleva) || 0}" data-idx="${idx}" data-campo="lleva" title="Cuánto se lleva hoy; el resto queda por entregar"></td>`
                : '<td class="n col-lleva ayuda">—</td>'
              : ''
          }
          <td class="n"><button class="quitar" type="button" data-quitar="${idx}" title="Quitar">×</button></td>
        </tr>`;
      })
      .join('');
    const cab = document.querySelector('.col-lleva-cab');
    if (cab) cab.hidden = !pendienteModo;
    pintarPendiente();
  }

  // ---------- Color (láminas, WPC, UV…) ----------
  const productoDe = (i) => (i.producto_id ? A.productos.find((x) => x.id === i.producto_id) : null);
  const usaColor = (i) => {
    const p = productoDe(i);
    return Boolean(p && p.usaColor);
  };
  function selectorColor(i, idx) {
    const p = productoDe(i);
    if (!p || !p.usaColor || A.tipo !== 'factura') return '';
    const lista = (p.colores || []).slice();
    if (i.color && !lista.includes(i.color)) lista.unshift(i.color);
    return `<select class="sel-color${i.color ? '' : ' sin-color'}" data-color="${idx}" title="Color que se entrega">
        <option value="">— Escoge el color —</option>
        ${lista.map((c) => `<option ${c === i.color ? 'selected' : ''}>${esc(c)}</option>`).join('')}
        <option value="__nuevo">+ Agregar color…</option>
      </select>`;
  }
  document.addEventListener('change', async (e) => {
    const sel = e.target.closest && e.target.closest('select[data-color]');
    if (!sel) return;
    const it = items[Number(sel.dataset.color)];
    if (!it) return;
    if (sel.value !== '__nuevo') {
      it.color = sel.value;
      pintar();
      return;
    }
    const nombre = (prompt('Color nuevo para ' + it.descripcion + ' (queda en la lista de este almacén):') || '').trim();
    if (!nombre) return pintar();
    try {
      const r = await fetch('/almacen/colores/' + it.producto_id, {
        method: 'POST',
        headers: { 'X-Requested-With': 'fetch', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ color: nombre }),
      });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'No se pudo guardar el color.');
      const p = productoDe(it);
      if (p) p.colores = j.colores;
      it.color = j.color;
    } catch (err) {
      alert(err.message);
    }
    pintar();
  });

  // Resumen de lo que queda por entregar, debajo de la tabla.
  function pintarPendiente() {
    const ayuda = document.querySelector('#pendienteAyuda');
    if (!ayuda) return;
    if (!pendienteModo) {
      ayuda.textContent = '';
      return;
    }
    const quedan = items.filter((i) => pendienteDe(i) > 0);
    ayuda.textContent = quedan.length
      ? 'Queda por entregar: ' + quedan.map((i) => nfCant.format(pendienteDe(i)) + ' ' + i.descripcion).join(', ') + '.'
      : 'Escribe en «Se lleva hoy» lo que el cliente se lleva ahora; el resto queda por entregar.';
  }

  document.addEventListener('input', (e) => {
    const campo = e.target.dataset && e.target.dataset.campo;
    if (!campo || e.target.dataset.idx === undefined) return;
    const idx = Number(e.target.dataset.idx);
    if (!items[idx]) return;
    items[idx][campo] = Number(e.target.value) || 0;
    // Actualizamos solo la celda del total de esa fila, para no perder el cursor
    // que el usuario está usando en el campo.
    const fila = e.target.closest('tr');
    if (fila) {
      const celdaTotal = fila.children[3];
      if (celdaTotal) celdaTotal.textContent = pesos(items[idx].cantidad * items[idx].precio);
    }
    if (campo === 'lleva') pintarPendiente();
    pintarTotales();
    pintarPreview();
  });

  // Vender una unidad con defecto: se marca la línea con el motivo y se le pone el precio
  // rebajado. Sigue siendo el mismo producto: descuenta su inventario y lleva su costo real,
  // así que no hace falta crear un producto aparte.
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-defecto]');
    if (!b) return;
    const idx = Number(b.dataset.defecto);
    const it = items[idx];
    if (!it) return;

    if (it.defecto) {
      if (!confirm('¿Quitarle la marca de defecto a ' + it.descripcion + '?')) return;
      it.defecto = null;
      // Si quedaron dos líneas normales del mismo producto, se vuelven a juntar.
      const gemela = items.find((x, k) => k !== idx && x.producto_id === it.producto_id && !x.defecto);
      if (gemela) {
        gemela.cantidad += it.cantidad;
        items.splice(idx, 1);
      }
      pintar();
      return;
    }

    const motivo = prompt(
      '¿Qué defecto tiene ' + it.descripcion + '?\n(por ejemplo: rayada, golpeada, sin empaque)\n\n' +
        'Sale en la factura y la administración lo ve en sus reportes.'
    );
    if (motivo === null) return;
    const texto = motivo.trim() || 'sin especificar';

    // Si la línea tiene varias unidades, solo una lleva el defecto, salvo que digan otra cosa.
    let cuantas = 1;
    if (it.cantidad > 1) {
      const r = prompt('¿Cuántas de las ' + nfCant.format(it.cantidad) + ' unidades tienen el defecto?', '1');
      if (r === null) return;
      cuantas = Math.min(Math.max(Number(String(r).replace(',', '.')) || 1, 0.01), it.cantidad);
    }
    let linea = it;
    if (cuantas < it.cantidad) {
      it.cantidad -= cuantas;
      linea = { ...it, cantidad: cuantas };
      items.splice(idx + 1, 0, linea);
    }
    linea.defecto = texto.slice(0, 80);
    pintar();

    // Directo al precio, que es lo que hay que cambiar ahora.
    const fila = items.indexOf(linea);
    const campo = document.querySelector('#itemsFactura input[data-campo="precio"][data-idx="' + fila + '"]');
    if (campo) {
      campo.focus();
      campo.select();
    }
  });

  document.addEventListener('click', (e) => {
    const q = e.target.dataset && e.target.dataset.quitar;
    if (q === undefined) return;
    items.splice(Number(q), 1);
    pintar();
  });

  // ---------- Pagos ----------
  function pintarPagos() {
    const t = totales().total;
    $('#listaPagos').innerHTML = pagos
      .map(
        (p, idx) => `<div class="pago">
        <select data-pago="${idx}" data-campo="metodo">
          ${metodosVenta().map((m) => `<option ${m === p.metodo ? 'selected' : ''}>${esc(m)}</option>`).join('')}
        </select>
        <input class="in n" type="number" min="0" step="1" data-pago="${idx}" data-campo="valor"
               placeholder="${idx === 0 ? nf.format(Math.round(t)) : '0'}" value="${p.valor === null ? '' : p.valor}">
        ${pagos.length > 1 ? `<button class="quitar" type="button" data-quitar-pago="${idx}">×</button>` : '<span></span>'}
      </div>`
      )
      .join('');

    estadoPagos();
  }

  // Solo el texto de «Falta / Cambio / Pago exacto». Va aparte de pintarPagos porque
  // redibujar la lista mientras alguien escribe le quita el cursor de la casilla:
  // por eso el pago mixto obligaba a digitar de a un número.
  function estadoPagos() {
    const t = totales().total;
    const pagado = pagos.reduce((a, p) => a + (p.valor === null ? (pagos.length === 1 ? t : 0) : p.valor), 0);
    const estado = $('#pagosEstado');
    const dif = Math.round(pagado - t);
    if (items.length === 0) {
      estado.textContent = '';
      estado.dataset.t = '';
    } else if (dif < 0) {
      estado.textContent = 'Falta ' + pesos(-dif);
      estado.dataset.t = 'falta';
    } else if (dif > 0) {
      estado.textContent = 'Cambio ' + pesos(dif);
      estado.dataset.t = 'cambio';
    } else {
      estado.textContent = 'Pago exacto';
      estado.dataset.t = 'ok';
    }
  }

  document.addEventListener('input', (e) => {
    const idx = e.target.dataset && e.target.dataset.pago;
    if (idx === undefined) return;
    const campo = e.target.dataset.campo;
    pagos[Number(idx)][campo] = campo === 'valor' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value;
    // Al escribir un valor NO se redibuja la lista: si no, el cursor se pierde a cada tecla.
    if (campo === 'valor') estadoPagos();
    else pintarPagos();
    pintarPreview();
  });

  document.addEventListener('change', (e) => {
    const idx = e.target.dataset && e.target.dataset.pago;
    if (idx === undefined || e.target.dataset.campo !== 'metodo') return;
    pagos[Number(idx)].metodo = e.target.value;
    pintarPreview();
  });

  document.addEventListener('click', (e) => {
    const q = e.target.dataset && e.target.dataset.quitarPago;
    if (q === undefined) return;
    pagos.splice(Number(q), 1);
    pintarPagos();
    pintarPreview();
  });

  $('#btnAgregarPago').addEventListener('click', () => {
    pagos.push({ metodo: A.metodos[1] || A.metodos[0] || 'Efectivo', valor: null });
    pintarPagos();
  });

  // ---------- Vista previa del ticket ----------
  // La hoja carta se encoge lo justo para llenar el ancho de su columna (216 mm = 816 px).
  function ajustarEscala() {
    const el = $('#previewFactura');
    if (!el || !el.classList.contains('papel-carta')) return;
    const ancho = el.classList.contains('ampliada') ? Math.min(816, window.innerWidth * 0.96) : el.clientWidth;
    if (ancho > 0) el.style.setProperty('--esc', Math.min(1.15, ancho / 816).toFixed(3));
  }
  (function () {
    const el = $('#previewFactura');
    if (!el || !el.classList.contains('papel-carta')) return;
    if (window.ResizeObserver) new ResizeObserver(ajustarEscala).observe(el.parentElement);
    window.addEventListener('resize', ajustarEscala);
    el.title = 'Clic para verla en grande';
    el.addEventListener('click', () => { el.classList.toggle('ampliada'); ajustarEscala(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && el.classList.contains('ampliada')) { el.classList.remove('ampliada'); ajustarEscala(); } });
    ajustarEscala();
  })();

  function pintarPreview() {
    const t = totales();
    const a = A.almacen;
    const ahora = new Date();
    const hora = ahora.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
    const fecha = ahora.toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' });
    const pagado = pagos.reduce((a2, p) => a2 + (p.valor === null ? (pagos.length === 1 ? t.total : 0) : p.valor), 0);
    const cambio = Math.max(0, Math.round(pagado - t.total));

    const filas =
      items
        .map(
          (i) => `<tr><td>${esc(i.descripcion)}${i.detalle ? ` <small>${esc(i.detalle)}</small>` : ''}${i.color ? ` <small>Color: ${esc(i.color)}</small>` : ''}${i.defecto ? ` <small>Con defecto: ${esc(i.defecto)}</small>` : ''}</td><td class="c">${nfCant.format(i.cantidad)}</td>
        <td class="r">${pesos(i.precio)}</td><td class="r">${pesos(i.cantidad * i.precio)}</td></tr>`
        )
        .join('') || '<tr><td colspan="4">&nbsp;</td></tr>';

    let bloquePagos = '';
    if (items.length) {
      if (pagos.length === 1 && !cambio) {
        bloquePagos = `<span>Método de pago</span><span>${esc(pagos[0].metodo)}</span>`;
      } else {
        bloquePagos =
          '<span class="tk-sep"></span><span>Método de pago</span><span></span>' +
          pagos
            .map(
              (p) =>
                `<span>${esc(p.metodo)}</span><span>${pesos(p.valor === null && pagos.length === 1 ? t.total : p.valor || 0)}</span>`
            )
            .join('') +
          (cambio ? `<span>Cambio</span><span>${pesos(cambio)}</span>` : '');
      }
    }

    // En hoja carta / media carta la vista previa es la factura, no la tirilla.
    if (a.papel === 'carta' || a.papel === 'media') {
      $('#previewFactura').innerHTML = previewCarta(t, a, hora, fecha, cambio);
      return;
    }

    $('#previewFactura').innerHTML = `<div class="tk">
      <div class="c">${esc(a.encabezado || a.nombre)}</div>
      <div class="c">${esc(a.direccion)}</div>
      <div class="c tk-tipo">${A.tipo === 'factura' ? 'FACTURA DE VENTA' : 'COTIZACIÓN'}</div>
      <div class="c">NIT: ${esc(a.nit)}</div>
      <div class="c">Tel: ${esc(a.telefono)}</div>
      <div class="tk-f3"><span>Fecha/Hora:</span><span class="c">${hora}</span><span class="r">${fecha}</span></div>
      <div class="tk-f3"><span>${A.tipo === 'factura' ? 'Factura Nº:' : 'Cotización Nº:'}</span><span class="c">${A.numero}</span><span></span></div>
      <div class="tk-cli"><span>CLIENTE</span><span class="r">${esc($('#fCliente').value || 'Consumidor final')}</span></div>
      <table><thead><tr><th class="l">Producto</th><th>cant</th><th>precio</th><th class="r">Total</th></tr></thead>
        <tbody>${filas}</tbody></table>
      <div class="tk-tot">
        <span>Subtotal</span><span>${pesos(t.subtotal)}</span>
        <span>IVA (19%)</span><span>${t.iva ? pesos(t.iva) : '—'}</span>
        <span>Descuento</span><span>${t.descuento ? pesos(t.descuento) : '—'}</span>
        <span class="tk-grande">Total a Pagar</span><span class="tk-grande">${pesos(t.total)}</span>
        ${bloquePagos}
      </div>
      <div class="c tk-pie">¡Gracias por su compra!</div>
      <div class="c">Le atendió: ${esc(A.vendedor)}</div>
      ${a.nota ? `<div class="c tk-nota">${esc(a.nota)}</div>` : ''}
    </div>`;
  }

  // Entre más productos, más apretada la letra: así la factura nunca se sale de la media hoja.
  function densidad(n) {
    if (n <= 6) return '';
    if (n <= 9) return 'd2';
    if (n <= 13) return 'd3';
    if (n <= 18) return 'd4';
    return 'd5';
  }

  // Vista previa de la factura en media carta (la misma que sale impresa).
  function previewCarta(t, a, hora, fecha, cambio) {
    const esFactura = A.tipo === 'factura';
    const conValor = pagos.map((p) => ({
      metodo: p.metodo,
      valor: p.valor === null ? (pagos.length === 1 ? t.total : 0) : p.valor,
    }));
    const pagados = conValor.filter((p) => Number(p.valor) > 0);
    const forma = pagados.length === 0 ? 'Sin registrar' : pagados.length === 1 ? pagados[0].metodo : 'Mixto';

    const filas =
      items
        .map(
          (i) => `<tr><td>${esc(i.descripcion)}${i.detalle ? ` <small>${esc(i.detalle)}</small>` : ''}${i.color ? ` <small>Color: ${esc(i.color)}</small>` : ''}${i.defecto ? ` <small>Con defecto: ${esc(i.defecto)}</small>` : ''}</td><td>${nfCant.format(i.cantidad)}</td>
            <td>${pesos(i.precio)}</td><td>${pesos(i.cantidad * i.precio)}</td></tr>`
        )
        .join('') || '<tr><td colspan="4">&nbsp;</td></tr>';

    const detallePago =
      pagados.length > 1 || cambio
        ? `<div class="fx-detalle">
             ${pagados.map((p) => `<span>${esc(p.metodo)}</span><span>${pesos(p.valor)}</span>`).join('')}
             ${cambio ? `<span>Cambio</span><span>${pesos(cambio)}</span>` : ''}
           </div>`
        : '';

    return `<div class="fx ${densidad(items.length)}">
      <div class="fx-cab">
        <div class="fx-negocio">
          <strong>${esc(a.encabezado || a.nombre)}</strong>
          ${a.direccion ? `<div>${esc(a.direccion)}</div>` : ''}
          <div>${a.telefono ? 'Tel: ' + esc(a.telefono) : ''}${a.telefono && a.nit ? ' · ' : ''}${a.nit ? 'NIT: ' + esc(a.nit) : ''}</div>
        </div>
        <div class="fx-doc">
          <div class="fx-tipo">${esFactura ? 'Factura de venta' : 'Cotización'}</div>
          <div class="fx-num">N° ${A.editando ? A.editando.numero : A.numero}</div>
          <div>${fecha}</div>
          <div>${hora}</div>
        </div>
      </div>
      <div class="fx-cliente">
        <div><span>Cliente:</span><b>${esc($('#fCliente').value || 'Consumidor final')}</b></div>
        <div><span>Atendió:</span><b>${esc(A.vendedor)}</b></div>
      </div>
      <table>
        <thead><tr><th>Producto</th><th style="width:12%">Cantidad</th><th style="width:18%">V. unitario</th><th style="width:18%">V. total</th></tr></thead>
        <tbody>${filas}</tbody>
      </table>
      <div class="fx-resumen">
        <div class="fx-pago">
          <div class="fx-rotulo">${esFactura ? 'Forma de pago' : 'Validez'}</div>
          <b>${esFactura ? esc(forma) : '15 días'}</b>
          ${esFactura ? detallePago : ''}
        </div>
        <div class="fx-totales">
          <span>Subtotal</span><span>${pesos(t.subtotal)}</span>
          ${t.descuento ? `<span>Descuento</span><span>- ${pesos(t.descuento)}</span>` : ''}
          ${t.iva ? `<span>IVA 19%</span><span>${pesos(t.iva)}</span>` : ''}
          <i></i><span class="fx-total">${esFactura ? 'Total a pagar' : 'Total cotizado'}</span>
          <span class="fx-total">${pesos(t.total)}</span>
        </div>
      </div>
      ${a.nota ? `<div class="fx-nota">${esc(a.nota)}</div>` : ''}
      <div class="fx-cierre">
        <div class="fx-firma">${esFactura ? 'Firma y sello' : 'Elaborado por'}</div>
        <p class="fx-mensaje">${
          esFactura
            ? '¡Gracias por su compra!<br>Conserve esta factura como comprobante para cualquier cambio o garantía.'
            : 'Cotización válida por 15 días.<br>Los precios pueden variar según la disponibilidad del material.'
        }</p>
      </div>
    </div>`;
  }

  function pintarTotales() {
    $('#fTotal').textContent = pesos(totales().total);
    pintarPagos();
  }

  // Franja que recuerda de qué cotización sale la venta, con lo que hay que saber.
  function pintarOrigen() {
    const caja = $('#origenCotizacion');
    if (!caja) return;
    if (!origen) {
      caja.hidden = true;
      caja.innerHTML = '';
      return;
    }
    const partes = [
      `Facturando la <b>cotización N° ${esc(origen.numero)}</b>${origen.fecha ? ' del ' + esc(origen.fecha) : ''}.
       Se respetan los precios cotizados; puedes cambiar cantidades o precios antes de cobrar.`,
    ];
    if (origen.facturas && origen.facturas.length) {
      partes.push(
        `<span class="origen-alerta">Ojo: esta cotización ya se facturó en la N° ${origen.facturas
          .map((f) => esc(f.numero))
          .join(', ')}. Cóbrala solo si es otra venta.</span>`
      );
    }
    if (origen.cambiosPrecio && origen.cambiosPrecio.length) {
      partes.push(
        'Cambiaron de precio desde que se cotizó: ' +
          origen.cambiosPrecio
            .map((c) => `${esc(c.descripcion)} (cotizado ${pesos(c.cotizado)}, hoy ${pesos(c.actual)})`)
            .join('; ') +
          '.'
      );
    }
    if (origen.fueraDeCatalogo && origen.fueraDeCatalogo.length) {
      partes.push('Ya no están en el catálogo: ' + origen.fueraDeCatalogo.map(esc).join(', ') + '.');
    }
    caja.innerHTML =
      partes.map((t) => `<p>${t}</p>`).join('') +
      '<button type="button" class="btn linea mini" id="soltarCotizacion">Soltar la cotización</button>';
    caja.hidden = false;
  }

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#soltarCotizacion')) return;
    if (!confirm('¿Cobrar esto como una venta normal, sin enlazarla a la cotización?')) return;
    origen = null;
    pintar();
  });

  function pintar() {
    pintarOrigen();
    pintarItems();
    pintarTotales();
    pintarPreview();
    espera.autoguardar();
  }

  // ---------- Lo que se guarda y se retoma ----------
  function estadoActual() {
    const t = totales();
    return {
      lineas: items.length,
      total: t.total,
      nombre: $('#fCliente').value.trim(),
      datos: {
        items,
        pagos,
        cliente: $('#fCliente').value,
        descuento: $('#fDescuento').value,
        iva: $('#fIva').checked,
        origen,
        clienteSel,
        pendiente: pendienteModo,
      },
    };
  }

  function cargarEstado(d) {
    if (!d) return;
    items = Array.isArray(d.items) ? d.items : [];
    pagos = Array.isArray(d.pagos) && d.pagos.length ? d.pagos : [{ metodo: A.metodos[0] || 'Efectivo', valor: null }];
    $('#fCliente').value = d.cliente || '';
    $('#fDescuento').value = d.descuento || '';
    $('#fIva').checked = Boolean(d.iva);
    origen = d.origen || null;
    clienteSel = d.clienteSel || null;
    ponerPendiente(Boolean(d.pendiente));
    pintarCliente();
    pintarPagos();
    pintar();
  }

  function limpiarVenta() {
    origen = null;
    items = [];
    pagos = [{ metodo: A.metodos[0] || 'Efectivo', valor: null }];
    $('#fCliente').value = '';
    $('#fDescuento').value = '';
    $('#fIva').checked = IVA_DEFECTO;
    clienteSel = null;
    ponerPendiente(false);
    pintarCliente();
    pintarPagos();
    pintar();
  }

  // ---------- Material por entregar ----------
  function ponerPendiente(v) {
    pendienteModo = conEntregas && Boolean(v);
    const caja = document.querySelector('#fPendiente');
    if (caja) caja.checked = pendienteModo;
  }
  if (conEntregas) {
    $('#fPendiente').addEventListener('change', (e) => {
      pendienteModo = e.target.checked;
      // Al marcarlo, por defecto todo queda por entregar (se lleva hoy = 0).
      if (pendienteModo) items.forEach((i) => (i.lleva = Number(i.lleva) || 0));
      pintar();
    });
  }

  // ---------- Cliente registrado (y su crédito) ----------
  const campoCliente = $('#fCliente');
  const sugClientes = document.querySelector('#clientesSug');
  const fichaCliente = document.querySelector('#clienteFicha');
  let buscandoCliente = null;
  let ultimosClientes = [];

  function pintarCliente() {
    if (!fichaCliente) return;
    if (!clienteSel) {
      fichaCliente.hidden = true;
      fichaCliente.innerHTML = '';
      return;
    }
    const c = clienteSel;
    const credito =
      c.credito === 'autorizado'
        ? `<b class="ok">Crédito autorizado</b> · disponible ${pesos(c.disponible)}${c.saldo > 0 ? ' · debe ' + pesos(c.saldo) : ''}`
        : `${esc(c.estado)}${c.saldo > 0 ? ' · debe ' + pesos(c.saldo) : ''}`;
    fichaCliente.innerHTML =
      `<span>${c.documento ? 'Doc. ' + esc(c.documento) + ' · ' : ''}${credito}</span>` +
      `<button type="button" class="quitar" id="quitarCliente" title="Quitar el cliente">×</button>`;
    fichaCliente.hidden = false;
  }

  function escogerCliente(c) {
    clienteSel = c;
    campoCliente.value = c.nombre;
    if (sugClientes) sugClientes.hidden = true;
    // Si ya no hay crédito, ningún pago puede quedar «a crédito».
    if (!(c.credito === 'autorizado')) pagos.forEach((p) => esCredito(p.metodo) && (p.metodo = A.metodos[0] || 'Efectivo'));
    pintarCliente();
    pintarPagos();
    pintarPreview();
    espera.autoguardar();
  }

  function soltarCliente() {
    clienteSel = null;
    pagos.forEach((p) => esCredito(p.metodo) && (p.metodo = A.metodos[0] || 'Efectivo'));
    pintarCliente();
    pintarPagos();
  }

  function pintarSugClientes(lista, texto) {
    if (!sugClientes) return;
    ultimosClientes = lista;
    const filas = lista.map(
      (c, k) => `<li data-cliente="${k}"><span>${esc(c.nombre)}${c.documento ? ' <small>· ' + esc(c.documento) + '</small>' : ''}</span>
        <span class="sug-precio">${c.credito === 'autorizado' ? 'crédito: ' + pesos(c.disponible) : esc(c.estado)}</span></li>`
    );
    if (A.tipo === 'factura' && texto.length >= 3) {
      filas.push(`<li data-nuevo-cliente="1"><span>+ Registrar cliente «${esc(texto)}»</span><span class="sug-precio">con cédula o NIT</span></li>`);
    }
    sugClientes.innerHTML = filas.join('');
    sugClientes.hidden = filas.length === 0;
  }

  if (sugClientes) {
    campoCliente.addEventListener('input', () => {
      const texto = campoCliente.value.trim();
      if (clienteSel && texto !== clienteSel.nombre) soltarCliente();
      clearTimeout(buscandoCliente);
      if (texto.length < 2) {
        sugClientes.hidden = true;
        return;
      }
      buscandoCliente = setTimeout(async () => {
        try {
          const r = await fetch('/almacen/clientes/buscar?q=' + encodeURIComponent(texto));
          const lista = await r.json();
          if (campoCliente.value.trim() === texto) pintarSugClientes(lista, texto);
        } catch (err) {}
      }, 220);
    });
    campoCliente.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') sugClientes.hidden = true;
      if (e.key === 'Enter' && !sugClientes.hidden && ultimosClientes.length) {
        e.preventDefault();
        escogerCliente(ultimosClientes[0]);
      }
    });
    campoCliente.addEventListener('blur', () => setTimeout(() => (sugClientes.hidden = true), 200));
    sugClientes.addEventListener('mousedown', (e) => e.preventDefault());
    sugClientes.addEventListener('click', (e) => {
      const li = e.target.closest('li');
      if (!li) return;
      if (li.dataset.nuevoCliente) return abrirNuevoCliente(campoCliente.value.trim());
      const c = ultimosClientes[Number(li.dataset.cliente)];
      if (c) escogerCliente(c);
    });
  }

  // Registrar un cliente sin salir de la factura.
  function abrirNuevoCliente(nombre) {
    if (!fichaCliente) return;
    sugClientes.hidden = true;
    fichaCliente.hidden = false;
    fichaCliente.innerHTML = `<div class="nuevo-cliente">
        <input class="in" id="ncNombre" placeholder="Nombre completo" value="${esc(nombre)}">
        <input class="in" id="ncDocumento" placeholder="Cédula o NIT">
        <input class="in" id="ncTelefono" placeholder="Teléfono">
        <button type="button" class="btn prim mini" id="ncGuardar">Guardar cliente</button>
        <button type="button" class="btn linea mini" id="ncCancelar">Cancelar</button>
        <span class="falta" id="ncError"></span>
      </div>`;
    document.querySelector('#ncDocumento').focus();
  }
  document.addEventListener('click', async (e) => {
    if (e.target.id === 'quitarCliente') {
      campoCliente.value = '';
      soltarCliente();
      pintarPreview();
      return;
    }
    if (e.target.id === 'ncCancelar') return pintarCliente();
    if (e.target.id !== 'ncGuardar') return;
    const datos = new URLSearchParams({
      nombre: document.querySelector('#ncNombre').value,
      documento: document.querySelector('#ncDocumento').value,
      telefono: document.querySelector('#ncTelefono').value,
    });
    try {
      const r = await fetch('/almacen/clientes', {
        method: 'POST',
        headers: { 'X-Requested-With': 'fetch', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: datos,
      });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error || 'No se pudo guardar.');
      escogerCliente(j.cliente);
    } catch (err) {
      document.querySelector('#ncError').textContent = err.message;
    }
  });

  // ---------- Guardar ----------
  $('#btnCobrar').addEventListener('click', async () => {
    if (enviando) return;
    // Lo que quedó en 0 (por ejemplo, de un botón rápido) no se factura.
    const enCero = items.filter((i) => !(Number(i.cantidad) > 0));
    if (enCero.length && enCero.length < items.length) {
      if (!confirm('Estos productos están en 0 y no se van a facturar:\n' + enCero.map((i) => '· ' + i.descripcion).join('\n') + '\n\n¿Seguir sin ellos?')) {
        window.POS.enfocarCero();
        return;
      }
      items = items.filter((i) => Number(i.cantidad) > 0);
      pintar();
    } else if (enCero.length && enCero.length === items.length) {
      alert('Escribe la cantidad de los productos (están en 0).');
      window.POS.enfocarCero();
      return;
    }
    if (items.length === 0) {
      alert('Agrega al menos un producto a la venta.');
      return;
    }
    const sinStock = items.filter((i) => i.stock && i.cantidad > i.existencias);
    if (sinStock.length > 0) {
      const seguir = confirm(
        'No hay suficiente inventario de: ' +
          sinStock.map((i) => i.descripcion).join(', ') +
          '.\n\n¿Facturar de todos modos? (el inventario quedará en negativo)'
      );
      if (!seguir) return;
    }

    const t = totales();
    const pagosFinales = pagos.map((p) => ({
      metodo: p.metodo,
      valor: p.valor === null ? (pagos.length === 1 ? t.total : 0) : p.valor,
    }));
    const fiado = pagosFinales.filter((p) => esCredito(p.metodo)).reduce((a, p) => a + (Number(p.valor) || 0), 0);
    if (fiado > 0) {
      if (!clienteSel || clienteSel.credito !== 'autorizado') {
        alert('Para vender a crédito, escoge en «Cliente» un cliente con crédito autorizado.');
        return;
      }
      if (fiado > clienteSel.disponible + 0.5) {
        alert('El crédito de ' + clienteSel.nombre + ' no alcanza: disponible ' + pesos(clienteSel.disponible) + '.');
        return;
      }
    }
    const sinColor = A.tipo === 'factura' ? items.filter((i) => usaColor(i) && !i.color) : [];
    if (sinColor.length) {
      alert('Escoge el color de: ' + sinColor.map((i) => i.descripcion).join(', ') + '.\nAsí en bodega saben qué entregar.');
      const sel = document.querySelector('select.sin-color');
      if (sel) sel.focus();
      return;
    }
    if (pendienteModo && !items.some((i) => pendienteDe(i) > 0)) {
      if (!confirm('Marcaste que queda material por entregar, pero en «Se lleva hoy» está todo. ¿Facturar como entregado completo?')) return;
    }

    const cuerpo = {
      documento_id: A.editando ? A.editando.id : undefined,
      cotizacion_id: !A.editando && origen ? origen.id : undefined,
      cliente_id: clienteSel ? clienteSel.id : undefined,
      cliente: $('#fCliente').value,
      descuento: Number($('#fDescuento').value) || 0,
      iva: $('#fIva').checked,
      items: items.map((i) => ({
        producto_id: i.producto_id,
        descripcion: i.descripcion,
        detalle: i.detalle || null,
        defecto: i.defecto || null,
        cantidad: i.cantidad,
        precio_unit: i.precio,
        pendiente: pendienteDe(i),
        color: i.color || null,
      })),
      pagos: pagosFinales,
    };

    enviando = true;
    $('#btnCobrar').disabled = true;
    try {
      const r = await fetch(A.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cuerpo),
      });
      const data = await r.json();
      if (!data.ok) throw new Error(data.error || 'No se pudo guardar');
      espera.alCobrar(); // ya es una factura: el borrador local se descarta
      window.location.href = data.imprimir;
    } catch (err) {
      alert('No se pudo guardar la venta: ' + err.message);
      enviando = false;
      $('#btnCobrar').disabled = false;
    }
  });

  $('#btnNueva').addEventListener('click', () => {
    if (items.length > 0 && !confirm('¿Vaciar esta venta? Si el cliente va a volver, mejor déjala en espera.')) return;
    limpiarVenta();
    buscar.focus();
  });

  const btnRe = $('#btnReimprimir');
  if (btnRe && btnRe.dataset.id) {
    btnRe.addEventListener('click', () => {
      window.location.href = '/almacen/imprimir/' + btnRe.dataset.id + '?auto=0';
    });
  }

  $('#fDescuento').addEventListener('input', () => {
    pintarTotales();
    pintarPreview();
  });
  $('#fIva').addEventListener('change', () => {
    pintarTotales();
    pintarPreview();
  });
  $('#fCliente').addEventListener('input', pintarPreview);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'F9') {
      e.preventDefault();
      $('#btnCobrar').click();
    }
    if (e.key === 'F4') {
      e.preventDefault();
      $('#btnNueva').click();
    }
    // F2: deja la venta actual en espera y abre una factura nueva.
    if (e.key === 'F2') {
      e.preventDefault();
      if (espera.nueva) espera.nueva();
    }
  });

  $('#fCliente').addEventListener('input', () => espera.autoguardar());

  // Editando una factura ya hecha: se carga tal como quedó y no hay ventas «en espera»
  // de por medio, para no mezclar una corrección con una venta nueva.
  if (A.editando) {
    cargarEstado({
      items: A.editando.items,
      pagos: A.editando.pagos.length ? A.editando.pagos : [{ metodo: A.metodos[0] || 'Efectivo', valor: null }],
      cliente: A.editando.cliente,
      descuento: A.editando.descuento || '',
      iva: A.editando.iva,
      clienteSel: A.editando.clienteSel || null,
      pendiente: Boolean(A.editando.pendiente),
    });
    $('#btnCobrar').textContent = 'Guardar cambios e imprimir';
    $('#btnNueva').style.display = 'none';
    const re = $('#btnReimprimir');
    if (re) re.style.display = 'none';
  } else if (window.Espera) {
    espera = window.Espera.init({
      tipo: 'factura',
      contenedor: '#espera',
      almacenId: A.almacenId,
      estado: estadoActual,
      cargar: cargarEstado,
      limpiar: limpiarVenta,
      foco: () => buscar.focus(),
    });
  }

  // Viene de «Pasar a factura»: la cotización entra como una venta nueva. Lo que hubiera en
  // pantalla queda en espera, y la dirección vuelve a /almacen para que recargar la página
  // no la cargue otra vez.
  if (!A.editando && A.desdeCotizacion) {
    const c = A.desdeCotizacion;
    const datos = {
      items: c.items,
      pagos: [{ metodo: A.metodos[0] || 'Efectivo', valor: null }],
      cliente: c.cliente,
      descuento: c.descuento || '',
      iva: c.iva,
      origen: {
        id: c.id,
        numero: c.numero,
        fecha: c.fecha,
        facturas: c.facturas,
        cambiosPrecio: c.cambiosPrecio,
        fueraDeCatalogo: c.fueraDeCatalogo,
      },
    };
    const texto = `Cotización N° ${c.numero} lista para cobrar.`;
    if (origen && origen.id === c.id) {
      // Ya estaba abierta (por ejemplo, le dieron dos veces al botón): no se duplica.
      if (espera.avisar) espera.avisar('Esa cotización ya está abierta aquí.');
    } else if (espera.cargarNueva) {
      espera.cargarNueva(datos, texto).then(() => buscar.focus());
    } else {
      cargarEstado(datos);
    }
    try {
      history.replaceState(null, '', '/almacen');
    } catch (err) {}
  }

  pintar();
  buscar.focus();
})();
