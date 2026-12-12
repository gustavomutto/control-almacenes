/* Facturación rápida: un botón carga de una vez los productos que trae configurados.
   Los botones los arma cada almacén en /almacen/rapidos. */
(function () {
  const A = window.APP;
  const barra = document.getElementById('barraRapidos');
  if (!A || !barra || !window.POS) return;

  const botones = A.rapidos || [];
  const aviso = document.getElementById('rapidosAviso');
  const nfCant = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 2 });

  let borrarAviso = null;
  function avisar(texto, malo) {
    if (!aviso) return;
    aviso.textContent = texto;
    aviso.classList.toggle('malo', Boolean(malo));
    clearTimeout(borrarAviso);
    borrarAviso = setTimeout(() => (aviso.textContent = ''), 3500);
  }

  function usar(id) {
    const boton = botones.find((b) => b.id === Number(id));
    if (!boton) return;

    const puestos = [];
    const perdidos = [];
    for (const it of boton.items) {
      const p = window.POS.agregar(it.producto_id, it.cantidad);
      if (p) puestos.push((Number(it.cantidad) > 0 ? nfCant.format(it.cantidad) + ' × ' : '') + p.nombre);
      else perdidos.push(it.producto_id);
    }

    const elemento = barra.querySelector('[data-rapido="' + boton.id + '"]');
    if (elemento) {
      elemento.classList.add('usado');
      setTimeout(() => elemento.classList.remove('usado'), 400);
    }

    if (puestos.length === 0) {
      avisar('Ese botón quedó sin productos: revísalo en Configurar.', true);
    } else if (perdidos.length) {
      avisar('Agregado ' + puestos.join(', ') + ' (algún producto ya no está en el catálogo).', true);
    } else {
      avisar('Agregado ' + puestos.join(', ') + '.');
    }
    // Si el botón trae productos en 0, el cursor queda en la primera cantidad por escribir.
    if (boton.items.some((it) => !(Number(it.cantidad) > 0))) setTimeout(() => window.POS.enfocarCero && window.POS.enfocarCero(), 0);
  }

  barra.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rapido]');
    if (b) usar(b.dataset.rapido);
  });

  // Alt + 1..9 para los primeros nueve botones, sin soltar el teclado.
  document.addEventListener('keydown', (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    const n = Number(e.key);
    if (!n || n < 1 || n > 9 || !botones[n - 1]) return;
    e.preventDefault();
    usar(botones[n - 1].id);
    window.POS.enfocarBuscador();
  });
})();
