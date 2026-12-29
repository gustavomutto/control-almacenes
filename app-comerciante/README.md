# Mis Cobros

Aplicación Android para un comerciante que compra y revende electrodomésticos nuevos o usados, fía
y sale a cobrar por los pueblos. Es para una sola persona, funciona **sin internet** y no necesita
servidor. No comparte datos ni código con el sistema web de este repositorio.

## Qué hace

- **Mercancía**: nuevo o usado, costo (promedio si compra a distintos precios), precio de contado y
  fiado, cantidad y ganancia por artículo.
- **Ventas** de contado o fiadas: cuota inicial, pago semanal, cada 15 días o mensual, sin interés,
  con porcentaje o con valor fijo.
- **Cobros**: la ruta de cada día de cobro (martes y jueves; se cambia en Ajustes), por pueblo.
- **Deuda anterior**: para pasar lo que los clientes ya debían.
- Recibos y estados de cuenta para compartir por WhatsApp.

## Reglas

- Todo en pesos enteros. Las cuotas se redondean a mil hacia arriba y la última lleva la diferencia.
- Las cuotas caen siempre el mismo día de la semana: «cada 15 días» son 14 días y «cada mes» se corre
  al día de cobro más cercano.
- El porcentaje de interés se cobra **una sola vez** sobre lo que queda debiendo después de la inicial.
- Los abonos cubren primero la cuota más vieja.
- La ganancia del mes es de lo vendido, aunque falte cobrar. La deuda anterior no cuenta como venta.
- Nada se borra: clientes y artículos van a la papelera; ventas y pagos se anulan y quedan a la vista.

## Copias de seguridad

Unos segundos después de cada cambio (`lib/respaldo.dart`) se guarda una copia:

1. **Google Drive**: el usuario escoge Drive una vez en el selector de Android y la app conserva
   permiso solo sobre ese archivo. No usa claves de Google. Si falla, reintenta al volver a la app.
2. **Descargas/MisCobros**: una por día, las últimas 30 (Android 10 o más). No se borran al desinstalar.
3. **Dentro de la app**: una por día, las últimas 30.

Además, la copia automática de Android incluye la base de datos. Antes de recuperar una copia, la app
la revisa completa y guarda la información actual.

## Desarrollo

```bash
flutter pub get
flutter test
flutter build apk --release
```

Para pantallazos: `PANTALLAZOS=/ruta flutter test --update-goldens test/pantallas_test.dart`.

**Llave de firma**: `android/key.properties` (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`)
no está en el repositorio. Las rutas son relativas a `android/`. Toda actualización debe firmarse con
la misma llave; con otra, Android obliga a desinstalar y se pierde lo que no esté en una copia. Sube
también `version` en `pubspec.yaml`.
