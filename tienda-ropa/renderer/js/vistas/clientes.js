// Clientes: datos de contacto, lo que han comprado y sus tallas.
import { api, esAdmin } from '../api.js';
import { $, esc, pesos, modal, aviso, confirmar, debounce, fechaCorta, csv, hoy } from '../ui.js';
import { abrirFactura } from '../factura-modal.js';

export async function montar(cont) {
  let texto = '';
  let lista = [];
  cont.innerHTML = `<div class="pagina">
    <div class="cabecera"><div><h1>Clientes</h1><div class="sub" data-sub></div></div>
      <div class="acciones"><button class="btn" data-excel>Exportar a Excel</button><button class="btn btn-primario" data-nuevo>+ Nuevo cliente</button></div></div>
    <div class="panel">
      <div class="panel-cab"><div class="buscador" style="max-width:420px"><input type="search" data-t placeholder="Buscar por nombre, documento, teléfono o correo"></div></div>
      <div class="tabla-caja"><table class="tabla">
        <thead><tr><th>Nombre</th><th>Documento</th><th>Teléfono</th><th>Correo</th><th class="n">Compras</th><th class="n">Total comprado</th><th>Última compra</th></tr></thead>
        <tbody data-filas></tbody></table></div>
    </div></div>`;
  const cargar = async () => {
    lista = await api('clientes.listar', { texto });
    $('[data-sub]', cont).textContent = `${lista.length} clientes`;
    $('[data-filas]', cont).innerHTML = lista.map((c) => `<tr class="clic" data-id="${c.id}">
      <td class="fuerte">${esc(c.nombre)}</td><td>${esc(c.documento)}</td><td>${esc(c.telefono)}</td><td>${esc(c.email)}</td>
      <td class="n">${c.compras}</td><td class="n">${pesos(c.total_comprado)}</td><td>${c.ultima_compra ? esc(fechaCorta(c.ultima_compra.slice(0, 10))) : '—'}</td></tr>`).join('')
      || '<tr><td colspan="7"><div class="vacio"><span class="grande">👥</span>No hay clientes todavía. También se crean al vender.</div></td></tr>';
  };
  $('[data-t]', cont).addEventListener('input', debounce((e) => { texto = e.target.value; cargar(); }, 200));
  cont.addEventListener('click', (e) => {
    if (e.target.closest('[data-nuevo]')) editar(null, cargar);
    const tr = e.target.closest('[data-id]');
    if (tr) ficha(Number(tr.dataset.id), cargar);
    if (e.target.closest('[data-excel]')) {
      api('sistema.guardarArchivo', {
        nombre: `Clientes ${hoy()}.csv`,
        contenido: csv(lista, [
          { titulo: 'Nombre', valor: (c) => c.nombre }, { titulo: 'Documento', valor: (c) => c.documento },
          { titulo: 'Teléfono', valor: (c) => c.telefono }, { titulo: 'Correo', valor: (c) => c.email },
          { titulo: 'Dirección', valor: (c) => c.direccion }, { titulo: 'Compras', valor: (c) => c.compras },
          { titulo: 'Total comprado', valor: (c) => c.total_comprado }, { titulo: 'Última compra', valor: (c) => c.ultima_compra },
        ]),
      });
    }
  });
  await cargar();
}

function editar(c, alGuardar) {
  c = c || {};
  const m = modal({
    titulo: c.id ? 'Editar cliente' : 'Nuevo cliente',
    contenido: `<form class="form" data-f>
      <div class="fila-2"><label>Nombre<input name="nombre" value="${esc(c.nombre || '')}" required autofocus></label><label>Cédula o NIT<input name="documento" value="${esc(c.documento || '')}"></label></div>
      <div class="fila-2"><label>Teléfono / WhatsApp<input name="telefono" value="${esc(c.telefono || '')}"></label><label>Correo<input name="email" type="email" value="${esc(c.email || '')}"></label></div>
      <label>Dirección<input name="direccion" value="${esc(c.direccion || '')}"></label>
      <label>Nota<textarea name="nota" rows="2" placeholder="Ej.: talla M en blusas, le gusta el azul">${esc(c.nota || '')}</textarea></label></form>`,
    botones: '<button class="btn" data-cerrar>Cancelar</button><button class="btn btn-primario" data-ok>Guardar</button>',
  });
  const f = $('[data-f]', m.el);
  const ok = async (e) => {
    e && e.preventDefault();
    if (!f.reportValidity()) return;
    try { await api('clientes.guardar', { id: c.id, ...Object.fromEntries(new FormData(f)) }); aviso('Cliente guardado.'); m.cerrar(); alGuardar(); } catch (_) { /* aviso */ }
  };
  f.addEventListener('submit', ok);
  $('[data-ok]', m.el).addEventListener('click', ok);
}

async function ficha(id, alCambiar) {
  const c = await api('clientes.obtener', { id });
  const total = c.compras.filter((v) => v.estado === 'activa').reduce((s, v) => s + v.total, 0);
  const m = modal({
    titulo: c.nombre,
    clase: 'modal-grande',
    contenido: `
      <div class="kpis">
        <div class="kpi"><div class="kpi-titulo">Compras</div><div class="kpi-valor">${c.compras.filter((v) => v.estado === 'activa').length}</div></div>
        <div class="kpi"><div class="kpi-titulo">Total comprado</div><div class="kpi-valor">${pesos(total)}</div></div>
        <div class="kpi"><div class="kpi-titulo">Tallas que más compra</div><div class="kpi-valor" style="font-size:1.2em">${esc(c.tallas.map((t) => t.talla).join(', ') || '—')}</div></div>
      </div>
      <p>${[c.documento && `<strong>Documento:</strong> ${esc(c.documento)}`, c.telefono && `<strong>Tel.:</strong> ${esc(c.telefono)}`, c.email && `<strong>Correo:</strong> ${esc(c.email)}`, c.direccion && `<strong>Dirección:</strong> ${esc(c.direccion)}`].filter(Boolean).join(' · ')}</p>
      ${c.nota ? `<p class="nota">${esc(c.nota)}</p>` : ''}
      <table class="tabla"><thead><tr><th>Fecha</th><th>Factura</th><th>Productos</th><th class="n">Total</th></tr></thead>
      <tbody>${c.compras.map((v) => `<tr class="clic ${v.estado === 'anulada' ? 'anulada' : ''}" data-v="${v.id}"><td>${esc(fechaCorta(v.fecha))}</td><td>${esc((v.prefijo ? v.prefijo + '-' : '') + v.numero)}</td><td>${esc(v.productos || '')}</td><td class="n">${pesos(v.total)}</td></tr>`).join('')
      || '<tr><td colspan="4" class="tenue">Sin compras registradas.</td></tr>'}</tbody></table>`,
    botones: `${esAdmin() && !c.compras.length ? '<span class="izq"><button class="btn btn-texto peligro" data-borrar>Borrar cliente</button></span>' : ''}
      <button class="btn" data-editar>Editar datos</button><button class="btn btn-primario" data-cerrar>Listo</button>`,
  });
  m.el.addEventListener('click', async (e) => {
    const v = e.target.closest('[data-v]'); if (v) abrirFactura(Number(v.dataset.v));
    if (e.target.closest('[data-editar]')) { m.cerrar(); editar(c, alCambiar); }
    if (e.target.closest('[data-borrar]') && (await confirmar(`¿Borrar a ${c.nombre}?`, { si: 'Borrar', peligro: true }))) {
      try { await api('clientes.borrar', { id }); m.cerrar(); alCambiar(); } catch (_) { /* aviso */ }
    }
  });
}
