// Catálogo con fotos: crear y editar productos con sus tallas, colores y existencias.
import { api, estado, esAdmin, recargarConfig } from '../api.js';
import { $, $$, esc, pesos, numero, foto, img, modal, aviso, confirmar, pedirTexto, debounce, leerPesos, prepararCamposPesos, verFoto, porcentaje, fechaCorta } from '../ui.js';
import { selectorFoto } from '../imagen.js';
import { imprimirEtiquetas } from '../imprimir.js';

let filtro = { texto: '', categoria: '', inactivos: false, vista: 'fotos' };

export async function montar(cont) {
  const admin = esAdmin();
  cont.innerHTML = `<div class="pagina">
    <div class="cabecera">
      <div><h1>Productos</h1><div class="sub" data-sub></div></div>
      <div class="acciones">
        <div class="chips"><button class="chip" data-vista="fotos">▦ Fotos</button><button class="chip" data-vista="lista">☰ Lista</button></div>
        ${admin ? '<button class="btn btn-primario" data-nuevo>+ Nuevo producto</button>' : ''}
      </div>
    </div>
    <div class="acciones" style="margin-bottom:14px">
      <div class="buscador" style="max-width:440px"><input type="search" data-texto placeholder="Buscar por nombre, referencia, marca, talla, color o código" value="${esc(filtro.texto)}"></div>
      <select data-cat style="width:auto"><option value="">Todas las categorías</option>${estado.categorias.map((c) => `<option value="${c.id}" ${String(c.id) === String(filtro.categoria) ? 'selected' : ''}>${esc(c.nombre)}</option>`).join('')}</select>
      ${admin ? `<label class="check"><input type="checkbox" data-inactivos ${filtro.inactivos ? 'checked' : ''}> Ver los quitados</label>` : ''}
    </div>
    <div data-lista></div>
  </div>`;

  let productos = [];
  async function cargar() {
    productos = await api('productos.listar', { texto: filtro.texto, categoria_id: filtro.categoria || undefined, inactivos: filtro.inactivos });
    const unidades = productos.filter((p) => p.activo).reduce((s, p) => s + p.stock, 0);
    $('[data-sub]', cont).textContent = `${productos.length} productos · ${numero(unidades)} prendas en existencia`;
    $$('[data-vista]', cont).forEach((b) => b.classList.toggle('activo', b.dataset.vista === filtro.vista));
    const lista = $('[data-lista]', cont);
    if (!productos.length) {
      lista.innerHTML = `<div class="panel"><div class="vacio"><span class="grande">👗</span>${filtro.texto || filtro.categoria ? 'No hay productos con esa búsqueda.' : 'Todavía no hay productos.'}
        ${admin && !filtro.texto ? '<p><button class="btn btn-primario" data-nuevo>Crear el primer producto</button></p>' : ''}</div></div>`;
      return;
    }
    if (filtro.vista === 'fotos') {
      lista.innerHTML = `<div class="prod-rejilla">${productos.map((p) => `
        <button class="tarjeta prod-tarjeta ${p.stock <= 0 ? 'agotado' : ''}" data-p="${p.id}" style="${p.activo ? '' : 'opacity:.55'}">
          ${foto(p.imagen, p.nombre)}
          ${p.activo ? '' : '<span class="insignia rojo inactivo-marca">Quitado</span>'}
          <span class="stock ${p.stock <= 0 ? 'cero' : ''}">${p.stock} und.</span>
          <span class="tarjeta-info">
            <span class="tarjeta-nombre">${esc(p.nombre)}</span>
            <span class="tarjeta-precio">${pesos(p.precio)}</span>
            <span class="tarjeta-tallas">${esc([p.referencia, p.categoria].filter(Boolean).join(' · '))}</span>
            <span class="tarjeta-tallas">${esc([...new Set(p.variantes.map((v) => v.talla).filter(Boolean))].join(' ') || '')}</span>
          </span>
        </button>`).join('')}</div>`;
    } else {
      lista.innerHTML = `<div class="panel tabla-caja"><table class="tabla">
        <thead><tr><th>Producto</th><th>Categoría</th><th>Tallas / colores</th><th class="n">Precio</th>${admin ? '<th class="n">Costo</th><th class="n">Margen</th>' : ''}<th class="n">Existencias</th></tr></thead>
        <tbody>${productos.map((p) => {
    const base = estado.config.iva_incluido ? p.precio / (1 + estado.config.iva_porcentaje / 100) : p.precio;
    return `<tr class="clic" data-p="${p.id}" style="${p.activo ? '' : 'opacity:.55'}">
          <td><div class="celda-prod">${foto(p.imagen, p.nombre)}<div><strong>${esc(p.nombre)}</strong><small>${esc(p.referencia || '')}${p.marca ? ' · ' + esc(p.marca) : ''}</small></div></div></td>
          <td>${esc(p.categoria || '—')}</td>
          <td><small>${esc(p.variantes.map((v) => [v.talla, v.color].filter(Boolean).join('/') + ` (${v.stock})`).join(', '))}</small></td>
          <td class="n fuerte">${pesos(p.precio)}</td>
          ${admin ? `<td class="n">${pesos(p.costo)}</td><td class="n">${base > 0 && p.costo ? porcentaje((base - p.costo) / base) : '—'}</td>` : ''}
          <td class="n"><span class="insignia ${p.stock <= 0 ? 'rojo' : p.stock <= p.stock_minimo ? 'ambar' : 'verde'}">${p.stock}</span></td></tr>`;
  }).join('')}</tbody></table></div>`;
    }
  }

  cont.addEventListener('click', (e) => {
    const v = e.target.closest('[data-vista]');
    if (v) { filtro.vista = v.dataset.vista; cargar(); }
    if (e.target.closest('[data-nuevo]')) editar(null, cargar);
    const p = e.target.closest('[data-p]');
    if (p) {
      const prod = productos.find((x) => x.id === Number(p.dataset.p));
      if (admin) editar(prod, cargar); else detalle(prod);
    }
  });
  $('[data-texto]', cont).addEventListener('input', debounce((e) => { filtro.texto = e.target.value.trim(); cargar(); }, 200));
  $('[data-cat]', cont).addEventListener('change', (e) => { filtro.categoria = e.target.value; cargar(); });
  const ina = $('[data-inactivos]', cont);
  if (ina) ina.addEventListener('change', (e) => { filtro.inactivos = e.target.checked; cargar(); });

  await cargar();
}

// Vista de solo lectura (vendedores).
function detalle(p) {
  modal({
    titulo: p.nombre,
    clase: 'modal-grande',
    contenido: `<div class="elegir">
      <div>${p.imagen ? `<img class="elegir-foto" src="${img(p.imagen, false)}" alt="">` : foto('', p.nombre, 'elegir-foto')}</div>
      <div>
        <div class="nota">${esc([p.categoria, p.marca, p.referencia && 'Ref. ' + p.referencia].filter(Boolean).join(' · '))}</div>
        <div class="elegir-precio">${pesos(p.precio)}</div>
        ${p.descripcion ? `<p>${esc(p.descripcion)}</p>` : ''}
        <table class="tabla"><thead><tr><th></th><th>Talla</th><th>Color</th><th>Código</th><th class="n">Precio</th><th class="n">Hay</th></tr></thead>
        <tbody>${p.variantes.map((v) => `<tr><td>${v.imagen ? foto(v.imagen, '', '') : ''}</td><td>${esc(v.talla || '—')}</td><td>${esc(v.color || '—')}</td><td>${esc(v.codigo)}</td><td class="n">${pesos(v.precio)}</td><td class="n fuerte">${v.stock}</td></tr>`).join('')}</tbody></table>
      </div></div>`,
  });
  $$('.modal .elegir-foto').forEach((i) => i.addEventListener('click', () => verFoto(p.imagen, p.nombre)));
}

// Editor de producto (administrador).
export function editar(p, alGuardar) {
  const nuevo = !p;
  const cfg = estado.config;
  const datos = p ? JSON.parse(JSON.stringify(p)) : {
    nombre: '', referencia: '', categoria_id: '', marca: '', descripcion: '', precio: 0, costo: 0, imagen: '', stock_minimo: 0, variantes: [],
  };
  let variantes = datos.variantes.map((v) => ({ ...v }));
  const m = modal({
    titulo: nuevo ? 'Nuevo producto' : 'Editar producto',
    clase: 'modal-ancho',
    contenido: `<div class="editor">
      <div class="editor-lado">
        <div data-foto></div>
        <p class="nota">La foto se ve al vender, en la factura y en los reportes.</p>
        ${nuevo ? '' : `
          <button class="btn" data-etiquetas>🏷 Imprimir etiquetas</button>
          <button class="btn" data-historial>Ventas de este producto</button>
          <button class="btn ${datos.activo ? 'btn-texto peligro' : ''}" data-activar>${datos.activo ? 'Quitar del catálogo' : 'Devolver al catálogo'}</button>
          <p class="nota">Creado ${esc(fechaCorta(datos.creado))}</p>`}
      </div>
      <form class="form" data-form autocomplete="off">
        <div style="display:grid;grid-template-columns:2fr 1fr;gap:12px">
          <label>Nombre<input name="nombre" value="${esc(datos.nombre)}" required placeholder="Ej.: Blusa manga larga lino" autofocus></label>
          <label>Referencia<input name="referencia" value="${esc(datos.referencia)}" placeholder="Ej.: BL-102"></label>
        </div>
        <div class="fila-3">
          <label>Categoría<select name="categoria_id"><option value="">Sin categoría</option>${estado.categorias.map((c) => `<option value="${c.id}" ${c.id === datos.categoria_id ? 'selected' : ''}>${esc(c.nombre)}</option>`).join('')}<option value="__nueva">+ Nueva categoría…</option></select></label>
          <label>Marca<input name="marca" value="${esc(datos.marca)}"></label>
          <label>Avisar cuando queden<input name="stock_minimo" type="number" min="0" value="${datos.stock_minimo}" class="num"></label>
        </div>
        <div class="fila-3">
          <label>Precio de venta<input name="precio" data-pesos value="${numero(datos.precio)}" required></label>
          <label>Costo (lo que te cuesta)<input name="costo" data-pesos value="${numero(datos.costo || 0)}"></label>
          <label>Ganancia por prenda<div data-margen style="padding:9px 0;font-weight:700;color:var(--tinta)"></div></label>
        </div>
        <label>Descripción (opcional)<textarea name="descripcion" rows="2" placeholder="Material, cuidados, detalles…">${esc(datos.descripcion)}</textarea></label>

        <div class="seccion-titulo">Tallas y colores</div>
        <div class="generador">
          <div><strong>Tallas:</strong> <div class="chips" data-tallas style="display:inline-flex">${cfg.tallas.map((t) => `<button type="button" class="chip" data-t="${esc(t)}">${esc(t)}</button>`).join('')}</div></div>
          <div><strong>Colores:</strong> <div class="chips" data-colores style="display:inline-flex">${cfg.colores.map((c) => `<button type="button" class="chip" data-c="${esc(c)}">${esc(c)}</button>`).join('')}
            <button type="button" class="chip" data-otro-color>+ Otro</button></div></div>
          <div class="acciones"><button type="button" class="btn btn-mini" data-generar>Agregar las combinaciones marcadas</button>
            <button type="button" class="btn-texto" data-fila>+ Agregar una fila a mano</button>
            <span class="nota">Si no maneja tallas (bolsos, aretes…), deja una sola fila vacía.</span></div>
        </div>
        <div class="tabla-caja"><table class="tabla variantes-tabla">
          <thead><tr><th>Foto</th><th>Talla</th><th>Color</th><th>Código de barras</th><th class="n">Precio distinto</th><th class="n">Existencias</th><th></th></tr></thead>
          <tbody data-variantes></tbody>
        </table></div>
      </form>
    </div>`,
    botones: '<button class="btn" data-cerrar>Cancelar</button><button class="btn btn-primario" data-guardar>Guardar producto</button>',
  });
  const form = $('[data-form]', m.el);
  const sel = selectorFoto({ valor: datos.imagen, alCambiar: (n) => { datos.imagen = n; }, texto: 'Foto del producto' });
  $('[data-foto]', m.el).appendChild(sel.el);
  prepararCamposPesos(form);

  const margen = () => {
    const precio = leerPesos(form.precio.value);
    const costo = leerPesos(form.costo.value);
    const base = cfg.iva_incluido ? precio / (1 + cfg.iva_porcentaje / 100) : precio;
    $('[data-margen]', m.el).innerHTML = costo && precio ? `${pesos(base - costo)} <span class="nota">(${porcentaje((base - costo) / base)} sin IVA)</span>` : '<span class="nota">Escribe precio y costo</span>';
  };
  margen();
  form.addEventListener('input', (e) => { if (e.target.name === 'precio' || e.target.name === 'costo') margen(); });

  if (!variantes.length) variantes.push({ talla: '', color: '', codigo: '', precio_propio: null, imagen: '', stock_inicial: 0 });

  const pintarVariantes = () => {
    const tb = $('[data-variantes]', m.el);
    tb.innerHTML = variantes.map((v, i) => `<tr data-i="${i}">
      <td data-vfoto></td>
      <td><input data-k="talla" value="${esc(v.talla)}" placeholder="—" style="width:80px"></td>
      <td><input data-k="color" value="${esc(v.color)}" placeholder="—" style="width:120px"></td>
      <td><input data-k="codigo" value="${esc(v.codigo || '')}" placeholder="Automático" style="width:150px"></td>
      <td class="n"><input data-k="precio_propio" data-pesos value="${v.precio_propio == null ? '' : numero(v.precio_propio)}" placeholder="Igual" style="width:110px"></td>
      <td class="n">${v.id ? `<strong>${v.stock}</strong> <span class="tenue">und.</span>` : `<input data-k="stock_inicial" type="number" min="0" class="num" value="${v.stock_inicial || 0}" style="width:80px">`}</td>
      <td><button type="button" class="btn-icono" data-quitar title="Quitar esta talla/color">✕</button></td>
    </tr>`).join('');
    $$('[data-vfoto]', tb).forEach((td, i) => {
      td.appendChild(selectorFoto({ valor: variantes[i].imagen, chico: true, texto: 'Foto', alCambiar: (n) => { variantes[i].imagen = n; } }).el);
    });
    prepararCamposPesos(tb);
  };
  pintarVariantes();

  const tb = $('[data-variantes]', m.el);
  tb.addEventListener('input', (e) => {
    const tr = e.target.closest('[data-i]'); const k = e.target.dataset.k;
    if (!tr || !k) return;
    const v = variantes[Number(tr.dataset.i)];
    if (k === 'precio_propio') v[k] = e.target.value.trim() === '' ? null : leerPesos(e.target.value);
    else if (k === 'stock_inicial') v[k] = parseInt(e.target.value, 10) || 0;
    else v[k] = e.target.value;
  });
  tb.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-quitar]'); if (!b) return;
    const i = Number(b.closest('[data-i]').dataset.i);
    const v = variantes[i];
    if (v.id && v.stock && !(await confirmar(`La talla/color ${[v.talla, v.color].filter(Boolean).join(' ') || 'única'} tiene ${v.stock} unidades. Si la quitas, esas unidades salen del inventario. ¿Quitarla?`, { si: 'Quitar', peligro: true }))) return;
    variantes.splice(i, 1);
    if (!variantes.length) variantes.push({ talla: '', color: '', codigo: '', precio_propio: null, imagen: '', stock_inicial: 0 });
    pintarVariantes();
  });

  m.el.addEventListener('click', async (e) => {
    const t = e.target.closest('[data-t]'); if (t) t.classList.toggle('activo');
    const c = e.target.closest('[data-c]'); if (c) c.classList.toggle('activo');
    if (e.target.closest('[data-otro-color]')) {
      const nombre = await pedirTexto('Nombre del color', { titulo: 'Otro color', placeholder: 'Ej.: Verde oliva' });
      if (nombre) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'chip activo'; b.dataset.c = nombre; b.textContent = nombre;
        e.target.closest('[data-otro-color]').before(b);
      }
    }
    if (e.target.closest('[data-generar]')) {
      const tallas = $$('[data-t].activo', m.el).map((x) => x.dataset.t);
      const colores = $$('[data-c].activo', m.el).map((x) => x.dataset.c);
      if (!tallas.length && !colores.length) return aviso('Marca primero las tallas y/o colores.', 'error');
      // Si la única fila está vacía, se reemplaza.
      if (variantes.length === 1 && !variantes[0].id && !variantes[0].talla && !variantes[0].color) variantes = [];
      let agregadas = 0;
      for (const ta of tallas.length ? tallas : ['']) {
        for (const co of colores.length ? colores : ['']) {
          if (variantes.some((v) => v.talla.toLowerCase() === ta.toLowerCase() && v.color.toLowerCase() === co.toLowerCase())) continue;
          variantes.push({ talla: ta, color: co, codigo: '', precio_propio: null, imagen: '', stock_inicial: 0 });
          agregadas++;
        }
      }
      $$('[data-t].activo, [data-c].activo', m.el).forEach((x) => x.classList.remove('activo'));
      pintarVariantes();
      aviso(agregadas ? `${agregadas} combinaciones agregadas. Escribe cuántas hay de cada una.` : 'Esas combinaciones ya estaban.');
    }
    if (e.target.closest('[data-fila]')) { variantes.push({ talla: '', color: '', codigo: '', precio_propio: null, imagen: '', stock_inicial: 0 }); pintarVariantes(); }
    if (e.target.closest('[data-etiquetas]')) etiquetas(p);
    if (e.target.closest('[data-historial]')) historialProducto(p);
    if (e.target.closest('[data-activar]')) {
      const activo = !datos.activo;
      if (!activo && !(await confirmar('El producto deja de aparecer al vender. Sus facturas y su historial quedan intactos y lo puedes devolver cuando quieras. ¿Quitarlo?', { si: 'Quitar', peligro: true }))) return;
      try {
        await api('productos.activar', { id: p.id, activo });
        aviso(activo ? 'El producto volvió al catálogo.' : 'Producto quitado del catálogo.');
        m.cerrar(); alGuardar && alGuardar();
      } catch (_) { /* aviso */ }
    }
  });

  form.categoria_id.addEventListener('change', async () => {
    if (form.categoria_id.value !== '__nueva') return;
    const nombre = await pedirTexto('Nombre de la categoría', { titulo: 'Nueva categoría', placeholder: 'Ej.: Pijamas' });
    if (!nombre) { form.categoria_id.value = datos.categoria_id || ''; return; }
    try {
      await api('categorias.guardar', { nombre });
      await recargarConfig();
      const cat = estado.categorias.find((c) => c.nombre.toLowerCase() === nombre.toLowerCase());
      form.categoria_id.innerHTML = `<option value="">Sin categoría</option>${estado.categorias.map((c) => `<option value="${c.id}">${esc(c.nombre)}</option>`).join('')}<option value="__nueva">+ Nueva categoría…</option>`;
      form.categoria_id.value = cat ? cat.id : '';
    } catch (_) { form.categoria_id.value = ''; }
  });

  form.addEventListener('submit', (e) => { e.preventDefault(); $('[data-guardar]', m.el).click(); });
  $('[data-guardar]', m.el).addEventListener('click', async () => {
    if (!form.reportValidity()) return;
    const cuerpo = {
      id: p && p.id,
      nombre: form.nombre.value,
      referencia: form.referencia.value,
      categoria_id: form.categoria_id.value === '__nueva' ? '' : form.categoria_id.value,
      marca: form.marca.value,
      descripcion: form.descripcion.value,
      stock_minimo: form.stock_minimo.value,
      precio: leerPesos(form.precio.value),
      costo: leerPesos(form.costo.value),
      imagen: datos.imagen,
      variantes: variantes.map((v) => ({ id: v.id, talla: v.talla, color: v.color, codigo: v.codigo, precio_propio: v.precio_propio, imagen: v.imagen, stock_inicial: v.stock_inicial })),
    };
    try {
      const guardado = await api('productos.guardar', cuerpo);
      aviso(nuevo ? `«${guardado.nombre}» creado con ${guardado.stock} unidades.` : 'Cambios guardados.');
      await recargarConfig();
      m.cerrar();
      alGuardar && alGuardar(guardado);
    } catch (_) { /* aviso */ }
  });
}

function etiquetas(p) {
  const m = modal({
    titulo: `Etiquetas de ${p.nombre}`,
    contenido: `<p class="nota" style="margin-bottom:10px">Se imprimen en hoja carta (3 por fila) con el código de barras, la talla y el precio. Por defecto, una por cada prenda en existencia.</p>
      <table class="tabla"><thead><tr><th>Talla</th><th>Color</th><th>Código</th><th class="n">Precio</th><th class="n">Etiquetas</th></tr></thead>
      <tbody>${p.variantes.map((v) => `<tr><td>${esc(v.talla || '—')}</td><td>${esc(v.color || '—')}</td><td>${esc(v.codigo)}</td><td class="n">${pesos(v.precio)}</td>
        <td class="n"><input type="number" min="0" class="num" data-v="${v.id}" value="${Math.max(v.stock, 0)}" style="width:80px"></td></tr>`).join('')}</tbody></table>`,
    botones: '<button class="btn" data-cerrar>Cancelar</button><button class="btn" data-pdf>Guardar PDF</button><button class="btn btn-primario" data-imp>Imprimir</button>',
  });
  const lista = () => $$('[data-v]', m.el).map((i) => ({ producto: p, variante: p.variantes.find((v) => v.id === Number(i.dataset.v)), cantidad: Math.max(parseInt(i.value, 10) || 0, 0) })).filter((x) => x.cantidad);
  $('[data-imp]', m.el).addEventListener('click', () => { const l = lista(); if (!l.length) return aviso('Escribe cuántas etiquetas.', 'error'); imprimirEtiquetas(l).catch(() => {}); });
  $('[data-pdf]', m.el).addEventListener('click', () => { const l = lista(); if (!l.length) return aviso('Escribe cuántas etiquetas.', 'error'); imprimirEtiquetas(l, { pdf: true }).catch(() => {}); });
}

async function historialProducto(p) {
  const filas = await api('productos.historial', { id: p.id });
  modal({
    titulo: `Ventas de ${p.nombre}`,
    contenido: filas.length ? `<table class="tabla"><thead><tr><th>Fecha</th><th>Factura</th><th>Talla / color</th><th>Cliente</th><th class="n">Cant.</th><th class="n">Total</th></tr></thead>
      <tbody>${filas.map((f) => `<tr class="${f.estado === 'anulada' ? 'anulada' : ''}"><td>${esc(fechaCorta(f.fecha))}</td><td>${esc((f.prefijo ? f.prefijo + '-' : '') + f.numero)}</td>
        <td>${esc([f.talla, f.color].filter(Boolean).join(' / ') || '—')}</td><td>${esc(f.cliente_nombre || '—')}</td><td class="n">${f.cantidad}</td><td class="n">${pesos(f.total)}</td></tr>`).join('')}</tbody></table>`
      : '<div class="vacio">Este producto todavía no se ha vendido.</div>',
  });
}
