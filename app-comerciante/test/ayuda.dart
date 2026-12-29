import 'package:flutter/services.dart';
import 'package:mis_cobros/base.dart';
import 'package:mis_cobros/logica.dart';
import 'package:mis_cobros/respaldo.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

var _n = 0;
Future<Base> baseDePrueba() =>
    Base.abrir('file:prueba${_n++}?mode=memory&cache=private', fabrica: databaseFactoryFfiNoIsolate);

class TelefonoFalso extends Telefono {
  String? nube;
  bool falla = false;
  final descargas = <String, String>{};
  @override
  Future<Map?> crearArchivo(String nombre) async => {'uri': 'content://drive/1', 'drive': true};
  @override
  Future<void> escribir(String uri, String texto) async {
    if (falla) throw PlatformException(code: 'archivo', message: 'sin internet');
    nube = texto;
  }

  @override
  Future<String?> abrirArchivo() async => nube;
  @override
  Future<bool> guardarEnDescargas(String nombre, String texto) async {
    descargas[nombre] = texto;
    return true;
  }

  @override
  Future<bool> abrirEnlace(String url) async => true;
}

Fila articulo(String n, int costo, int contado, int fiado, {String marca = '', bool usado = false}) => {
  'nombre': n, 'marca': marca, 'serial': '', 'usado': usado ? 1 : 0, 'costo': costo, //
  'precio_contado': contado, 'precio_fiado': fiado, 'notas': '',
};
Fila persona(String n, {String pueblo = '', int? dia, String tel = '', String dir = ''}) => {
  'nombre': n, 'telefono': tel, 'pueblo': pueblo, 'direccion': dir, 'cedula': '', 'notas': '', //
  'dia_cobro': dia,
};

/// Datos inventados para pruebas y pantallazos.
Future<void> sembrar(Base b, DateTime hoy) async {
  final p = <int>[];
  for (final (n, m, c, k, f, q, u) in [
    ('Nevera 250 L', 'Haceb', 780000, 1050000, 1250000, 3, false),
    ('Lavadora 12 kg', 'LG', 420000, 600000, 720000, 2, true),
    ('Televisor 43"', 'Samsung', 690000, 890000, 1040000, 4, false),
    ('Licuadora', 'Oster', 95000, 140000, 170000, 6, false),
    ('Ventilador', 'Samurai', 70000, 110000, 130000, 1, false),
  ]) {
    p.add(
      await b.crearProducto(
        articulo(n, c, k, f, marca: m, usado: u),
        cantidad: q,
        fecha: sumarDias(hoy, -40),
      ),
    );
  }
  final c = <int>[];
  for (final (n, pu, d, dir) in [
    ('Carmen Ruiz', 'Pueblo Norte', 2, 'Casa azul frente a la cancha'),
    ('José Molina', 'Pueblo Norte', 2, 'Calle 4, tienda La Esquina'),
    ('Marta Pérez', 'Pueblo Sur', 2, ''),
    ('Pedro Díaz', 'La Vega', 4, 'Entrada al pueblo'),
  ]) {
    c.add(await b.guardarCliente(persona(n, pueblo: pu, dia: d, dir: dir, tel: '3000000000')));
  }
  Future<int> fiar(int cli, int prod, int atras, Frecuencia f, int n, {int ini = 0, int inte = 0}) async {
    final x = await b.producto(p[prod]);
    final fecha = sumarDias(hoy, -atras);
    return b.registrarVenta(
      tipo: 'fiado',
      fecha: fecha,
      clienteId: c[cli],
      items: [ItemVenta(x, 1, x.fiado)], //
      inicial: ini,
      interes: inte,
      frecuencia: f,
      numCuotas: n,
      primera: primeraCuotaSugerida(fecha, f, [cli == 3 ? 4 : 2]),
    );
  }

  final v = await fiar(0, 0, 21, Frecuencia.semanal, 12, ini: 200000, inte: 60000);
  await b.registrarAbono(v, 93000, sumarDias(hoy, -14), 'Efectivo', '');
  await fiar(1, 1, 14, Frecuencia.quincenal, 6);
  await fiar(2, 3, 28, Frecuencia.mensual, 2);
  await fiar(3, 2, 12, Frecuencia.semanal, 10, ini: 100000);
  await b.registrarVenta(tipo: 'contado', fecha: hoy, items: [ItemVenta(await b.producto(p[4]), 1, 110000)]);
}
