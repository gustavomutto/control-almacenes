// Exige sesión iniciada y, opcionalmente, un rol específico.
function requireLogin(rolesPermitidos) {
  return (req, res, next) => {
    const usuario = req.session.usuario;
    if (!usuario) return res.redirect('/login');
    if (rolesPermitidos && !rolesPermitidos.includes(usuario.rol)) {
      // Una dirección guardada de otra sección (por ejemplo /jefa con el usuario de
      // inventario) lleva a la página de inicio de quien entró, en vez de dejarlo sin salida.
      if (req.method === 'GET' && !req.xhr) return res.redirect('/');
      return res.status(403).render('403');
    }
    next();
  };
}

module.exports = { requireLogin };
