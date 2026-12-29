import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:mis_cobros/base.dart';
import 'package:mis_cobros/logica.dart';
import 'package:mis_cobros/respaldo.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

import 'ayuda.dart';

void main() {
  sqfliteFfiInit();

  group('Fechas y cuotas', () {
    final martes = DateTime(2026, 12, 29), jueves = DateTime(2026, 12, 31);
    const dias = [2, 4];

    test('próximo día de cobro', () {
      expect(proximoDiaCobro(martes, dias), martes);
      expect(proximoDiaCobro(DateTime(2026, 12, 30), dias), jueves);
      expect(proximoDiaCobro(DateTime(2027, 1, 1), dias), DateTime(2027, 1, 5));
    });

    test('la primera cuota sugerida cae en el mismo día de la visita', () {
      expect(primeraCuotaSugerida(martes, Frecuencia.semanal, dias), DateTime(2027, 1, 5));
      expect(primeraCuotaSugerida(jueves, Frecuencia.semanal, dias), DateTime(2027, 1, 7));
      expect(primeraCuotaSugerida(jueves, Frecuencia.quincenal, dias), DateTime(2027, 1, 14));
    });

    test('todas las cuotas caen el mismo día de la semana y en orden', () {
      for (final f in Frecuencia.values) {
        for (var i = 1; i < 36; i++) {
          final a = fechaCuota(martes, f, i - 1), b = fechaCuota(martes, f, i);
          expect(b.weekday, DateTime.tuesday);
          expect(b.isAfter(a), isTrue);
          if (f == Frecuencia.mensual) {
            expect(b.difference(sumarMeses(martes, i)).inDays.abs(), lessThanOrEqualTo(3));
          }
        }
      }
    });

    test('fin de mes no se pasa al mes siguiente', () {
      expect(sumarMeses(DateTime(2027, 1, 31), 1), DateTime(2027, 2, 28));
    });

    test('las cuotas siempre suman exactamente la deuda', () {
      for (final (s, n) in [(650000, 12), (1, 1), (8500, 10), (999999, 7), (123456, 1), (1000000, 3)]) {
        final p = planCuotas(s, n, martes, Frecuencia.semanal);
        expect(p.fold(0, (t, c) => t + c.valor), s);
        expect(p.every((c) => c.valor > 0), isTrue);
        expect(p.length, lessThanOrEqualTo(n));
      }
    });

    test('un abono cubre primero lo más viejo', () {
      final p = repartir(planCuotas(300000, 3, martes, Frecuencia.semanal), 150000);
      expect(p.map((c) => c.falta), [0, 50000, 100000]);
    });
  });

  group('Negocio', () {
    late Base b;
    setUp(() async => b = await baseDePrueba());
    tearDown(() => b.db.close());

    Future<int> nevera({int cantidad = 2}) => b.crearProducto(
      articulo('Nevera', 500000, 700000, 800000),
      cantidad: cantidad,
      fecha: DateTime(2026, 12, 1),
    );
    Future<int> fiar(int prod, int cli, {int inicial = 0, int interes = 0, int cantidad = 1}) async =>
        b.registrarVenta(
          tipo: 'fiado',
          fecha: DateTime(2026, 12, 1),
          clienteId: cli, //
          items: [ItemVenta(await b.producto(prod), cantidad, 800000)],
          inicial: inicial,
          interes: interes,
          frecuencia: Frecuencia.semanal,
          numCuotas: 4,
          primera: DateTime(2026, 12, 8),
        );

    test('venta fiada con inicial e interés: saldo, cuotas, inventario y ganancia', () async {
      final p = await nevera(), c = await b.guardarCliente(persona('Ana'));
      final v = await b.venta(await fiar(p, c, inicial: 200000, interes: 60000));
      expect((v.total, v.abonado, v.saldo), (860000, 200000, 660000));
      expect(v.cuotas.first.falta, 0);
      expect(v.debeHasta(DateTime(2026, 12, 8)), 165000);
      expect(v.atrasado(DateTime(2026, 12, 8)), 0);
      expect(v.atrasado(DateTime(2026, 12, 9)), 165000);
      expect((await b.producto(p)).cantidad, 1);
      final r = await b.resumen(DateTime(2026, 12, 10));
      expect((r.porCobrar, r.vendidoMes, r.gananciaMes, r.cobradoMes), (660000, 860000, 360000, 200000));
    });

    test('no se vende más de lo que hay y no queda nada a medias', () async {
      final p = await nevera(cantidad: 1), c = await b.guardarCliente(persona('Ana'));
      await expectLater(fiar(p, c, cantidad: 2), throwsA(isA<Aviso>()));
      expect(await b.ventas(), isEmpty);
      expect((await b.producto(p)).cantidad, 1);
    });

    test('abonos: no pasan del saldo y se pueden anular', () async {
      final v = await fiar(await nevera(), await b.guardarCliente(persona('Ana')));
      await expectLater(
        b.registrarAbono(v, 800001, DateTime(2026, 12, 8), 'Efectivo', ''),
        throwsA(isA<Aviso>()),
      );
      final a = await b.registrarAbono(v, 800000, DateTime(2026, 12, 8), 'Efectivo', '');
      expect((await b.venta(v)).saldo, 0);
      expect(await b.pendientes(), isEmpty);
      await b.anularAbono(a);
      expect((await b.venta(v)).saldo, 800000);
      expect(await b.abonosDe(v), hasLength(1));
    });

    test('anular la venta devuelve la mercancía y saca los pagos', () async {
      final p = await nevera(), v = await fiar(p, await b.guardarCliente(persona('Ana')), inicial: 100000);
      await b.anularVenta(v);
      expect((await b.producto(p)).cantidad, 2);
      expect((await b.producto(p)).costo, 500000);
      final r = await b.resumen(DateTime(2026, 12, 2));
      expect((r.porCobrar, r.vendidoMes, r.cobradoMes), (0, 0, 0));
      await expectLater(b.anularVenta(v), throwsA(isA<Aviso>()));
      expect((await b.producto(p)).cantidad, 2);
    });

    test('la deuda anterior se cobra, pero no cuenta como venta ni ganancia', () async {
      final c = await b.guardarCliente(persona('Luis'));
      await b.registrarVenta(
        tipo: 'saldo',
        fecha: DateTime(2026, 12, 1),
        clienteId: c,
        saldoAnterior: 300000, //
        frecuencia: Frecuencia.quincenal,
        numCuotas: 3,
        primera: DateTime(2026, 12, 8),
      );
      final r = await b.resumen(DateTime(2026, 12, 2));
      expect((r.porCobrar, r.vendidoMes, r.gananciaMes), (300000, 0, 0));
    });

    test('costo promedio al comprar más caro', () async {
      final p = await nevera();
      await b.registrarCompra(p, 2, 600000, DateTime(2026, 12, 3), '');
      expect(((await b.producto(p)).cantidad, (await b.producto(p)).costo), (4, 550000));
    });

    test('eliminar manda a la papelera; quien debe no se elimina', () async {
      final c = await b.guardarCliente(persona('Ana'));
      await b.eliminarCliente(c);
      expect(await b.clientes(), isEmpty);
      await b.recuperar('clientes', c);
      expect(await b.clientes(), hasLength(1));
      await fiar(await nevera(), c);
      await expectLater(b.eliminarCliente(c), throwsA(isA<Aviso>()));
    });

    test('la ruta respeta el día de cobro de cada cliente', () async {
      final p = await nevera(cantidad: 9);
      for (final (n, d) in [('Martes', 2), ('Jueves', 4), ('Cualquiera', null)]) {
        await fiar(p, await b.guardarCliente(persona(n, dia: d)));
      }
      final pend = await b.pendientes();
      expect(Base.ruta(pend, DateTime(2026, 12, 8)).map((c) => c.cliente).toSet(), {'Martes', 'Cualquiera'});
      expect(Base.ruta(pend, DateTime(2026, 12, 10)).map((c) => c.cliente).toSet(), {'Jueves', 'Cualquiera'});
      expect(Base.ruta(pend, DateTime(2026, 12, 3)), isEmpty);
    });
  });

  group('Copia de seguridad', () {
    late Base b;
    late Directory d;
    late TelefonoFalso tel;
    late Respaldo r;
    setUp(() async {
      b = await baseDePrueba();
      d = await Directory.systemTemp.createTemp('copias');
      tel = TelefonoFalso();
      r = Respaldo(b, d, tel, espera: const Duration(minutes: 5));
      await r.iniciar();
    });
    tearDown(() async {
      r.dispose();
      await b.db.close();
      await d.delete(recursive: true);
    });

    test('perder el teléfono: todo vuelve igual en uno nuevo', () async {
      await sembrar(b, DateTime(2026, 12, 29));
      await b.guardarAjustes(negocio: 'Electro Ñandú', dias: [1, 6]);
      await r.conectarNube();
      final nuevo = await baseDePrueba();
      final d2 = await Directory.systemTemp.createTemp('copias2');
      final r2 = Respaldo(nuevo, d2, TelefonoFalso());
      await r2.iniciar();
      await r2.restaurar(tel.nube!);
      expect(jsonDecode(await r2.exportar())['datos'], jsonDecode(await r.exportar())['datos']);
      expect((nuevo.negocio, nuevo.diasCobro.join()), ('Electro Ñandú', '16'));
      final x = await b.resumen(DateTime(2026, 12, 29)), y = await nuevo.resumen(DateTime(2026, 12, 29));
      expect((y.porCobrar, y.atrasado, y.gananciaMes), (x.porCobrar, x.atrasado, x.gananciaMes));
      // Los números nuevos no chocan con los restaurados.
      await nuevo.guardarCliente(persona('Nuevo'));
      r2.dispose();
      await nuevo.db.close();
      await d2.delete(recursive: true);
    });

    test('cada cambio llega solo a Drive', () async {
      r.dispose();
      r = Respaldo(b, d, tel, espera: const Duration(milliseconds: 10));
      await r.iniciar();
      await b.guardarCliente(persona('Ana'));
      await r.conectarNube();
      await b.guardarCliente(persona('Beto'));
      await Future<void>.delayed(const Duration(milliseconds: 400));
      expect(tel.nube, contains('Beto'));
      expect(r.pendienteNube, isFalse);
    });

    test('sin internet queda pendiente y se reintenta', () async {
      await b.guardarCliente(persona('Ana'));
      await r.conectarNube();
      tel.falla = true;
      await b.guardarCliente(persona('Beto'));
      await r.ejecutar();
      expect((r.pendienteNube, r.errorNube), (true, 'sin internet'));
      expect(await r.copiasInternas(), isNotEmpty);
      tel.falla = false;
      await r.alDia();
      expect(r.pendienteNube, isFalse);
      expect(tel.nube, contains('Beto'));
    });

    test('una app vacía nunca pisa la copia buena', () async {
      await r.ejecutar();
      expect(tel.descargas, isEmpty);
      expect(await r.copiasInternas(), isEmpty);
    });

    test('archivos malos se rechazan y no se pierde nada', () async {
      await sembrar(b, DateTime(2026, 12, 29));
      final buena = await r.exportar();
      final rota = jsonDecode(buena) as Map<String, dynamic>;
      (rota['datos']['clientes'] as List).removeLast();
      final cruzada = jsonDecode(buena) as Map<String, dynamic>;
      cruzada['datos']['ventas'][0]['cliente_id'] = 9999;
      for (final mala in [
        '',
        '{}',
        '[]',
        'hola',
        buena.substring(0, buena.length ~/ 2),
        jsonEncode(rota),
        jsonEncode(cruzada), //
      ]) {
        await expectLater(r.restaurar(mala), throwsA(isA<Aviso>()));
      }
      expect(jsonDecode(await r.exportar())['datos'], jsonDecode(buena)['datos']);
    });

    test('recuperar guarda antes lo que había', () async {
      await b.guardarCliente(persona('Vieja'));
      final copia = await r.exportar();
      await b.guardarCliente(persona('Reciente'));
      await r.restaurar(copia);
      expect((await b.clientes()).map((c) => c.nombre), ['Vieja']);
      final antes = (await r.copiasInternas()).firstWhere((f) => f.path.contains('antes-de'));
      await r.restaurar(await antes.readAsString());
      expect(await b.clientes(), hasLength(2));
    });
  });
}
