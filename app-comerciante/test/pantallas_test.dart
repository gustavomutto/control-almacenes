import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:material_ui/material_ui.dart';
import 'package:mis_cobros/base.dart';
import 'package:mis_cobros/main.dart';
import 'package:mis_cobros/respaldo.dart';
import 'package:mis_cobros/ui/comun.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

import 'ayuda.dart';

/// Recorre la app como lo haría el comerciante. Con PANTALLAZOS=carpeta guarda
/// además una imagen de cada paso.
final _fotos = Platform.environment['PANTALLAZOS'];

Future<void> _fuentes() async {
  final raiz = Platform.environment['FLUTTER_ROOT'];
  if (raiz == null) return;
  final d = '$raiz/bin/cache/artifacts/material_fonts';
  for (final (familia, archivos) in [
    ('Roboto', ['Roboto-Regular.ttf', 'Roboto-Medium.ttf', 'Roboto-Bold.ttf']),
    ('MaterialIcons', ['MaterialIcons-Regular.otf']),
  ]) {
    final l = FontLoader(familia);
    for (final a in archivos) {
      l.addFont(File('$d/$a').readAsBytes().then((b) => ByteData.sublistView(b)));
    }
    await l.load();
  }
}

void main() {
  sqfliteFfiInit();
  setUpAll(() async {
    await initializeDateFormatting('es');
    await _fuentes();
    reloj = () => DateTime(2026, 12, 29, 9);
  });

  Future<Base> abrir(WidgetTester t, {bool datos = true, double letra = 1}) async {
    t.view.physicalSize = const Size(1080, 2280);
    t.view.devicePixelRatio = 3;
    t.platformDispatcher.textScaleFactorTestValue = letra;
    addTearDown(t.view.reset);
    addTearDown(t.platformDispatcher.clearAllTestValues);
    final b = (await t.runAsync(() async {
      final b = await baseDePrueba();
      if (datos) await sembrar(b, hoy);
      return b;
    }))!;
    final r = Respaldo(b, Directory.systemTemp, TelefonoFalso());
    await t.pumpWidget(MisCobros(b, r));
    await t.pumpAndSettle();
    addTearDown(b.db.close);
    addTearDown(r.dispose);
    return b;
  }

  Future<void> foto(WidgetTester t, String n) async {
    final e = t.takeException();
    expect(e, isNull, reason: '$n: ${e is FlutterError ? e.toStringDeep() : e}');
    if (_fotos != null) {
      await expectLater(find.byType(MaterialApp), matchesGoldenFile('$_fotos/$n.png'));
    }
  }

  /// Los cambios programan una copia: se deja vencer ese reloj antes de salir.
  Future<void> cerrar(WidgetTester t) async {
    await t.pumpWidget(const SizedBox());
    await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 10)));
    await t.pump(const Duration(seconds: 10));
    await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 50)));
  }

  testWidgets('primera vez, sin datos', (t) async {
    await abrir(t, datos: false);
    expect(find.text('¿Ya usabas la aplicación?'), findsOneWidget);
    await foto(t, '00-vacia');
    for (final x in ['Cobros', 'Clientes', 'Mercancía', 'Más']) {
      await t.tap(find.text(x).last);
      await t.pumpAndSettle();
      expect(t.takeException(), isNull);
    }
    await cerrar(t);
  });

  testWidgets('cobrar en la ruta de hoy', (t) async {
    final b = await abrir(t);
    expect(find.text('Hoy es día de cobro'), findsOneWidget);
    await foto(t, '01-inicio');
    await t.tap(find.text('Cobros'));
    await t.pumpAndSettle();
    expect(find.text('Carmen Ruiz'), findsOneWidget);
    expect(find.text('Pedro Díaz'), findsNothing); // es de los jueves
    await foto(t, '02-cobros');
    await t.tap(find.text('Cobrar').first);
    await t.pumpAndSettle();
    await foto(t, '03-abono');
    final antes = (await b.resumen(hoy)).porCobrar;
    await t.enterText(find.widgetWithText(TextField, '¿Cuánto te pagó?'), '50000');
    await t.tap(find.text('Guardar pago'));
    await t.pumpAndSettle();
    expect(find.textContaining('Pago guardado'), findsOneWidget);
    expect((await b.resumen(hoy)).porCobrar, antes - 50000);
    await cerrar(t);
  });

  testWidgets('vender fiado', (t) async {
    final b = await abrir(t);
    await t.tap(find.text('Vender'));
    await t.pumpAndSettle();
    await t.tap(find.text('Fiado'));
    await t.pumpAndSettle();
    await t.tap(find.text('Escoger cliente'));
    await t.pumpAndSettle();
    await t.enterText(find.byType(TextField), 'perez');
    await t.pumpAndSettle();
    await t.tap(find.text('Marta Pérez'));
    await t.pumpAndSettle();
    await t.tap(find.text('Agregar artículo'));
    await t.pumpAndSettle();
    await t.tap(find.text('Televisor 43" Samsung'));
    await t.pumpAndSettle();
    await t.enterText(find.widgetWithText(TextField, 'Cuota inicial (si dio algo)'), '100000');
    await t.pumpAndSettle();
    await foto(t, '04-vender');
    await t.drag(find.byType(ListView), const Offset(0, -500));
    await t.pumpAndSettle();
    await t.tap(find.text('Porcentaje'));
    await t.pumpAndSettle();
    await t.enterText(find.widgetWithText(TextField, 'Porcentaje, una sola vez (%)'), '10');
    await t.pumpAndSettle();
    await t.drag(find.byType(ListView), const Offset(0, -700));
    await t.pumpAndSettle();
    await foto(t, '05-vender-cuotas');
    await t.tap(find.textContaining('Guardar venta'));
    await t.pumpAndSettle();
    final v = (await b.ventas()).first;
    expect((v.cliente, v.total, v.saldo), ('Marta Pérez', 1040000 + 94000, 1034000));
    await t.pump(const Duration(seconds: 10));
    await t.pumpAndSettle();
    await foto(t, '06-venta');
    await cerrar(t);
  });

  for (final (letra, sufijo) in [(1.0, ''), (1.6, '-letra-grande')]) {
    testWidgets('todas las pantallas caben, letra $letra', (t) async {
      await abrir(t, letra: letra);
      Future<void> volver() async {
        await t.tap(find.byType(BackButton).last);
        await t.pumpAndSettle();
      }

      Future<void> tocar(Finder f) async {
        await t.tap(f);
        await t.pumpAndSettle();
      }

      await foto(t, '10-inicio$sufijo');
      await tocar(find.text('Cobros'));
      await foto(t, '11-cobros$sufijo');
      await tocar(find.text('Clientes'));
      await foto(t, '12-clientes$sufijo');
      await tocar(find.text('Carmen Ruiz'));
      await foto(t, '13-cliente$sufijo');
      await tocar(find.byTooltip('Editar'));
      await foto(t, '14-form-cliente$sufijo');
      await volver();
      await volver();
      await tocar(find.text('Mercancía').last);
      await foto(t, '15-mercancia$sufijo');
      final tele = find.text('Televisor 43" Samsung');
      await t.scrollUntilVisible(tele, 200, scrollable: find.byType(Scrollable).last);
      await tocar(tele);
      await foto(t, '16-articulo$sufijo');
      await tocar(find.byTooltip('Editar'));
      await foto(t, '17-form-articulo$sufijo');
      await volver();
      await volver();
      await tocar(find.text('Más'));
      await tocar(find.text('Copia de seguridad'));
      await foto(t, '18-copia$sufijo');
      await volver();
      await tocar(find.text('Historial de ventas'));
      await foto(t, '19-ventas$sufijo');
      await volver();
      await tocar(find.text('Ajustes'));
      await foto(t, '20-ajustes$sufijo');
      await cerrar(t);
    });
  }
}
