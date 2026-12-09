/* Envío de correos.
   Railway no deja enviar por SMTP en los planes Free, Trial y Hobby, así que el correo sale
   por la API web de Brevo (gratis hasta 300 correos al día).
   Variables del servicio:
     BREVO_API_KEY     la llave de la API de Brevo (sin ella no se envía nada; todo lo demás
                       sigue funcionando y las solicitudes se ven en «Almacenes y usuarios»)
     CORREO_ADMIN      a dónde llegan las solicitudes (por defecto mutto546@gmail.com)
     CORREO_REMITENTE  desde qué correo salen (por defecto el mismo CORREO_ADMIN; tiene que
                       estar verificado como remitente en Brevo) */

const CORREO_ADMIN = (process.env.CORREO_ADMIN || 'mutto546@gmail.com').trim();
const REMITENTE = (process.env.CORREO_REMITENTE || CORREO_ADMIN).trim();
const NOMBRE_REMITENTE = process.env.CORREO_NOMBRE || 'Control de almacenes';

function configurado() {
  return Boolean(process.env.BREVO_API_KEY);
}

async function enviar({ para, asunto, html, texto }) {
  if (!configurado()) {
    console.log(`[correo] Sin BREVO_API_KEY: no se envió «${asunto}» a ${para}.`);
    return { enviado: false, motivo: 'sin-configurar' };
  }
  const control = new AbortController();
  const reloj = setTimeout(() => control.abort(), 10000);
  try {
    const r = await fetch(process.env.BREVO_API_URL || 'https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': process.env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: { name: NOMBRE_REMITENTE, email: REMITENTE },
        to: [{ email: para }],
        subject: asunto,
        htmlContent: html,
        textContent: texto,
      }),
      signal: control.signal,
    });
    if (!r.ok) {
      const detalle = (await r.text()).slice(0, 300);
      console.error(`[correo] Brevo respondió ${r.status}: ${detalle}`);
      return { enviado: false, motivo: 'error-' + r.status };
    }
    return { enviado: true };
  } catch (err) {
    console.error('[correo] No se pudo enviar:', err.message);
    return { enviado: false, motivo: 'sin-conexion' };
  } finally {
    clearTimeout(reloj);
  }
}

const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Plantilla sencilla que se ve bien en Gmail del celular y del computador.
function plantilla({ titulo, parrafos, boton, pie }) {
  const cuerpo = parrafos.map((p) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.5;color:#1f2937">${p}</p>`).join('');
  const btn = boton
    ? `<p style="margin:22px 0"><a href="${esc(boton.url)}" style="display:inline-block;background:#1D4E89;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:8px;font-size:15px">${esc(boton.texto)}</a></p>
       <p style="margin:0 0 12px;font-size:12px;color:#6b7280">Si el botón no abre, copia esta dirección: <br><span style="word-break:break-all">${esc(boton.url)}</span></p>`
    : '';
  return `<!doctype html><html><body style="margin:0;background:#f1f4f7;padding:24px 12px;font-family:Segoe UI,Arial,sans-serif">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px 26px;border:1px solid #e2e8f0">
    <div style="font-weight:800;font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:#1D4E89;margin-bottom:10px">Control de almacenes</div>
    <h1 style="margin:0 0 16px;font-size:21px;color:#0f172a">${esc(titulo)}</h1>
    ${cuerpo}${btn}
    ${pie ? `<p style="margin:18px 0 0;font-size:12px;color:#6b7280">${pie}</p>` : ''}
  </div></body></html>`;
}

module.exports = { enviar, plantilla, esc, configurado, CORREO_ADMIN };
