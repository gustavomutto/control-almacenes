/* Armar los botones de facturación rápida: nombre, color y qué productos trae cada uno.
   Todo se guarda sin recargar la pantalla. */
(function () {
  const R = window.RAPIDOS;
  if (!R) return;

  const $ = (s) => document.querySelector(s);
  const nf = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
  const nfCant = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 });
  const fmt = (v) => '$ ' + nf.format(Math.round(Number(v) || 0));
  const esc = (s) =>
    String(s == null ? '' : s).replace(
      /[&<>"]/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])
    );

  let botones = R.botones || [];
  let items = []; // lo que lleva el botón que se está armando
  let editandoId = null;

  const forma = $('#formRapido');
  const etiqueta = $('#rapidoEtiqueta');
  const color = $('#rapidoColor');
  const buscar = $('#rapidoBuscar');
  const sugerencias = $('#rapidoSugerencias');
  const cantidad = $('#rapidoCantidad');
  const aviso = $('#avisoRapidos');
  const cancelar = $('#rapidoCancelar');

  // ---------- avisos ----------
  let borrar = null;
  function avisar(texto, tipo) {
    aviso.textContent = texto;
    aviso.className = 'mensaje ' + (tipo === 'error' ? 'error' : 'ok');
    aviso.hidden = false;
    clearTimeout(borrar);
    if (tipo !== 'error') borrar = setTimeout(() => (aviso.hidden = true), 4000);
  }

  async function pedir(url, datos) {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' },
      body: JSON.stringify(datos || {}),
    });
    const cuerpo = await r.json().catch(() => ({ ok: false, error: 'El servidor no contestó bien.' }));
    if (!r.ok || !cuerpo.ok) throw new Error(cuerpo.error || 'No se pudo guardar.');
    return cuerpo;
  }

  // ---------- buscador de productos ----------
  const plano = (s) =>
    String(s || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase();

  let marcada = -1;
  function candidatos() {
    const t = plano(buscar.value).trim();
    if (!t) return [];
    return R.productos.filter((p) => plano(p.nombre).includes(t)).slice(0, 8);
  }

  function pintarSugerencias() {
    const lista = candidatos();
    if (lista.length === 0) {
      sugerencias.hidden = true;
      sugerencias.innerHTML = '';
      marcada = -1;
      return;
    }
    sugerencias.innerHTML = lista
      .map(
        (p, i) =>
          '<li data-id="' + p.id + '" class="' + (i === marcada ? 'marcada' : '') + '">' +
          '<span>' + esc(p.nombre) + '</span>' +
          '<span class="sug-precio">' + fmt(p.precio) + '</span></li>'
      )
      .join('');
    sugerencias.hidden = false;
  }

  function agregarItem(productoId) {
    const p = R.productos.find((x) => x.id === Number(productoId));
    if (!p) return;
    // 0 es válido: el botón solo pone el producto y la cantidad se escribe al facturar.
    const escrita = String(cantidad.value).trim();
    const cant = escrita === '' ? 1 : Math.max(0, Number(escrita) || 0);
    const ya = items.find((i) => i.producto_id === p.id);
    if (ya) ya.cantidad += cant;
    else items.push({ producto_id: p.id, cantidad: cant, nombre: p.nombre, precio: p.precio, unidad: p.unidad });
    buscar.value = '';
    cantidad.value = 1;
    sugerencias.hidden = true;
    marcada = -1;
    pintarItems();
    buscar.focus();
  }

  buscar.addEventListener('input', () => {
    marcada = -1;
    pintarSugerencias();
  });
  buscar.addEventListener('keydown', (e) => {
    const lista = candidatos();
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
      const elegido = lista[marcada >= 0 ? marcada : 0];
      if (elegido) agregarItem(elegido.id);
    } else if (e.key === 'Escape') {
      sugerencias.hidden = true;
    }
  });
  sugerencias.addEventListener('click', (e) => {
    const li = e.target.closest('li');
    if (li) agregarItem(li.dataset.id);
  });

  // ---------- productos del botón que se está armando ----------
  function pintarItems() {
    const cuerpo = $('#rapidoItems');
    if (items.length === 0) {
      cuerpo.innerHTML = '<tr><td colspan="5" class="vacio">Busca arriba los productos que va a cargar este botón.</td></tr>';
    } else {
      cuerpo.innerHTML = items
        .map(
          (i, idx) =>
            '<tr><td>' + esc(i.nombre) + '</td>' +
            '<td class="n"><input class="in n" style="width:90px" type="number" min="0" step="0.01" ' +
            'data-cant="' + idx + '" value="' + i.cantidad + '"></td>' +
            '<td class="n">' + fmt(i.precio) + '</td>' +
            '<td class="n">' + fmt(i.precio * i.cantidad) + '</td>' +
            '<td class="n"><button class="btn peligro mini" type="button" data-quitar="' + idx + '">Quitar</button></td></tr>'
        )
        .join('');
    }
    $('#rapidoTotal').textContent = fmt(items.reduce((a, i) => a + i.precio * i.cantidad, 0));
  }

  $('#rapidoItems').addEventListener('click', (e) => {
    const b = e.target.closest('[data-quitar]');
    if (!b) return;
    items.splice(Number(b.dataset.quitar), 1);
    pintarItems();
  });
  $('#rapidoItems').addEventListener('input', (e) => {
    const c = e.target.closest('[data-cant]');
    if (!c) return;
    const n = Number(c.value);
    if (c.value !== '' && n >= 0) {
      items[Number(c.dataset.cant)].cantidad = n;
      $('#rapidoTotal').textContent = fmt(items.reduce((a, i) => a + i.precio * i.cantidad, 0));
    }
  });

  // ---------- lista de botones ----------
  function pintarBotones() {
    $('#vistaRapidos').innerHTML =
      botones.length === 0
        ? '<p class="ayuda">Todavía no hay botones.</p>'
        : botones
            .map(
              (b, i) =>
                '<button type="button" class="rapido c-' + esc(b.color) + (b.activo && b.completo ? '' : ' apagado') + '">' +
                '<b>' + esc(b.etiqueta) + '</b>' +
                (i < 9 ? '<small>Alt+' + (i + 1) + '</small>' : '') +
                '</button>'
            )
            .join('');

    const cuerpo = $('#listaRapidos');
    if (botones.length === 0) {
      cuerpo.innerHTML = '<tr><td colspan="3" class="vacio">Arma el primero con el formulario de al lado.</td></tr>';
      return;
    }
    cuerpo.innerHTML = botones
      .map((b, i) => {
        const trae = b.items.length
          ? b.items.map((it) => (Number(it.cantidad) > 0 ? nfCant.format(it.cantidad) + ' × ' : '') + esc(it.nombre) + (it.activo ? '' : ' (quitado del catálogo)')).join('<br>')
          : '<i>sin productos</i>';
        return (
          '<tr' + (b.activo && b.completo ? '' : ' class="sin-stock"') + '>' +
          '<td><b>' + esc(b.etiqueta) + '</b>' +
          (b.activo ? '' : ' <small class="etiqueta">apagado</small>') +
          (b.completo ? '' : ' <small class="etiqueta">revisar</small>') +
          '</td>' +
          '<td class="ayuda" style="margin:0">' + trae + '</td>' +
          '<td class="n acciones">' +
          '<button class="btn linea mini" type="button" data-mover="arriba" data-id="' + b.id + '"' + (i === 0 ? ' disabled' : '') + '>↑</button> ' +
          '<button class="btn linea mini" type="button" data-mover="abajo" data-id="' + b.id + '"' + (i === botones.length - 1 ? ' disabled' : '') + '>↓</button> ' +
          '<button class="btn linea mini" type="button" data-editar="' + b.id + '">Editar</button> ' +
          '<button class="btn linea mini" type="button" data-apagar="' + b.id + '">' + (b.activo ? 'Apagar' : 'Encender') + '</button> ' +
          '<button class="btn peligro mini" type="button" data-borrar="' + b.id + '">Borrar</button>' +
          '</td></tr>'
        );
      })
      .join('');
  }

  function editar(id) {
    const b = botones.find((x) => x.id === Number(id));
    if (!b) return;
    editandoId = b.id;
    etiqueta.value = b.etiqueta;
    color.value = b.color;
    items = b.items.map((i) => ({
      producto_id: i.producto_id,
      cantidad: Number(i.cantidad),
      nombre: i.nombre,
      precio: Number(i.precio),
      unidad: i.unidad,
    }));
    $('#tituloForma').textContent = 'Editando «' + b.etiqueta + '»';
    cancelar.hidden = false;
    pintarItems();
    etiqueta.focus();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function limpiarForma() {
    editandoId = null;
    forma.reset();
    items = [];
    $('#tituloForma').textContent = 'Nuevo botón';
    cancelar.hidden = true;
    pintarItems();
  }

  cancelar.addEventListener('click', limpiarForma);

  $('#listaRapidos').addEventListener('click', async (e) => {
    const boton = e.target.closest('button[data-id], button[data-editar], button[data-borrar], button[data-apagar]');
    if (!boton) return;

    if (boton.dataset.editar) return editar(boton.dataset.editar);

    boton.disabled = true;
    try {
      if (boton.dataset.borrar) {
        const b = botones.find((x) => x.id === Number(boton.dataset.borrar));
        if (!confirm('¿Borrar el botón «' + (b ? b.etiqueta : '') + '»? Los productos no se tocan.')) {
          boton.disabled = false;
          return;
        }
        const r = await pedir('/almacen/rapidos/' + boton.dataset.borrar + '/eliminar', {});
        botones = r.botones;
        if (editandoId === Number(boton.dataset.borrar)) limpiarForma();
        avisar('Botón borrado.', 'ok');
      } else if (boton.dataset.apagar) {
        const b = botones.find((x) => x.id === Number(boton.dataset.apagar));
        const r = await pedir('/almacen/rapidos', {
          id: b.id,
          etiqueta: b.etiqueta,
          color: b.color,
          activo: !b.activo,
          items: b.items.map((i) => ({ producto_id: i.producto_id, cantidad: i.cantidad })),
        });
        botones = r.botones;
        avisar(b.activo ? 'Botón apagado: ya no sale al facturar.' : 'Botón encendido.', 'ok');
      } else if (boton.dataset.mover) {
        const r = await pedir('/almacen/rapidos/' + boton.dataset.id + '/mover', {
          direccion: boton.dataset.mover,
        });
        botones = r.botones;
      }
      pintarBotones();
    } catch (err) {
      avisar(err.message, 'error');
      boton.disabled = false;
    }
  });

  forma.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (items.length === 0) {
      avisar('Agrégale al menos un producto al botón.', 'error');
      buscar.focus();
      return;
    }
    const enviar = forma.querySelector('button[type=submit]');
    enviar.disabled = true;
    try {
      const r = await pedir('/almacen/rapidos', {
        id: editandoId,
        etiqueta: etiqueta.value,
        color: color.value,
        items: items.map((i) => ({ producto_id: i.producto_id, cantidad: i.cantidad })),
      });
      botones = r.botones;
      pintarBotones();
      limpiarForma();
      avisar(r.mensaje, 'ok');
      etiqueta.focus();
    } catch (err) {
      avisar(err.message, 'error');
    } finally {
      enviar.disabled = false;
    }
  });

  pintarItems();
  pintarBotones();
})();
