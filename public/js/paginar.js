/* Historiales por páginas.
   Toda tabla con data-paginar muestra 30 filas por página, con botones para moverse y un
   selector para ver 30, 50, 100 o todas. Las filas con la clase "fija" (por ejemplo el saldo
   inicial y final del kardex) se ven siempre. Al imprimir salen todas las filas.
   La página en la que ibas se recuerda: si abres una factura y vuelves, sigues en la misma. */
(function () {
  const TAMANOS = [30, 50, 100, 0]; // 0 = todas
  const POR_DEFECTO = 30;

  function guardado(clave) {
    try {
      return JSON.parse(sessionStorage.getItem(clave) || 'null');
    } catch (e) {
      return null;
    }
  }
  function guardar(clave, valor) {
    try {
      sessionStorage.setItem(clave, JSON.stringify(valor));
    } catch (e) {
      /* sin almacenamiento: no pasa nada, solo no se recuerda la página */
    }
  }

  function boton(texto, pagina, opciones) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'pag-btn' + (opciones && opciones.actual ? ' actual' : '');
    b.textContent = texto;
    if (opciones && opciones.titulo) b.title = opciones.titulo;
    if (opciones && opciones.actual) b.setAttribute('aria-current', 'page');
    if (pagina == null) b.disabled = true;
    else b.dataset.pagina = pagina;
    return b;
  }

  // Qué números mostrar: la primera, la última y dos a cada lado de la actual.
  function numeros(actual, total) {
    const lista = [];
    for (let p = 1; p <= total; p++) {
      if (p === 1 || p === total || Math.abs(p - actual) <= 2) lista.push(p);
      else if (lista[lista.length - 1] !== '…') lista.push('…');
    }
    return lista;
  }

  function preparar(tabla, indice) {
    const cuerpo = tabla.tBodies[0];
    if (!cuerpo) return;
    const filas = [...cuerpo.rows].filter((f) => !f.classList.contains('fija') && !f.querySelector('td.vacio'));
    const tamanoInicial = Number(tabla.dataset.paginar) || POR_DEFECTO;
    if (filas.length <= tamanoInicial) return;

    const clave = 'pag:' + location.pathname + location.search + '#' + indice;
    const previo = guardado(clave) || {};
    let tamano = TAMANOS.includes(previo.tamano) ? previo.tamano : tamanoInicial;
    let pagina = Number(previo.pagina) || 1;

    const barra = document.createElement('nav');
    barra.className = 'paginas';
    barra.setAttribute('aria-label', 'Páginas');
    // Si la tabla está dentro de un contenedor con scroll, la barra va después del contenedor.
    const ancla = tabla.parentElement && tabla.parentElement.classList.contains('tabla-scroll-x') ? tabla.parentElement : tabla;
    ancla.insertAdjacentElement('afterend', barra);

    function totalPaginas() {
      return tamano ? Math.max(1, Math.ceil(filas.length / tamano)) : 1;
    }

    function pintar(desplazar) {
      const total = totalPaginas();
      pagina = Math.min(Math.max(1, pagina), total);
      const desde = tamano ? (pagina - 1) * tamano : 0;
      const hasta = tamano ? desde + tamano : filas.length;
      filas.forEach((f, i) => f.classList.toggle('pag-oculta', i < desde || i >= hasta));
      guardar(clave, { pagina, tamano });

      barra.innerHTML = '';
      const info = document.createElement('span');
      info.className = 'pag-info';
      info.textContent = `${desde + 1}–${Math.min(hasta, filas.length)} de ${filas.length}`;
      barra.appendChild(info);

      const botones = document.createElement('span');
      botones.className = 'pag-botones';
      if (total > 1) {
        botones.appendChild(boton('‹ Anterior', pagina > 1 ? pagina - 1 : null, { titulo: 'Página anterior' }));
        numeros(pagina, total).forEach((n) => {
          if (n === '…') {
            const s = document.createElement('span');
            s.className = 'pag-puntos';
            s.textContent = '…';
            botones.appendChild(s);
          } else botones.appendChild(boton(String(n), n, { actual: n === pagina, titulo: 'Página ' + n }));
        });
        botones.appendChild(boton('Siguiente ›', pagina < total ? pagina + 1 : null, { titulo: 'Página siguiente' }));
      }
      barra.appendChild(botones);

      const elegir = document.createElement('label');
      elegir.className = 'pag-tamano';
      elegir.append('Ver ');
      const sel = document.createElement('select');
      TAMANOS.forEach((t) => {
        const o = document.createElement('option');
        o.value = t;
        o.textContent = t ? t + ' por página' : 'todas';
        if (t === tamano) o.selected = true;
        sel.appendChild(o);
      });
      elegir.appendChild(sel);
      barra.appendChild(elegir);

      if (desplazar) {
        const arriba = tabla.getBoundingClientRect().top;
        if (arriba < 0 || arriba > window.innerHeight * 0.6) tabla.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }
    }

    barra.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-pagina]');
      if (!b) return;
      pagina = Number(b.dataset.pagina);
      pintar(true);
    });
    barra.addEventListener('change', (e) => {
      if (e.target.tagName !== 'SELECT') return;
      tamano = Number(e.target.value);
      pagina = 1;
      pintar(true);
    });
    pintar(false);
  }

  function iniciar() {
    document.querySelectorAll('table[data-paginar]').forEach(preparar);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
