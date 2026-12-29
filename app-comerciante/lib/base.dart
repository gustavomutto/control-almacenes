import 'package:flutter/foundation.dart';
import 'package:sqflite/sqflite.dart';

import 'logica.dart';

/// Mensaje de una regla del negocio, para mostrar tal cual al usuario.
class Aviso implements Exception {
  Aviso(this.mensaje);
  final String mensaje;
  @override
  String toString() => mensaje;
}

typedef Fila = Map<String, Object?>;

/// Orden de creación: los padres van antes que los hijos (también al restaurar).
const tablas = [
  'clientes', 'productos', 'movimientos', 'ventas', 'venta_items', 'cuotas', 'abonos', 'ajustes', //
];

const _esquema = [
  '''CREATE TABLE clientes(
    id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, cedula TEXT NOT NULL DEFAULT '',
    telefono TEXT NOT NULL DEFAULT '', pueblo TEXT NOT NULL DEFAULT '', direccion TEXT NOT NULL DEFAULT '',
    notas TEXT NOT NULL DEFAULT '', dia_cobro INTEGER, creado TEXT NOT NULL, eliminado TEXT)''',
  '''CREATE TABLE productos(
    id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, marca TEXT NOT NULL DEFAULT '',
    serial TEXT NOT NULL DEFAULT '', usado INTEGER NOT NULL DEFAULT 0, costo INTEGER NOT NULL,
    precio_contado INTEGER NOT NULL, precio_fiado INTEGER NOT NULL, cantidad INTEGER NOT NULL CHECK(cantidad >= 0),
    notas TEXT NOT NULL DEFAULT '', creado TEXT NOT NULL, eliminado TEXT)''',
  '''CREATE TABLE movimientos(
    id INTEGER PRIMARY KEY AUTOINCREMENT, producto_id INTEGER NOT NULL REFERENCES productos(id),
    fecha TEXT NOT NULL, tipo TEXT NOT NULL, cantidad INTEGER NOT NULL, costo INTEGER NOT NULL,
    nota TEXT NOT NULL DEFAULT '')''',
  '''CREATE TABLE ventas(
    id INTEGER PRIMARY KEY AUTOINCREMENT, cliente_id INTEGER REFERENCES clientes(id), fecha TEXT NOT NULL,
    tipo TEXT NOT NULL CHECK(tipo IN ('contado','fiado','saldo')), subtotal INTEGER NOT NULL,
    interes INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL, frecuencia TEXT,
    notas TEXT NOT NULL DEFAULT '', creado TEXT NOT NULL, anulada TEXT)''',
  '''CREATE TABLE venta_items(
    id INTEGER PRIMARY KEY AUTOINCREMENT, venta_id INTEGER NOT NULL REFERENCES ventas(id),
    producto_id INTEGER REFERENCES productos(id), descripcion TEXT NOT NULL, cantidad INTEGER NOT NULL,
    precio INTEGER NOT NULL, costo INTEGER NOT NULL)''',
  '''CREATE TABLE cuotas(
    id INTEGER PRIMARY KEY AUTOINCREMENT, venta_id INTEGER NOT NULL REFERENCES ventas(id),
    numero INTEGER NOT NULL, vence TEXT NOT NULL, valor INTEGER NOT NULL)''',
  '''CREATE TABLE abonos(
    id INTEGER PRIMARY KEY AUTOINCREMENT, venta_id INTEGER NOT NULL REFERENCES ventas(id),
    fecha TEXT NOT NULL, valor INTEGER NOT NULL CHECK(valor > 0), metodo TEXT NOT NULL,
    nota TEXT NOT NULL DEFAULT '', creado TEXT NOT NULL, anulado TEXT)''',
  'CREATE TABLE ajustes(clave TEXT PRIMARY KEY, valor TEXT NOT NULL)',
  'CREATE INDEX i_ventas_cliente ON ventas(cliente_id)',
  'CREATE INDEX i_items_venta ON venta_items(venta_id)',
  'CREATE INDEX i_cuotas_venta ON cuotas(venta_id)',
  'CREATE INDEX i_abonos_venta ON abonos(venta_id)',
];

class Cliente {
  Cliente(this.f);
  final Fila f;
  int get id => f['id'] as int;
  String get nombre => f['nombre'] as String;
  String get cedula => f['cedula'] as String;
  String get telefono => f['telefono'] as String;
  String get pueblo => f['pueblo'] as String;
  String get direccion => f['direccion'] as String;
  String get notas => f['notas'] as String;
  int? get diaCobro => f['dia_cobro'] as int?;
  int get saldo => (f['saldo'] as int?) ?? 0;
}

class Producto {
  Producto(this.f);
  final Fila f;
  int get id => f['id'] as int;
  String get nombre => f['nombre'] as String;
  String get marca => f['marca'] as String;
  String get serial => f['serial'] as String;
  bool get usado => f['usado'] == 1;
  int get costo => f['costo'] as int;
  int get contado => f['precio_contado'] as int;
  int get fiado => f['precio_fiado'] as int;
  int get cantidad => f['cantidad'] as int;
  String get notas => f['notas'] as String;
  String get titulo => marca.isEmpty ? nombre : '$nombre $marca';
}

class ItemVenta {
  ItemVenta(this.producto, this.cantidad, this.precio);
  final Producto producto;
  int cantidad;
  int precio;
}

/// Una venta con lo que se ha pagado y cómo va cada cuota.
class Cuenta {
  Cuenta(this.f, List<Cuota> cuotas) : cuotas = repartir(cuotas, f['abonado'] as int);
  final Fila f;
  final List<Cuota> cuotas;
  int get id => f['id'] as int;
  int? get clienteId => f['cliente_id'] as int?;
  String get cliente => (f['cliente'] as String?) ?? 'Cliente de contado';
  String get telefono => (f['telefono'] as String?) ?? '';
  String get pueblo => (f['pueblo'] as String?) ?? '';
  String get direccion => (f['direccion'] as String?) ?? '';
  int? get diaCobro => f['dia_cobro'] as int?;
  String get detalle => (f['detalle'] as String?) ?? '';
  DateTime get fecha => leerFecha(f['fecha'] as String);
  String get tipo => f['tipo'] as String;
  int get subtotal => f['subtotal'] as int;
  int get interes => f['interes'] as int;
  int get total => f['total'] as int;
  int get abonado => f['abonado'] as int;
  int get saldo => anulada ? 0 : total - abonado;
  bool get anulada => f['anulada'] != null;
  String get notas => f['notas'] as String;

  /// Lo que ya debería haber pagado y no ha pagado, hasta [d] inclusive.
  int debeHasta(DateTime d) =>
      anulada ? 0 : cuotas.where((c) => !c.vence.isAfter(d)).fold(0, (s, c) => s + c.falta);

  /// Atrasado: cuotas con fecha anterior a [hoy].
  int atrasado(DateTime hoy) => debeHasta(sumarDias(hoy, -1));

  Cuota? get proxima => cuotas.where((c) => c.falta > 0).firstOrNull;
}

class Resumen {
  int porCobrar = 0, atrasado = 0, clientesAtrasados = 0;
  int inventarioCosto = 0, inventarioVenta = 0, unidades = 0;
  int vendidoMes = 0, gananciaMes = 0, cobradoMes = 0, cobradoHoy = 0;
}

class Base extends ChangeNotifier {
  Base(this.db);
  final Database db;

  static Future<Base> abrir(String ruta, {DatabaseFactory? fabrica}) async {
    final db = await (fabrica ?? databaseFactory).openDatabase(
      ruta,
      options: OpenDatabaseOptions(
        version: 1,
        onConfigure: (d) => d.execute('PRAGMA foreign_keys = ON'),
        onCreate: (d, _) async {
          for (final s in _esquema) {
            await d.execute(s);
          }
        },
      ),
    );
    final b = Base(db);
    await b.cargarAjustes();
    return b;
  }

  // ---------- Ajustes ----------
  List<int> diasCobro = const [DateTime.tuesday, DateTime.thursday];
  String negocio = '';

  Future<void> cargarAjustes() async {
    final m = {for (final r in await db.query('ajustes')) r['clave']: r['valor'] as String};
    final dias = m['dias_cobro'];
    diasCobro = dias == null
        ? const [DateTime.tuesday, DateTime.thursday]
        : [
            for (final s in dias.split(','))
              if (s.isNotEmpty) int.parse(s),
          ];
    negocio = m['negocio'] ?? '';
  }

  Future<void> guardarAjustes({required String negocio, required List<int> dias}) async {
    if (dias.isEmpty) throw Aviso('Escoge por lo menos un día de cobro.');
    await db.transaction((t) async {
      for (final e in {'negocio': negocio.trim(), 'dias_cobro': (dias..sort()).join(',')}.entries) {
        await t.insert('ajustes', {
          'clave': e.key,
          'valor': e.value,
        }, conflictAlgorithm: ConflictAlgorithm.replace);
      }
    });
    await cargarAjustes();
    notifyListeners();
  }

  /// Avisa a las pantallas y al respaldo de que los datos cambiaron.
  void cambio() => notifyListeners();

  String get _ahora => DateTime.now().toIso8601String();

  // ---------- Clientes ----------
  static const _abonadoSql =
      '(SELECT COALESCE(SUM(a.valor),0) FROM abonos a WHERE a.venta_id=v.id AND a.anulado IS NULL)';

  Future<List<Cliente>> clientes({bool eliminados = false}) async => [
    for (final f in await db.rawQuery('''
          SELECT c.*, (SELECT COALESCE(SUM(v.total-$_abonadoSql),0) FROM ventas v
            WHERE v.cliente_id=c.id AND v.anulada IS NULL) saldo
          FROM clientes c WHERE c.eliminado IS ${eliminados ? 'NOT NULL' : 'NULL'}
          ORDER BY c.nombre COLLATE NOCASE'''))
      Cliente(f),
  ];

  Future<Cliente> cliente(int id) async => Cliente(
    (await db.rawQuery(
      '''
          SELECT c.*, (SELECT COALESCE(SUM(v.total-$_abonadoSql),0) FROM ventas v
            WHERE v.cliente_id=c.id AND v.anulada IS NULL) saldo
          FROM clientes c WHERE c.id=?''',
      [id],
    )).single,
  );

  Future<int> guardarCliente(Fila datos, {int? id}) async {
    if ((datos['nombre'] as String).trim().isEmpty) throw Aviso('Escribe el nombre del cliente.');
    if (id == null) {
      id = await db.insert('clientes', {...datos, 'creado': _ahora});
    } else {
      await db.update('clientes', datos, where: 'id=?', whereArgs: [id]);
    }
    notifyListeners();
    return id;
  }

  /// Nada se borra de verdad: va a la papelera y se puede recuperar.
  Future<void> eliminarCliente(int id) async {
    if ((await cliente(id)).saldo > 0) {
      throw Aviso('Este cliente todavía debe plata; no se puede eliminar.');
    }
    await _marcar('clientes', id, _ahora);
  }

  Future<void> eliminarProducto(int id) => _marcar('productos', id, _ahora);
  Future<void> recuperar(String tabla, int id) => _marcar(tabla, id, null);

  Future<void> _marcar(String tabla, int id, String? valor) async {
    await db.update(tabla, {'eliminado': valor}, where: 'id=?', whereArgs: [id]);
    notifyListeners();
  }

  // ---------- Mercancía ----------
  Future<List<Producto>> productos({bool eliminados = false}) async => [
    for (final f in await db.query(
      'productos',
      where: 'eliminado IS ${eliminados ? 'NOT NULL' : 'NULL'}',
      orderBy: '(cantidad=0), nombre COLLATE NOCASE',
    ))
      Producto(f),
  ];

  Future<Producto> producto(int id) async =>
      Producto((await db.query('productos', where: 'id=?', whereArgs: [id])).single);

  Future<List<Fila>> movimientos(int productoId) => db.query(
    'movimientos',
    where: 'producto_id=?',
    whereArgs: [productoId],
    orderBy: 'fecha DESC, id DESC',
  );

  Future<int> crearProducto(Fila datos, {required int cantidad, required DateTime fecha}) async {
    _validarProducto(datos);
    if (cantidad < 0) throw Aviso('La cantidad no puede ser negativa.');
    final id = await db.transaction((t) async {
      final id = await t.insert('productos', {...datos, 'cantidad': cantidad, 'creado': _ahora});
      if (cantidad > 0) {
        await t.insert('movimientos', {
          'producto_id': id, 'fecha': claveFecha(fecha), 'tipo': 'compra', //
          'cantidad': cantidad, 'costo': datos['costo'],
        });
      }
      return id;
    });
    notifyListeners();
    return id;
  }

  Future<void> editarProducto(int id, Fila datos) async {
    _validarProducto(datos);
    await db.update('productos', datos, where: 'id=?', whereArgs: [id]);
    notifyListeners();
  }

  void _validarProducto(Fila d) {
    if ((d['nombre'] as String).trim().isEmpty) throw Aviso('Escribe el nombre del artículo.');
  }

  Future<void> registrarCompra(int id, int cantidad, int costo, DateTime fecha, String nota) async {
    if (cantidad <= 0) throw Aviso('Escribe cuántas unidades compraste.');
    await db.transaction((t) async {
      await _entrar(t, id, cantidad, costo);
      await t.insert('movimientos', {
        'producto_id': id, 'fecha': claveFecha(fecha), 'tipo': 'compra', //
        'cantidad': cantidad, 'costo': costo, 'nota': nota,
      });
    });
    notifyListeners();
  }

  /// Corrige la cantidad cuando el conteo real no coincide (daño, pérdida, error).
  Future<void> ajustarCantidad(int id, int nueva, String nota) async {
    if (nueva < 0) throw Aviso('La cantidad no puede ser negativa.');
    await db.transaction((t) async {
      final p = Producto((await t.query('productos', where: 'id=?', whereArgs: [id])).single);
      if (p.cantidad == nueva) return;
      await t.update('productos', {'cantidad': nueva}, where: 'id=?', whereArgs: [id]);
      await t.insert('movimientos', {
        'producto_id': id, 'fecha': claveFecha(DateTime.now()), 'tipo': 'ajuste', //
        'cantidad': nueva - p.cantidad, 'costo': p.costo, 'nota': nota,
      });
    });
    notifyListeners();
  }

  Future<void> _entrar(Transaction t, int id, int cantidad, int costo) async {
    final p = Producto((await t.query('productos', where: 'id=?', whereArgs: [id])).single);
    await t.update(
      'productos',
      {'cantidad': p.cantidad + cantidad, 'costo': costoPromedio(p.cantidad, p.costo, cantidad, costo)},
      where: 'id=?',
      whereArgs: [id],
    );
  }

  // ---------- Ventas ----------
  /// [tipo]: contado, fiado o saldo (deuda que el cliente ya traía de antes).
  Future<int> registrarVenta({
    required String tipo,
    required DateTime fecha,
    int? clienteId,
    List<ItemVenta> items = const [],
    int saldoAnterior = 0,
    int interes = 0,
    int inicial = 0,
    String metodo = 'Efectivo',
    Frecuencia? frecuencia,
    int numCuotas = 0,
    DateTime? primera,
    String notas = '',
  }) async {
    final esSaldo = tipo == 'saldo', contado = tipo == 'contado';
    if (!contado && clienteId == null) throw Aviso('Escoge el cliente.');
    if (!esSaldo && items.isEmpty) throw Aviso('Agrega por lo menos un artículo.');
    if (items.any((i) => i.cantidad <= 0)) throw Aviso('Revisa las cantidades.');
    final subtotal = esSaldo ? saldoAnterior : items.fold(0, (s, i) => s + i.cantidad * i.precio);
    if (subtotal <= 0) throw Aviso('El valor debe ser mayor que cero.');
    if (inicial < 0 || interes < 0) throw Aviso('Revisa los valores.');
    if (!contado && inicial >= subtotal) {
      throw Aviso('La cuota inicial cubre todo: regístrala como venta de contado.');
    }
    final total = subtotal + (contado ? 0 : interes);
    final plan = contado
        ? const <Cuota>[]
        : planCuotas(total - inicial, numCuotas, primera ?? fecha, frecuencia!);
    if (!contado && plan.isEmpty) throw Aviso('Escribe en cuántas cuotas va a pagar.');
    final dia = claveFecha(fecha);

    final id = await db.transaction((t) async {
      final id = await t.insert('ventas', {
        'cliente_id': clienteId, 'fecha': dia, 'tipo': tipo, 'subtotal': subtotal, //
        'interes': total - subtotal, 'total': total, 'frecuencia': contado ? null : frecuencia!.name,
        'notas': notas.trim(), 'creado': _ahora,
      });
      for (final i in items) {
        final p = Producto((await t.query('productos', where: 'id=?', whereArgs: [i.producto.id])).single);
        if (p.cantidad < i.cantidad) {
          throw Aviso('De «${p.titulo}» solo te quedan ${p.cantidad}.');
        }
        await t.update('productos', {'cantidad': p.cantidad - i.cantidad}, where: 'id=?', whereArgs: [p.id]);
        await t.insert('venta_items', {
          'venta_id': id, 'producto_id': p.id, 'descripcion': p.titulo, //
          'cantidad': i.cantidad, 'precio': i.precio, 'costo': p.costo,
        });
      }
      if (esSaldo) {
        await t.insert('venta_items', {
          'venta_id': id, 'descripcion': 'Deuda anterior', 'cantidad': 1, //
          'precio': subtotal, 'costo': 0,
        });
      }
      if (!contado && inicial > 0) {
        await t.insert('cuotas', {'venta_id': id, 'numero': 0, 'vence': dia, 'valor': inicial});
      }
      for (final c in plan) {
        await t.insert('cuotas', {
          'venta_id': id,
          'numero': c.numero,
          'vence': claveFecha(c.vence),
          'valor': c.valor,
        });
      }
      final recibido = contado ? total : inicial;
      if (recibido > 0) {
        await t.insert('abonos', {
          'venta_id': id, 'fecha': dia, 'valor': recibido, 'metodo': metodo, //
          'nota': contado ? 'Pago de contado' : 'Cuota inicial', 'creado': _ahora,
        });
      }
      return id;
    });
    notifyListeners();
    return id;
  }

  /// Anula la venta y sus abonos (quedan en el historial) y devuelve la mercancía.
  Future<void> anularVenta(int id) async {
    await db.transaction((t) async {
      final v = (await t.query('ventas', where: 'id=?', whereArgs: [id])).single;
      if (v['anulada'] != null) throw Aviso('Esta venta ya estaba anulada.');
      final cuando = _ahora;
      for (final i in await t.query(
        'venta_items',
        where: 'venta_id=? AND producto_id IS NOT NULL',
        whereArgs: [id],
      )) {
        await _entrar(t, i['producto_id'] as int, i['cantidad'] as int, i['costo'] as int);
      }
      await t.update('ventas', {'anulada': cuando}, where: 'id=?', whereArgs: [id]);
      await t.update('abonos', {'anulado': cuando}, where: 'venta_id=? AND anulado IS NULL', whereArgs: [id]);
    });
    notifyListeners();
  }

  Future<List<Cuenta>> _cuentas(String donde, [List<Object?> args = const []]) async {
    final ventas = await db.rawQuery('''
      SELECT v.*, $_abonadoSql abonado, c.nombre cliente, c.telefono, c.pueblo, c.direccion, c.dia_cobro,
        (SELECT GROUP_CONCAT(CASE WHEN i.cantidad>1 THEN i.cantidad||' × ' ELSE '' END||i.descripcion, ', ')
           FROM venta_items i WHERE i.venta_id=v.id) detalle
      FROM ventas v LEFT JOIN clientes c ON c.id=v.cliente_id
      WHERE $donde ORDER BY v.fecha DESC, v.id DESC''', args);
    final cuotas = <int, List<Cuota>>{};
    for (final q in await db.rawQuery(
      'SELECT q.* FROM cuotas q JOIN ventas v ON v.id=q.venta_id WHERE $donde',
      args,
    )) {
      (cuotas[q['venta_id'] as int] ??= []).add(
        Cuota(q['numero'] as int, leerFecha(q['vence'] as String), q['valor'] as int),
      );
    }
    return [for (final v in ventas) Cuenta(v, cuotas[v['id']] ?? const [])];
  }

  Future<List<Cuenta>> ventas() => _cuentas('1=1');
  Future<List<Cuenta>> ventasDe(int clienteId) => _cuentas('v.cliente_id=?', [clienteId]);
  Future<Cuenta> venta(int id) async => (await _cuentas('v.id=?', [id])).single;
  Future<List<Fila>> itemsDe(int ventaId) =>
      db.query('venta_items', where: 'venta_id=?', whereArgs: [ventaId]);
  Future<List<Fila>> abonosDe(int ventaId) =>
      db.query('abonos', where: 'venta_id=?', whereArgs: [ventaId], orderBy: 'fecha DESC, id DESC');

  /// Las cuentas que todavía deben algo.
  Future<List<Cuenta>> pendientes() async =>
      (await _cuentas("v.anulada IS NULL AND v.tipo<>'contado'")).where((c) => c.saldo > 0).toList();

  /// A quién cobrarle en la ruta del día [d]: debe alguna cuota hasta ese día y
  /// su día de cobro es ese (o no tiene uno fijo).
  static List<Cuenta> ruta(List<Cuenta> pendientes, DateTime d) =>
      pendientes.where((c) => c.debeHasta(d) > 0 && (c.diaCobro == null || c.diaCobro == d.weekday)).toList();

  // ---------- Abonos ----------
  Future<int> registrarAbono(int ventaId, int valor, DateTime fecha, String metodo, String nota) async {
    if (valor <= 0) throw Aviso('Escribe cuánto te pagó.');
    final id = await db.transaction((t) async {
      final v = (await t.rawQuery('SELECT v.total-$_abonadoSql saldo, v.anulada FROM ventas v WHERE v.id=?', [
        ventaId,
      ])).single;
      if (v['anulada'] != null) throw Aviso('Esta venta está anulada.');
      final saldo = v['saldo'] as int;
      if (valor > saldo) throw Aviso('Solo debe ${pesos(saldo)}; no puedes recibir más que eso.');
      return t.insert('abonos', {
        'venta_id': ventaId, 'fecha': claveFecha(fecha), 'valor': valor, 'metodo': metodo, //
        'nota': nota.trim(), 'creado': _ahora,
      });
    });
    notifyListeners();
    return id;
  }

  Future<void> anularAbono(int id) async {
    await db.update('abonos', {'anulado': _ahora}, where: 'id=? AND anulado IS NULL', whereArgs: [id]);
    notifyListeners();
  }

  // ---------- Resumen ----------
  Future<Resumen> resumen(DateTime hoy) async {
    final r = Resumen();
    final atrasados = <int>{};
    for (final c in await pendientes()) {
      r.porCobrar += c.saldo;
      final a = c.atrasado(hoy);
      r.atrasado += a;
      if (a > 0) atrasados.add(c.clienteId!);
    }
    r.clientesAtrasados = atrasados.length;
    final inv = (await db.rawQuery('''SELECT COALESCE(SUM(cantidad),0) u, COALESCE(SUM(cantidad*costo),0) c,
      COALESCE(SUM(cantidad*precio_contado),0) p FROM productos WHERE eliminado IS NULL''')).single;
    r.unidades = inv['u'] as int;
    r.inventarioCosto = inv['c'] as int;
    r.inventarioVenta = inv['p'] as int;
    final mes = '${claveFecha(hoy).substring(0, 7)}%';
    final v = (await db.rawQuery(
      '''SELECT COALESCE(SUM(total),0) t, COALESCE(SUM(total-(SELECT
      COALESCE(SUM(i.cantidad*i.costo),0) FROM venta_items i WHERE i.venta_id=ventas.id)),0) g
      FROM ventas WHERE anulada IS NULL AND tipo<>'saldo' AND fecha LIKE ?''',
      [mes],
    )).single;
    r.vendidoMes = v['t'] as int;
    r.gananciaMes = v['g'] as int;
    final a = (await db.rawQuery(
      '''SELECT COALESCE(SUM(valor),0) m,
      COALESCE(SUM(CASE WHEN fecha=? THEN valor ELSE 0 END),0) h
      FROM abonos WHERE anulado IS NULL AND fecha LIKE ?''',
      [claveFecha(hoy), mes],
    )).single;
    r.cobradoMes = a['m'] as int;
    r.cobradoHoy = a['h'] as int;
    return r;
  }

  Future<bool> vacia() async {
    for (final t in ['clientes', 'productos', 'ventas']) {
      if ((await db.query(t, limit: 1)).isNotEmpty) return false;
    }
    return true;
  }
}
