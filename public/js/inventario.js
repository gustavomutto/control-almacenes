/* Inventario: hoja de entrada/salida y conteo físico. Sin precios. */
(function () {
  const I = window.INV;
  if (!I) return;
  const $ = (s) => document.querySelector(s);
  const nf = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 });
  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const plano = (s) =>
    String(s || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase();

  async function enviar(datos) {
    const r = await fetch(I.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(datos),
    });
    const j = await r.json().catch(() => ({ ok: false, error: 'El servidor no contestó bien.' }));
    if (!r.ok || !j.ok) {
      const e = new Error(j.error || 'No se pudo guardar.');
      e.aviso = Boolean(j.aviso);
      throw e;
    }
    return j;
  }

  // ================= Entrada / salida =================
  if (I.modo === 'entrada' || I.modo === 'salida') {
    const sale = I.modo === 'salida';
    const buscar = $('#buscar');
    const sug = $('#sugerencias');
    let lineas = [];
    let marcada = -1;
    let enviando = false;

    const partir = (t) => {
      const m = String(t).match(/^\s*(\d+(?:[.,]\d+)?)\s*\*\s*(.*)$/);
      return m ? { cantidad: Number(m[1].replace(',', '.')), termino: m[2] } : { cantidad: 1, termino: t };
    };
    const candidatos = () => {
      const partes = plano(partir(buscar.value).termino).split(/\s+/).filter(Boolean);
      if (!partes.length) return [];
      return I.productos.filter((p) => partes.every((t) => plano(p.nombre).includes(t))).slice(0, 8);
    };

    function pintarSug() {
      const lista = candidatos();
      if (!lista.length) {
        sug.hidden = true;
        marcada = -1;
        return;
      }
      sug.innerHTML = lista
        .map(
          (p, i) =>
            `<li data-id="${p.id}" class="${i === marcada ? 'marcada' : ''}"><span>${esc(p.nombre)}</span>` +
            `<span class="sug-precio">hay ${nf.format(p.existencias)} ${esc(p.unidad)}</span></li>`
        )
        .join('');
      sug.hidden = false;
    }

    // Entradas grandes: pegar una lista copiada de Excel (producto y cantidad en dos columnas)
    // o escrita a mano, una línea por producto: «10 tubo pvc», «tubo pvc 10», «10*tubo pvc».
    function leerLinea(linea) {
      const partes = linea.split(/\t|;/).map((x) => x.trim()).filter(Boolean);
      const esNum = (x) => /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$|^\d+(?:[.,]\d+)?$/.test(x);
      const num = (x) => Number(String(x).replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
      if (partes.length >= 2) {
        const iNum = partes.findIndex(esNum);
        if (iNum >= 0) return { cantidad: num(partes[iNum]), nombre: partes.filter((_, i) => i !== iNum).join(' ') };
      }
      let m = linea.match(/^\s*(\d+(?:[.,]\d+)?)\s*[*x×]?\s+(.+)$/i) || linea.match(/^\s*(\d+(?:[.,]\d+)?)\s*\*\s*(.+)$/);
      if (m) return { cantidad: num(m[1]), nombre: m[2] };
      m = linea.match(/^(.+?)\s+(\d+(?:[.,]\d+)?)\s*$/);
      if (m) return { cantidad: num(m[2]), nombre: m[1] };
      return { cantidad: 1, nombre: linea.trim() };
    }
    function buscarPorNombre(nombre) {
      const n = plano(nombre).replace(/\s+/g, ' ').trim();
      const exacto = I.productos.filter((p) => plano(p.nombre).replace(/\s+/g, ' ').trim() === n);
      if (exacto.length === 1) return exacto[0];
      const partes = n.split(' ').filter(Boolean);
      const parecidos = I.productos.filter((p) => partes.every((t) => plano(p.nombre).includes(t)));
      return parecidos.length === 1 ? parecidos[0] : null;
    }
    const pegar = $('#invPegar');
    if (pegar) {
      pegar.addEventListener('click', () => {
        const texto = $('#invLista').value;
        const faltan = [];
        let puestos = 0;
        texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).forEach((l) => {
          // El encabezado que viene al copiar de Excel («Producto  Cantidad») se salta.
          if (!/\d/.test(l) && /(producto|nombre|descripci[oó]n|cantidad)/i.test(l)) return;
          const { cantidad, nombre } = leerLinea(l);
          const p = buscarPorNombre(nombre);
          if (!p || !(cantidad > 0)) return faltan.push(l);
          const ya = lineas.find((x) => x.id === p.id);
          if (ya) ya.cantidad += cantidad;
          else lineas.push({ id: p.id, nombre: p.nombre, unidad: p.unidad, hay: p.existencias, cantidad });
          puestos++;
        });
        pintar();
        $('#invLista').value = faltan.join('\n');
        $('#invPegarAviso').textContent =
          `${puestos} producto(s) agregados.` +
          (faltan.length ? ` ${faltan.length} línea(s) no se reconocieron y quedaron en el cuadro: corrige el nombre o agrégalas con el buscador.` : '');
      });
    }

    function agregar(p, cant) {
      const ya = lineas.find((l) => l.id === p.id);
      if (ya) ya.cantidad += cant;
      else lineas.push({ id: p.id, nombre: p.nombre, unidad: p.unidad, hay: p.existencias, cantidad: cant, costoActual: p.costo });
      buscar.value = '';
      sug.hidden = true;
      marcada = -1;
      pintar();
      buscar.focus();
    }

    // Compra a proveedor: pide proveedor y factura; la administración pone además el costo.
    const esCompra = () => !sale && I.motivoCompra && $('#invMotivo') && $('#invMotivo').value === I.motivoCompra && I.conCosto;
    function pintarTotalCompra() {
      const t = $('#compraTotal');
      if (!t) return;
      const con = lineas.filter((l) => l.costo !== undefined);
      t.textContent = con.length
        ? `Total de la compra: $ ${nf.format(con.reduce((x, l) => x + l.costo * (Number(l.cantidad) || 0), 0))}` +
          (con.length < lineas.length ? ` (faltan ${lineas.length - con.length} costo(s): la compra queda con costos pendientes)` : '')
        : '';
    }
    function mostrarCompra() {
      const caja = $('#compraDatos');
      if (!caja) return;
      const compra = $('#invMotivo').value === I.motivoCompra;
      caja.hidden = !compra;
      const th = $('#thCosto');
      if (th) th.hidden = !esCompra();
      pintar();
    }
    if ($('#invMotivo') && $('#compraDatos')) {
      $('#invMotivo').addEventListener('change', mostrarCompra);
      const sel = $('#proveedorSel');
      if (sel) sel.addEventListener('change', () => ($('#proveedorNuevoCampo').hidden = sel.value !== 'nuevo'));
      const forma = $('#formaCompra');
      if (forma) {
        const verForma = () => {
          $('#venceCampo').hidden = forma.value !== 'credito';
          $('#totalFacturaCampo').hidden = forma.value === 'pendiente';
        };
        forma.addEventListener('change', verForma);
        verForma();
      }
    }

    function pintar() {
      $('#invVacio').hidden = lineas.length > 0;
      $('#invLineas').innerHTML = lineas
        .map((l, i) => {
          const queda = sale ? l.hay - l.cantidad : l.hay + l.cantidad;
          return (
            `<tr${queda < 0 ? ' class="sin-stock"' : ''}><td>${esc(l.nombre)} <small class="ayuda" style="margin:0">${esc(l.unidad)}</small></td>` +
            `<td class="n">${nf.format(l.hay)}</td>` +
            `<td class="n"><input class="in n" type="number" min="0.01" step="0.01" value="${l.cantidad}" data-i="${i}" style="width:100px"></td>` +
            `<td class="n"><b class="${queda < 0 ? 'falta' : ''}">${nf.format(queda)}</b></td>` +
            (esCompra()
              ? `<td class="n"><input class="in n costo" type="number" min="0" step="1" value="${l.costo === undefined ? '' : l.costo}" ` +
                `data-c="${i}" placeholder="${l.costoActual ? nf.format(l.costoActual) : 'costo'}" style="width:110px"></td>`
              : '') +
            `<td class="n"><button class="quitar" type="button" data-q="${i}" title="Quitar">×</button></td></tr>`
          );
        })
        .join('');
      $('#invUnidades').textContent = nf.format(lineas.reduce((t, l) => t + (Number(l.cantidad) || 0), 0));
      pintarTotalCompra();
    }

    buscar.addEventListener('input', () => {
      marcada = -1;
      pintarSug();
    });
    buscar.addEventListener('keydown', (e) => {
      const lista = candidatos();
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        marcada = Math.min(marcada + 1, lista.length - 1);
        pintarSug();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        marcada = Math.max(marcada - 1, 0);
        pintarSug();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const p = lista[marcada >= 0 ? marcada : 0];
        if (p) agregar(p, partir(buscar.value).cantidad);
      } else if (e.key === 'Escape') sug.hidden = true;
    });
    sug.addEventListener('click', (e) => {
      const li = e.target.closest('li');
      const p = li && I.productos.find((x) => x.id === Number(li.dataset.id));
      if (p) agregar(p, partir(buscar.value).cantidad);
    });
    $('#invLineas').addEventListener('input', (e) => {
      if (e.target.dataset.c !== undefined) {
        const v = e.target.value;
        lineas[Number(e.target.dataset.c)].costo = v === '' ? undefined : Number(v);
        pintarTotalCompra();
        return;
      }
      const i = e.target.dataset.i;
      if (i === undefined) return;
      lineas[Number(i)].cantidad = Number(e.target.value) || 0;
      // Solo se repinta la fila: así no se pierde el cursor.
      const l = lineas[Number(i)];
      const queda = sale ? l.hay - l.cantidad : l.hay + l.cantidad;
      const celda = e.target.closest('tr').children[3];
      celda.innerHTML = `<b class="${queda < 0 ? 'falta' : ''}">${nf.format(queda)}</b>`;
      $('#invUnidades').textContent = nf.format(lineas.reduce((t, x) => t + (Number(x.cantidad) || 0), 0));
    });
    $('#invLineas').addEventListener('click', (e) => {
      const q = e.target.dataset.q;
      if (q === undefined) return;
      lineas.splice(Number(q), 1);
      pintar();
    });
    $('#invLimpiar').addEventListener('click', () => {
      lineas = [];
      pintar();
    });

    // En la pantalla del almacén (entrega de factura) los errores se muestran en la página.
    const avisar = (texto) => {
      if (!I.entrega) return alert(texto);
      $('#invError').textContent = texto;
      $('#invError').hidden = false;
    };

    async function guardar(confirmado) {
      if (enviando) return;
      if (I.entrega) {
        $('#invError').hidden = true;
        $('#invAviso').hidden = true;
      }
      const motivo = I.entrega ? 'Entrega de factura' : $('#invMotivo').value;
      const factura = I.entrega ? { numero: $('#facNumero').value.trim(), fecha: $('#facFecha').value } : null;
      if (I.entrega && !factura.numero) {
        $('#facNumero').focus();
        return avisar('Escribe el número de la factura que se está entregando.');
      }
      if (I.entrega && !factura.fecha) {
        $('#facFecha').focus();
        return avisar('Escribe la fecha de la factura que se está entregando.');
      }
      if (!motivo) return avisar('Escoge el motivo.');
      if (I.motivoCompra && motivo === I.motivoCompra) {
        const sel = $('#proveedorSel');
        if (!sel.value || (sel.value === 'nuevo' && !$('#proveedorNuevo').value.trim())) return avisar('Escoge el proveedor (o escribe uno nuevo).');
        if (!$('#facturaProveedor').value.trim()) return avisar('Escribe el número de la factura del proveedor.');
        if ($('#formaCompra') && $('#formaCompra').value === 'credito' && !$('#venceCompra').value) {
          return avisar('Escribe cuándo vence la factura a crédito.');
        }
      }
      if (!lineas.length) return avisar('Agrega al menos un producto.');
      if (lineas.some((l) => !(Number(l.cantidad) > 0))) return avisar('Hay cantidades en cero.');
      if (sale && lineas.some((l) => l.cantidad > l.hay)) {
        return avisar(
          I.entrega
            ? 'Hay productos donde sale más de lo que el sistema tiene. Avisa a inventario para que haga un conteo de esos productos.'
            : 'Hay productos donde sale más de lo que el sistema tiene. Si el sistema está mal, haz primero un conteo físico.'
        );
      }
      enviando = true;
      $('#invGuardar').disabled = true;
      try {
        const datos = {
          almacen_id: I.almacenId,
          motivo,
          nota: $('#invNota').value,
          lineas: lineas.map((l) => ({ producto_id: l.id, cantidad: Number(l.cantidad) })),
        };
        if (I.entrega) {
          datos.factura = factura;
          datos.confirmado = confirmado === true;
        }
        if (I.motivoCompra && motivo === I.motivoCompra) {
          const sel = $('#proveedorSel');
          datos.proveedor_id = sel && sel.value !== 'nuevo' ? sel.value : '';
          datos.proveedor_nuevo = sel && sel.value === 'nuevo' ? $('#proveedorNuevo').value : '';
          datos.factura_proveedor = $('#facturaProveedor').value;
          datos.fecha_factura = $('#fechaFactura').value;
          datos.confirmado = confirmado === true;
          if ($('#formaCompra')) {
            datos.forma_compra = $('#formaCompra').value;
            datos.vence = $('#venceCompra').value;
            datos.total_factura = datos.forma_compra === 'pendiente' ? '' : $('#totalFactura').value;
          }
          if (I.conCosto) datos.lineas = lineas.map((l) => ({ producto_id: l.id, cantidad: Number(l.cantidad), costo_unit: l.costo }));
        }
        const r = await enviar(datos);
        location.href = r.ver;
      } catch (err) {
        enviando = false;
        $('#invGuardar').disabled = false;
        if (I.entrega && err.aviso) {
          $('#invAvisoTexto').textContent = err.message;
          $('#invAviso').hidden = false;
          $('#invConfirmar').focus();
        } else if (err.aviso) {
          if (confirm(err.message + '\n\n¿Registrarla de todas formas?')) guardar(true);
        } else avisar(err.message);
      }
    }
    $('#invGuardar').addEventListener('click', () => guardar(false));
    if (I.entrega) {
      $('#invConfirmar').addEventListener('click', () => guardar(true));
      $('#invCancelar').addEventListener('click', () => {
        $('#invAviso').hidden = true;
      });
      // Si cambia la factura, el aviso anterior ya no aplica.
      ['#facNumero', '#facFecha'].forEach((s) =>
        $(s).addEventListener('input', () => {
          $('#invAviso').hidden = true;
        })
      );
    }
    pintar();
    if (I.entrega) $('#facNumero').focus();
    else buscar.focus();
  }

  // ================= Conteo físico =================
  if (I.modo === 'conteo') {
    const filas = [...document.querySelectorAll('.tabla-conteo tbody tr[data-id]')];
    let enviando = false;

    function calcular(tr) {
      const campo = tr.querySelector('[data-contado]');
      const celda = tr.querySelector('[data-dif]');
      if (campo.value === '') {
        celda.textContent = '—';
        celda.className = 'n';
        tr.classList.remove('contado');
        return;
      }
      const dif = Number(campo.value) - Number(tr.dataset.sistema);
      celda.textContent = dif === 0 ? 'Cuadra' : (dif > 0 ? '+' : '') + nf.format(dif);
      celda.className = 'n ' + (dif === 0 ? 'cuadra' : dif < 0 ? 'falta' : 'sobra');
      tr.classList.add('contado');
    }
    function estado() {
      const contadas = filas.filter((tr) => tr.querySelector('[data-contado]').value !== '');
      const conDif = contadas.filter(
        (tr) => Number(tr.querySelector('[data-contado]').value) !== Number(tr.dataset.sistema)
      );
      $('#conteoDif').textContent = conDif.length;
      $('#conteoEstado').textContent = contadas.length
        ? `${contadas.length} producto(s) contado(s); ${conDif.length} con diferencia.`
        : 'Todavía no has contado nada.';
    }
    document.querySelector('.tabla-conteo').addEventListener('input', (e) => {
      const tr = e.target.closest('tr[data-id]');
      if (!tr) return;
      calcular(tr);
      estado();
    });
    // Enter baja a la siguiente casilla visible, para contar sin soltar el teclado.
    document.querySelector('.tabla-conteo').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' || !e.target.matches('[data-contado]')) return;
      e.preventDefault();
      const visibles = filas.filter((tr) => !tr.hidden);
      const i = visibles.indexOf(e.target.closest('tr'));
      const sig = visibles[i + 1];
      if (sig) sig.querySelector('[data-contado]').focus();
    });
    $('#conteoBuscar').addEventListener('input', (e) => {
      const partes = plano(e.target.value).split(/\s+/).filter(Boolean);
      filas.forEach((tr) => {
        tr.hidden = !partes.every((t) => plano(tr.dataset.nombre).includes(t));
      });
    });

    $('#invGuardar').addEventListener('click', async () => {
      if (enviando) return;
      const lineas = filas
        .filter((tr) => tr.querySelector('[data-contado]').value !== '')
        .map((tr) => ({ producto_id: Number(tr.dataset.id), contado: tr.querySelector('[data-contado]').value }));
      if (!lineas.length) return alert('Escribe lo contado de al menos un producto.');
      const dif = Number($('#conteoDif').textContent);
      if (!confirm(`Se guardan ${lineas.length} producto(s) contado(s). ${dif} tienen diferencia y el sistema se corrige a lo contado. ¿Seguir?`)) return;
      enviando = true;
      $('#invGuardar').disabled = true;
      try {
        const r = await enviar({ almacen_id: I.almacenId, nota: $('#invNota').value, lineas });
        location.href = r.ver;
      } catch (err) {
        alert(err.message);
        enviando = false;
        $('#invGuardar').disabled = false;
      }
    });
  }
})();
