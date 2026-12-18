// Ajustes del administrador: datos de la tienda, factura, IVA, formas de pago,
// tallas y colores, categorías, usuarios y respaldos.
import { api, estado, recargarConfig } from '../api.js';
import { $, $$, esc, modal, aviso, confirmar, pedirTexto } from '../ui.js';
import { selectorFoto } from '../imagen.js';

export async function montar(cont) {
  const cfg = await recargarConfig();
  const info = await api('sistema.info');
  let logo = cfg.tienda_logo;
  const listaTexto = (l) => l.join(', ');
  cont.innerHTML = `<div class="pagina">
    <div class="cabecera"><div><h1>Ajustes</h1><div class="sub">Versión ${esc(info.version)}</div></div>
      <button class="btn btn-primario" data-guardar>Guardar cambios</button></div>
    <div class="rejilla-2">
      <div class="rejilla">
        <div class="panel"><div class="panel-cab"><h2>Datos de la tienda</h2><span class="nota">Salen en la factura</span></div>
          <div class="panel-cuerpo" style="display:grid;grid-template-columns:150px 1fr;gap:18px">
            <div><div data-logo></div><p class="nota" style="margin-top:6px">Logo</p></div>
            <form class="form" data-f1>
              <label>Nombre<input name="tienda_nombre" value="${esc(cfg.tienda_nombre)}" required></label>
              <div class="fila-2"><label>NIT o cédula<input name="tienda_nit" value="${esc(cfg.tienda_nit)}"></label><label>Teléfono<input name="tienda_telefono" value="${esc(cfg.tienda_telefono)}"></label></div>
              <div class="fila-2"><label>Dirección<input name="tienda_direccion" value="${esc(cfg.tienda_direccion)}"></label><label>Ciudad<input name="tienda_ciudad" value="${esc(cfg.tienda_ciudad)}"></label></div>
              <label>Correo o Instagram<input name="tienda_email" value="${esc(cfg.tienda_email)}"></label>
            </form>
          </div></div>
        <div class="panel"><div class="panel-cab"><h2>Factura</h2></div>
          <div class="panel-cuerpo"><form class="form" data-f2>
            <div class="fila-3">
              <label>Prefijo<input name="factura_prefijo" value="${esc(cfg.factura_prefijo)}"></label>
              <label>Próximo número<input name="factura_consecutivo" type="number" min="1" class="num" value="${cfg.factura_consecutivo}"></label>
              <label>Al imprimir usar<select name="factura_formato"><option value="ticket" ${cfg.factura_formato === 'ticket' ? 'selected' : ''}>Ticket 80 mm</option><option value="carta" ${cfg.factura_formato === 'carta' ? 'selected' : ''}>Hoja carta</option></select></label>
            </div>
            <label class="check"><input type="checkbox" name="factura_fotos" ${cfg.factura_fotos ? 'checked' : ''}> Mostrar la foto de cada prenda en la factura de hoja carta y en el PDF</label>
            <label>Mensaje al pie<textarea name="factura_pie" rows="3">${esc(cfg.factura_pie)}</textarea></label>
            <div class="fila-2">
              <label>IVA (%)<input name="iva_porcentaje" type="number" min="0" max="100" step="0.01" class="num" value="${cfg.iva_porcentaje}"><span class="ayuda">Pon 0 si no eres responsable de IVA.</span></label>
              <label class="check" style="align-self:center"><input type="checkbox" name="iva_incluido" ${cfg.iva_incluido ? 'checked' : ''}> Los precios ya incluyen el IVA</label>
            </div>
            <p class="nota">Este programa hace facturas de control interno (tipo POS). No reemplaza la factura electrónica de la DIAN si tu negocio está obligado a emitirla.</p>
          </form></div></div>
        <div class="panel"><div class="panel-cab"><h2>Vendedores</h2></div>
          <div class="panel-cuerpo"><form class="form" data-f3>
            <label class="check"><input type="checkbox" name="vendedor_cambia_precio" ${cfg.vendedor_cambia_precio ? 'checked' : ''}> Pueden cambiar el precio al vender</label>
            <label class="check"><input type="checkbox" name="vendedor_descuento" ${cfg.vendedor_descuento ? 'checked' : ''}> Pueden dar descuentos</label>
            <label class="check"><input type="checkbox" name="vender_sin_stock" ${cfg.vender_sin_stock ? 'checked' : ''}> Permitir vender aunque el sistema diga que no hay existencias</label>
            <p class="nota">Los vendedores nunca ven costos, ganancias ni reportes.</p>
          </form></div></div>
      </div>
      <div class="rejilla">
        <div class="panel"><div class="panel-cab"><h2>Listas</h2><span class="nota">Separadas por coma</span></div>
          <div class="panel-cuerpo"><form class="form" data-f4>
            <label>Formas de pago<input name="formas_pago" value="${esc(listaTexto(cfg.formas_pago))}"><span class="ayuda">«Efectivo» siempre está; es la que cuenta en el cajón.</span></label>
            <label>Tallas<input name="tallas" value="${esc(listaTexto(cfg.tallas))}"></label>
            <label>Colores<input name="colores" value="${esc(listaTexto(cfg.colores))}"></label>
          </form></div></div>
        <div class="panel"><div class="panel-cab"><h2>Categorías</h2><button class="btn btn-mini" data-nueva-cat>+ Nueva</button></div>
          <div class="panel-cuerpo"><div class="chips" data-cats></div></div></div>
        <div class="panel"><div class="panel-cab"><h2>Usuarios</h2><button class="btn btn-mini" data-nuevo-usuario>+ Nuevo usuario</button></div>
          <div class="tabla-caja"><table class="tabla"><tbody data-usuarios></tbody></table></div></div>
        <div class="panel"><div class="panel-cab"><h2>Respaldos</h2></div>
          <div class="panel-cuerpo form">
            <p class="nota">Todo se guarda en este computador. Cada día el programa guarda una copia automática, pero <strong>haz un respaldo en una memoria USB o en la nube</strong> por si el computador se daña.</p>
            <div class="acciones">
              <button class="btn btn-primario" data-respaldo>💾 Hacer respaldo ahora</button>
              <button class="btn" data-restaurar>Restaurar un respaldo…</button>
              <button class="btn btn-texto" data-carpeta>Abrir carpeta de datos</button>
            </div>
            <p class="nota">Carpeta de datos: <code>${esc(info.datos)}</code></p>
          </div></div>
      </div>
    </div></div>`;

  const selLogo = selectorFoto({ valor: logo, texto: 'Logo', alCambiar: (n) => { logo = n; } });
  selLogo.el.style.aspectRatio = '1';
  $('[data-logo]', cont).appendChild(selLogo.el);

  const pintarCats = () => {
    $('[data-cats]', cont).innerHTML = estado.categorias.map((c) => `<span class="chip" data-cat="${c.id}">${esc(c.nombre)} <span class="tenue">(${c.productos})</span>
      <button class="btn-texto" data-ren="${c.id}" title="Cambiar nombre">✎</button><button class="btn-texto peligro" data-del="${c.id}" title="Borrar">✕</button></span>`).join('');
  };
  pintarCats();

  const pintarUsuarios = async () => {
    const us = await api('usuarios.listar');
    $('[data-usuarios]', cont).innerHTML = us.map((u) => `<tr class="clic" data-u="${u.id}" style="${u.activo ? '' : 'opacity:.5'}">
      <td class="fuerte">${esc(u.nombre)}</td><td>${esc(u.usuario)}</td>
      <td><span class="insignia ${u.rol === 'admin' ? 'acento' : ''}">${u.rol === 'admin' ? 'Administrador' : 'Vendedor'}</span></td>
      <td>${u.activo ? '' : '<span class="insignia rojo">Inactivo</span>'}</td></tr>`).join('');
    $$('[data-u]', cont).forEach((tr) => tr.addEventListener('click', () => usuario(us.find((u) => u.id === Number(tr.dataset.u)), pintarUsuarios)));
  };
  pintarUsuarios();

  cont.addEventListener('click', async (e) => {
    if (e.target.closest('[data-guardar]')) guardar();
    if (e.target.closest('[data-nuevo-usuario]')) usuario(null, pintarUsuarios);
    if (e.target.closest('[data-nueva-cat]')) {
      const n = await pedirTexto('Nombre de la categoría', { titulo: 'Nueva categoría' });
      if (n) { try { estado.categorias = await api('categorias.guardar', { nombre: n }); pintarCats(); } catch (_) { /* aviso */ } }
    }
    const ren = e.target.closest('[data-ren]');
    if (ren) {
      const c = estado.categorias.find((x) => x.id === Number(ren.dataset.ren));
      const n = await pedirTexto('Nuevo nombre', { titulo: 'Cambiar nombre', valor: c.nombre });
      if (n) { try { estado.categorias = await api('categorias.guardar', { id: c.id, nombre: n }); pintarCats(); } catch (_) { /* aviso */ } }
    }
    const del = e.target.closest('[data-del]');
    if (del) {
      const c = estado.categorias.find((x) => x.id === Number(del.dataset.del));
      if (await confirmar(`¿Borrar la categoría «${c.nombre}»?${c.productos ? ` Sus ${c.productos} productos quedarán sin categoría.` : ''}`, { si: 'Borrar', peligro: true })) {
        estado.categorias = await api('categorias.borrar', { id: c.id }); pintarCats();
      }
    }
    if (e.target.closest('[data-respaldo]')) {
      const r = await api('respaldo.crear').catch(() => null);
      if (r && r.guardado) aviso('Respaldo guardado.');
    }
    if (e.target.closest('[data-restaurar]')) await api('respaldo.restaurar').catch(() => null);
    if (e.target.closest('[data-carpeta]')) api('sistema.abrirDatos');
  });

  async function guardar() {
    const datos = { tienda_logo: logo };
    for (const sel of ['[data-f1]', '[data-f2]', '[data-f3]', '[data-f4]']) {
      const f = $(sel, cont);
      if (!f.reportValidity()) return;
      for (const el of f.elements) {
        if (!el.name) continue;
        datos[el.name] = el.type === 'checkbox' ? el.checked : el.value;
      }
    }
    for (const k of ['formas_pago', 'tallas', 'colores']) datos[k] = datos[k].split(',').map((x) => x.trim()).filter(Boolean);
    // El consecutivo solo se manda si cambió (debe ser mayor que la última factura).
    if (Number(datos.factura_consecutivo) === cfg.factura_consecutivo) delete datos.factura_consecutivo;
    try {
      await api('config.guardar', datos);
      await recargarConfig();
      aviso('Ajustes guardados.');
      const marca = $('.marca-txt strong');
      if (marca) marca.textContent = estado.config.tienda_nombre;
    } catch (_) { /* aviso */ }
  }
}

function usuario(u, alGuardar) {
  u = u || { rol: 'vendedor', activo: true };
  const m = modal({
    titulo: u.id ? `Usuario: ${u.nombre}` : 'Nuevo usuario',
    clase: 'modal-chico',
    contenido: `<form class="form" data-f>
      <label>Nombre<input name="nombre" value="${esc(u.nombre || '')}" required autofocus></label>
      <label>Usuario para entrar<input name="usuario" value="${esc(u.usuario || '')}" required autocomplete="off"></label>
      <label>Papel<select name="rol"><option value="vendedor" ${u.rol === 'vendedor' ? 'selected' : ''}>Vendedor (vende, no ve costos)</option><option value="admin" ${u.rol === 'admin' ? 'selected' : ''}>Administrador (ve todo)</option></select></label>
      <label>${u.id ? 'Clave nueva (déjala vacía para no cambiarla)' : 'Clave (4 a 8 números)'}<input name="pin" type="password" class="pin" maxlength="8" ${u.id ? '' : 'required'}></label>
      ${u.id ? `<label class="check"><input type="checkbox" name="activo" ${u.activo ? 'checked' : ''}> Puede entrar al programa</label>` : ''}
    </form>`,
    botones: '<button class="btn" data-cerrar>Cancelar</button><button class="btn btn-primario" data-ok>Guardar</button>',
  });
  const f = $('[data-f]', m.el);
  const ok = async (e) => {
    e && e.preventDefault();
    if (!f.reportValidity()) return;
    try {
      await api('usuarios.guardar', { id: u.id, nombre: f.nombre.value, usuario: f.usuario.value, rol: f.rol.value, pin: f.pin.value, activo: u.id ? f.activo.checked : true });
      aviso('Usuario guardado.'); m.cerrar(); alGuardar();
    } catch (_) { /* aviso */ }
  };
  f.addEventListener('submit', ok);
  $('[data-ok]', m.el).addEventListener('click', ok);
}
