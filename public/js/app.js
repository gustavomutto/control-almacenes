/* Menú lateral: abrir en el celular y achicar en el computador. */
(function () {
  const barra = document.getElementById('barra');
  if (!barra) return;
  const boton = barra.querySelector('.barra-menu');
  if (boton) {
    boton.addEventListener('click', () => {
      const abierta = barra.classList.toggle('abierta');
      boton.setAttribute('aria-expanded', abierta ? 'true' : 'false');
    });
  }
  const plegar = barra.querySelector('.barra-plegar');
  if (plegar) {
    plegar.addEventListener('click', () => {
      const mini = barra.classList.toggle('mini');
      try {
        localStorage.setItem(barra.dataset.clave || 'menuMini', mini ? '1' : '0');
      } catch (e) {
        /* sin almacenamiento: solo no se recuerda */
      }
    });
  }
})();
