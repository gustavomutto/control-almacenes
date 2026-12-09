/* Campos de clave: botón para ver lo escrito y aviso de mayúsculas activadas. */
(function () {
  document.querySelectorAll('.campo-clave').forEach((campo) => {
    const input = campo.querySelector('input');
    const ver = campo.querySelector('.ver-clave');
    if (ver && input) {
      ver.addEventListener('click', () => {
        const mostrar = input.type === 'password';
        input.type = mostrar ? 'text' : 'password';
        ver.setAttribute('aria-pressed', mostrar ? 'true' : 'false');
        ver.setAttribute('aria-label', mostrar ? 'Ocultar la clave' : 'Mostrar la clave');
        input.focus();
      });
    }
  });
  const aviso = document.querySelector('.mayus');
  if (aviso) {
    const revisar = (e) => {
      if (e.getModifierState) aviso.classList.toggle('si', e.getModifierState('CapsLock'));
    };
    document.querySelectorAll('.campo-clave input').forEach((i) => {
      i.addEventListener('keydown', revisar);
      i.addEventListener('keyup', revisar);
    });
  }
  // Copiar el link de la clave nueva.
  document.querySelectorAll('[data-copiar]').forEach((b) => {
    b.addEventListener('click', async () => {
      const campo = document.getElementById(b.dataset.copiar);
      if (!campo) return;
      campo.select();
      let ok = false;
      try {
        await navigator.clipboard.writeText(campo.value);
        ok = true;
      } catch (e) {
        try {
          ok = document.execCommand('copy');
        } catch (e2) {
          ok = false;
        }
      }
      const antes = b.textContent;
      b.textContent = ok ? 'Copiado' : 'Cópialo a mano';
      setTimeout(() => (b.textContent = antes), 1800);
    });
  });
})();
