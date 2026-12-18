// Caja: apertura con base, gastos/ingresos/retiros, cuadre por forma de pago y
// cierre contando billetes y monedas.
import { api, esAdmin } from '../api.js';
import { $, $$, esc, pesos, modal, aviso, confirmar, leerPesos, prepararCamposPesos, fechaCorta, hora, hoy, sumarDias } from '../ui.js';
import { imprimirCierre } from '../imprimir.js';

// Ventana para abrir la caja; devuelve true si quedó abierta.
export function pedirApertura() {
  return new Promise((resolve) => {
    const m = modal({
      titulo: 'Abrir caja',
      clase: 'modal-chico',
      contenido: `<form class="form" data-f>
        <p class="nota">La caja está cerrada. Escribe con cuánto efectivo empieza el día (la base para dar cambio).</p>
        <label>Base en efectivo<input data-pesos name="base" value="0" autofocus></label></form>`,
      botones: '<button class="btn" data-cerrar>Cancelar</button><button class="btn btn-primario" data-ok>Abrir caja</button>',
      alCerrar: (v) => resolve(v === true),
    });
    prepararCamposPesos(m.el);
    const ok = async (e) => {
      e && e.preventDefault();
      try { await api('caja.abrir', { base: leerPesos($('[name=base]', m.el).value) }); aviso('Caja abierta.'); m.cerrar(true); } catch (_) { /* aviso */ }
    };
    $('[data-f]', m.el).addEventListener('submit', ok);
    $('[data-ok]', m.el).addEventListener('click', ok);
  });
}

export async function montar(cont) {
  let est = null;

  async function cargar() {
    est = await api('caja.estado');
    if (!est.abierta) pintarCerrada(); else pintarAbierta();
  }

  function pintarCerrada() {
    cont.innerHTML = `<div class="pagina">
      <div class="cabecera"><div><h1>Caja</h1><div class="sub">La caja está cerrada</div></div></div>
      <div class="rejilla-2">
        <div class="panel"><div class="panel-cuerpo form">
          <h2>Abrir caja</h2>
          <p class="nota">Cuenta el efectivo con el que empiezas (la base para dar cambio) y escríbelo aquí.</p>
          <label>Base en efectivo<input data-pesos data-base value="0"></label>
          <button class="btn btn-primario btn-grande" data-abrir>Abrir caja</button>
        </div></div>
        ${esAdmin() ? '<div class="panel" data-historial></div>' : ''}
      </div></div>`;
    prepararCamposPesos(cont);
    $('[data-abrir]', cont).addEventListener('click', async () => {
      try { await api('caja.abrir', { base: leerPesos($('[data-base]', cont).value) }); aviso('Caja abierta.'); cargar(); } catch (_) { /* aviso */ }
    });
    if (esAdmin()) historial($('[data-historial]', cont));
  }

  function pintarAbierta() {
    const r = est.resumen;
    const c = r.caja;
    const den = est.denominaciones;
    cont.innerHTML = `<div class="pagina">
      <div class="cabecera">
        <div><h1>Caja abierta</h1><div class="sub">Desde ${esc(fechaCorta(c.apertura))} · abrió ${esc(c.abrio || '')}</div></div>
        <div class="acciones"><button class="btn" data-imprimir>Imprimir estado</button></div>
      </div>
      <div class="kpis">
        <div class="kpi destacado"><div class="kpi-titulo">Efectivo que debe haber</div><div class="kpi-valor">${pesos(r.efectivoEsperado)}</div><div class="kpi-sub">base + efectivo − gastos − retiros</div></div>
        <div class="kpi"><div class="kpi-titulo">Total vendido</div><div class="kpi-valor">${pesos(r.ventas.total)}</div><div class="kpi-sub">${r.ventas.n} facturas${r.anuladas.n ? ` · ${r.anuladas.n} anuladas` : ''}</div></div>
        ${r.porForma.map((f) => `<div class="kpi"><div class="kpi-titulo">${esc(f.forma)}</div><div class="kpi-valor">${pesos(f.valor)}</div><div class="kpi-sub">${f.n} facturas</div></div>`).join('')}
        ${r.devoluciones.total ? `<div class="kpi"><div class="kpi-titulo">Devoluciones</div><div class="kpi-valor rojo">− ${pesos(r.devoluciones.total)}</div></div>` : ''}
      </div>
      <div class="rejilla-2">
        <div class="rejilla">
          <div class="panel">
            <div class="panel-cab"><h2>Efectivo en el cajón</h2></div>
            <div class="panel-cuerpo">
              <table class="desglose">
                <tr><td>Base de apertura</td><td class="n">${pesos(c.base)}</td></tr>
                <tr><td>+ Ventas en efectivo</td><td class="n">${pesos(r.ventasEfectivo)}</td></tr>
                <tr><td>+ Ingresos</td><td class="n">${pesos(r.ingresos)}</td></tr>
                <tr><td>− Gastos</td><td class="n">${pesos(r.gastos)}</td></tr>
                <tr><td>− Retiros</td><td class="n">${pesos(r.retiros)}</td></tr>
                ${r.devoluciones.efectivo ? `<tr><td>− Devoluciones en efectivo</td><td class="n">${pesos(r.devoluciones.efectivo)}</td></tr>` : ''}
                <tr class="total"><td>Debe haber</td><td class="n">${pesos(r.efectivoEsperado)}</td></tr>
              </table>
            </div>
          </div>
          <div class="panel">
            <div class="panel-cab"><h2>Gastos, ingresos y retiros</h2></div>
            <div class="panel-cuerpo">
              <form class="form" data-mov>
                <div class="chips">
                  <label class="chip activo"><input type="radio" name="tipo" value="gasto" checked hidden> Gasto</label>
                  <label class="chip"><input type="radio" name="tipo" value="ingreso" hidden> Ingreso</label>
                  <label class="chip"><input type="radio" name="tipo" value="retiro" hidden> Retiro</label>
                </div>
                <div style="display:grid;grid-template-columns:1fr 150px auto;gap:8px">
                  <input name="concepto" placeholder="Concepto (ej.: bolsas, domicilio, almuerzo)" required>
                  <input name="valor" data-pesos placeholder="Valor" required>
                  <button class="btn btn-primario">Anotar</button>
                </div>
              </form>
              <div class="espacio"></div>
              ${r.movimientos.length ? `<table class="tabla"><tbody>${r.movimientos.map((mv) => `<tr>
                <td>${hora(mv.fecha)}</td>
                <td><span class="insignia ${mv.tipo === 'ingreso' ? 'verde' : mv.tipo === 'gasto' ? 'rojo' : 'ambar'}">${mv.tipo}</span></td>
                <td>${esc(mv.concepto)}<br><small class="tenue">${esc(mv.usuario || '')}</small></td>
                <td class="n fuerte">${mv.tipo === 'ingreso' ? '+' : '−'} ${pesos(mv.valor)}</td>
                <td><button class="btn-icono" data-borrar="${mv.id}" title="Borrar">🗑</button></td></tr>`).join('')}</tbody></table>`
    : '<p class="nota">Todavía no hay movimientos en esta caja.</p>'}
            </div>
          </div>
        </div>
        <div class="panel">
          <div class="panel-cab"><h2>Cerrar caja: contar el efectivo</h2></div>
          <div class="panel-cuerpo form">
            <p class="nota">Escribe cuántos billetes y monedas hay de cada uno. El sistema suma y te dice si cuadra.</p>
            <div class="conteo">
              <div>
                <div class="seccion-titulo">Billetes</div>
                ${den.billetes.map((d) => `<div class="conteo-fila"><span>${pesos(d)}</span><input type="number" min="0" data-den="billetes_${d}" data-valor="${d}" placeholder="0"><span class="n" data-sub="billetes_${d}">—</span></div>`).join('')}
              </div>
              <div>
                <div class="seccion-titulo">Monedas</div>
                ${den.monedas.map((d) => `<div class="conteo-fila"><span>${pesos(d)}</span><input type="number" min="0" data-den="monedas_${d}" data-valor="${d}" placeholder="0"><span class="n" data-sub="monedas_${d}">—</span></div>`).join('')}
              </div>
            </div>
            <div class="diferencia" data-dif></div>
            <label>Nota del cierre (opcional)<input data-nota placeholder="Ej.: faltante por cambio mal dado"></label>
            <button class="btn btn-primario btn-grande" data-cerrar-caja>Cerrar caja e imprimir</button>
          </div>
        </div>
      </div>
    </div>`;
    prepararCamposPesos(cont);
    const recontar = () => {
      let total = 0;
      $$('[data-den]', cont).forEach((i) => {
        const n = Math.max(parseInt(i.value, 10) || 0, 0);
        total += n * Number(i.dataset.valor);
        $(`[data-sub="${i.dataset.den}"]`, cont).textContent = n ? pesos(n * Number(i.dataset.valor)) : '—';
      });
      const dif = total - r.efectivoEsperado;
      const d = $('[data-dif]', cont);
      d.style.background = dif === 0 ? 'var(--verde-claro)' : dif > 0 ? 'var(--ambar-claro)' : 'var(--rojo-claro)';
      d.style.color = dif === 0 ? 'var(--verde)' : dif > 0 ? 'var(--ambar)' : 'var(--rojo)';
      d.innerHTML = `Contado ${pesos(total)} · debe haber ${pesos(r.efectivoEsperado)}<div>${dif === 0 ? '✔ Cuadra exacto' : dif > 0 ? `Sobran ${pesos(dif)}` : `Faltan ${pesos(-dif)}`}</div>`;
      return total;
    };
    recontar();
    $('.conteo', cont).addEventListener('input', recontar);
    $$('.chips input[name=tipo]', cont).forEach((i) => i.addEventListener('change', () => {
      $$('.chips label', cont).forEach((l) => l.classList.toggle('activo', l.querySelector('input').checked));
    }));
    $('[data-mov]', cont).addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      try {
        est = await api('caja.movimiento', { tipo: f.tipo.value, concepto: f.concepto.value, valor: leerPesos(f.valor.value) });
        aviso('Anotado.');
        pintarAbierta();
      } catch (_) { /* aviso */ }
    });
    cont.querySelectorAll('[data-borrar]').forEach((b) => b.addEventListener('click', async () => {
      if (!(await confirmar('¿Borrar este movimiento de caja?', { si: 'Borrar', peligro: true }))) return;
      try { est = await api('caja.borrarMovimiento', { id: Number(b.dataset.borrar) }); pintarAbierta(); } catch (_) { /* aviso */ }
    }));
    $('[data-imprimir]', cont).addEventListener('click', () => imprimirCierre(r).catch(() => {}));
    $('[data-cerrar-caja]', cont).addEventListener('click', async () => {
      const contado = recontar();
      const dif = contado - r.efectivoEsperado;
      const msg = contado === 0
        ? '¿Cerrar la caja sin contar el efectivo? Quedará como si no hubiera nada en el cajón.'
        : `Contado: ${pesos(contado)}. ${dif === 0 ? 'Cuadra exacto.' : dif > 0 ? `Sobran ${pesos(dif)}.` : `Faltan ${pesos(-dif)}.`} ¿Cerrar la caja?`;
      if (!(await confirmar(msg, { titulo: 'Cerrar caja', si: 'Cerrar caja' }))) return;
      const conteo = {};
      $$('[data-den]', cont).forEach((i) => { conteo[i.dataset.den] = parseInt(i.value, 10) || 0; });
      try {
        const cierre = await api('caja.cerrar', { conteo, nota: $('[data-nota]', cont).value });
        aviso('Caja cerrada.');
        await imprimirCierre(cierre).catch(() => {});
        cargar();
      } catch (_) { /* aviso */ }
    });
  }

  async function historial(el) {
    let desde = sumarDias(hoy(), -30);
    let hasta = hoy();
    const pintar = async () => {
      const filas = await api('caja.historial', { desde, hasta });
      el.innerHTML = `<div class="panel-cab"><h2>Cierres anteriores</h2>
        <div class="acciones"><input type="date" data-d value="${desde}" style="width:auto"><input type="date" data-h value="${hasta}" style="width:auto"></div></div>
        <div class="tabla-caja" style="max-height:520px"><table class="tabla">
          <thead><tr><th>#</th><th>Apertura</th><th class="n">Vendido</th><th class="n">Debía haber</th><th class="n">Contado</th><th class="n">Diferencia</th></tr></thead>
          <tbody>${filas.map((f) => `<tr class="clic" data-caja="${f.id}">
            <td>${f.id}</td><td>${esc(fechaCorta(f.apertura))}<br><small class="tenue">${esc(f.abrio || '')}${f.estado === 'abierta' ? ' · abierta' : ''}</small></td>
            <td class="n">${pesos(f.vendido)}<br><small class="tenue">${f.facturas} fact.</small></td>
            <td class="n">${f.efectivo_esperado == null ? '—' : pesos(f.efectivo_esperado)}</td>
            <td class="n">${f.efectivo_contado == null ? '—' : pesos(f.efectivo_contado)}</td>
            <td class="n fuerte ${f.diferencia < 0 ? 'rojo' : f.diferencia > 0 ? 'ambar' : 'verde'}">${f.diferencia == null ? '—' : f.diferencia === 0 ? '✔' : (f.diferencia > 0 ? '+' : '−') + ' ' + pesos(Math.abs(f.diferencia))}</td>
          </tr>`).join('') || '<tr><td colspan="6" class="tenue">No hay cierres en esas fechas.</td></tr>'}</tbody>
        </table></div>`;
      $('[data-d]', el).addEventListener('change', (e) => { desde = e.target.value; pintar(); });
      $('[data-h]', el).addEventListener('change', (e) => { hasta = e.target.value; pintar(); });
      el.querySelectorAll('[data-caja]').forEach((tr) => tr.addEventListener('click', async () => {
        const r = await api('caja.obtener', { id: Number(tr.dataset.caja) });
        const m = modal({
          titulo: `Caja #${r.caja.id}`,
          contenido: `<div class="vista-factura" data-v></div>`,
          botones: '<button class="btn" data-pdf>Guardar PDF</button><button class="btn btn-primario" data-imp>Imprimir</button>',
        });
        const { cierreHTML } = await import('../imprimir.js');
        $('[data-v]', m.el).innerHTML = cierreHTML(r);
        $('[data-imp]', m.el).addEventListener('click', () => imprimirCierre(r).catch(() => {}));
        $('[data-pdf]', m.el).addEventListener('click', () => imprimirCierre(r, { pdf: true }).catch(() => {}));
      }));
    };
    pintar();
  }

  await cargar();
}
