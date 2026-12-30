# Mis finanzas

App personal de ingresos y gastos, instalable en el teléfono (PWA). Es independiente del sistema de
almacenes: no comparte código, base de datos ni proyecto de Railway.

- `servidor.js`: servidor sin dependencias (Node 22.13+), SQLite en la carpeta `DATOS`. Un solo usuario.
- `publico/`: la app. Guarda primero en el teléfono y sincroniza cuando hay internet.
- `npm test`: pruebas. `npm start`: arranca en http://localhost:3000.

## Railway

Servicio con directorio raíz `/finanzas` (usa el `Dockerfile`), un volumen en `/data` y healthcheck `/api/salud`.
**Sin el volumen los datos se pierden en cada despliegue.** Usar una sola réplica.

| Variable | Uso |
|---|---|
| `USUARIO_INICIAL`, `CLAVE_INICIAL` | Solo se leen la primera vez. La app obliga a cambiar la clave al entrar. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Copia diaria en Drive (opcional) |
| `RESEND_API_KEY`, `CORREO_REMITENTE` | Códigos por correo (opcional). Sin dominio propio, Resend solo envía al correo de la cuenta. |

### Google Drive

1. En Google Cloud: crear un proyecto y habilitar **Google Drive API**.
2. Pantalla de consentimiento: tipo externo, permiso `drive.file`, y **publicar la app** (en modo de prueba, el permiso vence a los 7 días).
3. Credenciales: ID de cliente OAuth de tipo **Aplicación web**, con URI de redirección `https://<dominio>/api/drive/volver`.
