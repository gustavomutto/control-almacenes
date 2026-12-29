import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:path/path.dart' as p;

import 'base.dart';
import 'logica.dart';

/// Lo que se hace con Android: escoger el archivo de Drive, escribirlo y copiar
/// a la carpeta Descargas. Se reemplaza en las pruebas.
class Telefono {
  static const _canal = MethodChannel('mis_cobros/telefono');

  /// Abre el selector del sistema. Devuelve {uri, drive} o null si canceló.
  Future<Map?> crearArchivo(String nombre) => _canal.invokeMethod<Map>('crearArchivo', nombre);
  Future<void> escribir(String uri, String texto) =>
      _canal.invokeMethod('escribir', {'uri': uri, 'texto': texto});
  Future<String?> abrirArchivo() => _canal.invokeMethod<String>('abrirArchivo');
  Future<bool> guardarEnDescargas(String nombre, String texto) async =>
      await _canal.invokeMethod<bool>('guardarEnDescargas', {'nombre': nombre, 'texto': texto}) ?? false;
  Future<bool> abrirEnlace(String url) async => await _canal.invokeMethod<bool>('abrirEnlace', url) ?? false;
}

/// Copias de seguridad automáticas en tres lugares: dentro de la app, en la
/// carpeta Descargas del teléfono y en un archivo de Google Drive.
class Respaldo extends ChangeNotifier {
  Respaldo(this.base, this.carpeta, this.telefono, {this.espera = const Duration(seconds: 4)}) {
    base.addListener(_alCambiar);
  }

  final Base base;
  final Directory carpeta;
  final Telefono telefono;
  final Duration espera;
  static const _guardar = 30;

  Map<String, dynamic> _estado = {};
  Timer? _reloj;
  Future<void>? _enCurso;
  bool _repetir = false;

  String? get uriNube => _estado['uri'] as String?;
  bool get esDrive => _estado['drive'] == true;
  bool get pendienteNube => _estado['pendiente'] == true;
  String? get errorNube => _estado['error'] as String?;
  DateTime? get ultimaNube => _fecha('nube');
  DateTime? get ultimaLocal => _fecha('local');
  bool get enDescargas => _estado['descargas'] == true;
  DateTime? _fecha(String k) => DateTime.tryParse((_estado[k] as String?) ?? '');

  File get _archivoEstado => File(p.join(carpeta.path, 'estado.json'));

  Future<void> iniciar() async {
    await carpeta.create(recursive: true);
    try {
      _estado = jsonDecode(await _archivoEstado.readAsString()) as Map<String, dynamic>;
    } catch (_) {
      _estado = {};
    }
  }

  Future<void> _guardarEstado() async {
    await _escribirSeguro(_archivoEstado, jsonEncode(_estado));
    notifyListeners();
  }

  /// Escribe a un temporal y renombra: si se apaga el teléfono, el archivo
  /// anterior sigue completo.
  Future<void> _escribirSeguro(File f, String texto) async {
    final tmp = File('${f.path}.tmp');
    await tmp.writeAsString(texto, flush: true);
    await tmp.rename(f.path);
  }

  void _alCambiar() {
    _estado['sucio'] = true;
    _reloj?.cancel();
    _reloj = Timer(espera, ejecutar);
  }

  /// Al salir de la app o volver a ella: guarda ya lo que esté pendiente.
  Future<void> alDia() async {
    if (_estado['sucio'] == true || (uriNube != null && pendienteNube)) await ejecutar();
  }

  Future<void> ejecutar() {
    _reloj?.cancel();
    if (_enCurso != null) {
      _repetir = true;
      return _enCurso!;
    }
    return _enCurso = () async {
      try {
        do {
          _repetir = false;
          await _copiar();
        } while (_repetir);
      } finally {
        _enCurso = null;
      }
    }();
  }

  Future<void> _copiar() async {
    // Una app recién instalada no debe pisar copias buenas con una vacía.
    if (await base.vacia()) return;
    _estado['sucio'] = false;
    final texto = await exportar();
    final nombre = 'mis-cobros-${claveFecha(DateTime.now())}.json';
    try {
      await _escribirSeguro(File(p.join(carpeta.path, nombre)), texto);
      _estado['local'] = DateTime.now().toIso8601String();
      await _limpiar();
    } catch (_) {
      _estado['sucio'] = true;
    }
    try {
      _estado['descargas'] = await telefono.guardarEnDescargas(nombre, texto);
    } catch (_) {
      _estado['descargas'] = false;
    }
    if (uriNube != null) {
      try {
        await telefono.escribir(uriNube!, texto);
        _estado
          ..['nube'] = DateTime.now().toIso8601String()
          ..['pendiente'] = false
          ..remove('error');
      } catch (e) {
        _estado
          ..['pendiente'] = true
          ..['error'] = e is PlatformException ? (e.message ?? e.code) : '$e';
      }
    }
    await _guardarEstado();
  }

  Future<List<File>> copiasInternas() async {
    final l = [
      await for (final f in carpeta.list())
        if (f is File && f.path.endsWith('.json') && p.basename(f.path) != 'estado.json') f,
    ];
    l.sort((a, b) => b.lastModifiedSync().compareTo(a.lastModifiedSync()));
    return l;
  }

  Future<void> _limpiar() async {
    final diarias =
        (await copiasInternas()).where((f) => p.basename(f.path).startsWith('mis-cobros-')).toList()
          ..sort((a, b) => b.path.compareTo(a.path));
    for (final f in diarias.skip(_guardar)) {
      await f.delete();
    }
  }

  /// El usuario escoge una vez dónde (Drive) y desde ahí se actualiza solo.
  Future<bool> conectarNube() async {
    final r = await telefono.crearArchivo('Mis Cobros - copia de seguridad.json');
    if (r == null) return false;
    _estado
      ..['uri'] = r['uri']
      ..['drive'] = r['drive']
      ..['pendiente'] = true
      ..remove('nube')
      ..remove('error');
    await _guardarEstado();
    await ejecutar();
    return true;
  }

  // ---------- Formato de la copia ----------
  Future<String> exportar() => base.db.transaction((t) async {
    final datos = {for (final n in tablas) n: await t.query(n)};
    return jsonEncode({
      'app': 'mis_cobros',
      'formato': 1,
      'fecha': DateTime.now().toIso8601String(),
      'filas': {for (final e in datos.entries) e.key: e.value.length},
      'datos': datos,
    });
  });

  /// Revisa la copia completa sin tocar nada. Lanza [Aviso] si no sirve.
  static Map<String, dynamic> revisar(String texto) {
    final Object? j;
    try {
      j = jsonDecode(texto);
    } catch (_) {
      throw Aviso('El archivo está dañado o no es una copia de Mis Cobros.');
    }
    if (j is! Map<String, dynamic> || j['app'] != 'mis_cobros') {
      throw Aviso('Ese archivo no es una copia de Mis Cobros.');
    }
    if (j['formato'] != 1) {
      throw Aviso('La copia es de una versión más nueva. Actualiza la aplicación primero.');
    }
    final datos = j['datos'], filas = j['filas'];
    if (datos is! Map || filas is! Map) throw Aviso('La copia está incompleta.');
    for (final t in tablas) {
      final l = datos[t];
      if (l is! List || l.length != filas[t] || l.any((e) => e is! Map)) {
        throw Aviso('La copia está incompleta: faltan datos de $t.');
      }
    }
    return j;
  }

  /// Reemplaza todo por la copia. Antes guarda lo que había, y si algo falla
  /// los datos actuales quedan intactos.
  Future<void> restaurar(String texto) async {
    final j = revisar(texto);
    if (!await base.vacia()) {
      final sello = DateTime.now().toIso8601String().replaceAll(RegExp('[:.]'), '-');
      await _escribirSeguro(File(p.join(carpeta.path, 'antes-de-restaurar-$sello.json')), await exportar());
    }
    try {
      await base.db.transaction((t) async {
        for (final n in tablas.reversed) {
          await t.delete(n);
        }
        for (final n in tablas) {
          final lote = t.batch();
          for (final f in (j['datos'] as Map)[n] as List) {
            lote.insert(n, Map<String, Object?>.from(f as Map));
          }
          await lote.commit(noResult: true);
        }
      });
    } on Aviso {
      rethrow;
    } catch (_) {
      throw Aviso('No se pudo restaurar la copia. Tus datos siguen como estaban.');
    }
    await base.cargarAjustes();
    base.cambio();
  }

  @override
  void dispose() {
    _reloj?.cancel();
    base.removeListener(_alCambiar);
    super.dispose();
  }
}
