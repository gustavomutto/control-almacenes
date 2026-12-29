import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:intl/intl.dart';
import 'package:path/path.dart' as p;
import 'package:share_plus/share_plus.dart';

import '../base.dart';
import '../logica.dart';
import '../respaldo.dart';
import 'comun.dart';
import 'venta.dart';

class Mas extends StatelessWidget {
  const Mas({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Más')),
    body: ListView(
      children: [
        for (final (icono, titulo, sub, pantalla) in <(IconData, String, String, Widget)>[
          (
            Icons.cloud_upload,
            'Copia de seguridad',
            'Google Drive, guardar y recuperar',
            const PantallaRespaldo(),
          ),
          (
            Icons.receipt_long,
            'Historial de ventas',
            'Todas las ventas, también las anuladas',
            const Ventas(),
          ),
          (Icons.delete_outline, 'Papelera', 'Recuperar clientes y artículos eliminados', const Papelera()),
          (Icons.settings, 'Ajustes', 'Días de cobro y nombre del negocio', const Ajustes()),
        ])
          ListTile(
            leading: Icon(icono),
            title: Text(titulo),
            subtitle: Text(sub),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => context.abrir(pantalla),
          ),
      ],
    ),
  );
}

class Papelera extends StatelessWidget {
  const Papelera({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Papelera')),
    body: Vista(
      cargar: (b) async => (await b.clientes(eliminados: true), await b.productos(eliminados: true)),
      builder: (context, d) {
        final (clientes, productos) = d;
        if (clientes.isEmpty && productos.isEmpty) {
          return const Vacio(Icons.delete_outline, 'La papelera está vacía.');
        }
        Widget fila(IconData i, String t, String tabla, int id) => ListTile(
          leading: Icon(i),
          title: Text(t),
          trailing: FilledButton.tonal(
            onPressed: () =>
                intentar(context, () => context.base.recuperar(tabla, id), listo: '$t recuperado.'),
            child: const Text('Recuperar'),
          ),
        );
        return ListView(
          children: [
            for (final c in clientes) fila(Icons.person, c.nombre, 'clientes', c.id),
            for (final x in productos) fila(Icons.kitchen, x.titulo, 'productos', x.id),
          ],
        );
      },
    ),
  );
}

class Ajustes extends StatefulWidget {
  const Ajustes({super.key});
  @override
  State<Ajustes> createState() => _AjustesState();
}

class _AjustesState extends State<Ajustes> {
  late final _negocio = TextEditingController(text: context.base.negocio);
  late final _dias = {...context.base.diasCobro};
  @override
  Widget build(BuildContext context) => Formulario(
    titulo: 'Ajustes',
    campos: [
      TextField(
        controller: _negocio,
        textCapitalization: TextCapitalization.words,
        decoration: const InputDecoration(
          labelText: 'Nombre del negocio',
          helperText: 'Sale en los recibos que compartes.',
        ),
      ),
      Text('Días de cobro', style: context.textos.titleSmall),
      Wrap(
        spacing: 8,
        runSpacing: 4,
        children: [
          for (var d = 1; d <= 7; d++)
            FilterChip(
              label: Text(mayuscula(nombreDia(d))),
              selected: _dias.contains(d),
              onSelected: (s) => setState(() => s ? _dias.add(d) : _dias.remove(d)),
            ),
        ],
      ),
      const Text('Las cuotas que ya existen conservan su fecha.'),
    ],
    alGuardar: () async {
      if (await intentar(
            context,
            () => context.base.guardarAjustes(negocio: _negocio.text, dias: _dias.toList()),
            listo: 'Ajustes guardados.',
          ) &&
          context.mounted) {
        Navigator.pop(context);
      }
    },
  );
}

class PantallaRespaldo extends StatefulWidget {
  const PantallaRespaldo({super.key});
  @override
  State<PantallaRespaldo> createState() => _PantallaRespaldoState();
}

class _PantallaRespaldoState extends State<PantallaRespaldo> {
  static String _cuando(DateTime? d) =>
      d == null ? 'todavía no' : DateFormat("d 'de' MMM, h:mm a", 'es').format(d);

  Future<void> _restaurar(Future<String?> Function() leer) async {
    final r = context.respaldo;
    String? texto;
    late Map<String, dynamic> info;
    final bien = await intentar(context, () async {
      try {
        texto = await leer();
      } on Aviso {
        rethrow;
      } catch (_) {
        throw Aviso('No se pudo abrir ese archivo. Si está en Drive, revisa el internet.');
      }
      if (texto != null) info = Respaldo.revisar(texto!);
    });
    if (!bien || texto == null || !mounted) return;
    final filas = info['filas'] as Map;
    final fecha = DateTime.tryParse('${info['fecha']}');
    if (!await confirmar(
      context,
      '¿Recuperar esta copia?',
      'Copia del ${_cuando(fecha)}, con ${filas['clientes']} clientes, ${filas['productos']} artículos y '
          '${filas['ventas']} ventas.\n\nReemplaza lo que hay ahora en la aplicación. '
          'Lo de ahora queda guardado en las copias del teléfono.',
      'Recuperar',
    )) {
      return;
    }
    if (!mounted) return;
    await intentar(context, () => r.restaurar(texto!), listo: 'Información recuperada.');
  }

  Future<void> _escogerInterna() async {
    final copias = await context.respaldo.copiasInternas();
    if (!mounted) return;
    final f = await showModalBottomSheet<File>(
      context: context,
      showDragHandle: true,
      builder: (c) => copias.isEmpty
          ? const SizedBox(
              height: 200,
              child: Vacio(Icons.folder_off, 'Todavía no hay copias en la aplicación.'),
            )
          : ListView(
              children: [
                for (final f in copias)
                  ListTile(
                    leading: const Icon(Icons.history),
                    title: Text(_cuando(f.lastModifiedSync())),
                    subtitle: Text(
                      p.basename(f.path).startsWith('antes')
                          ? 'Antes de recuperar otra copia'
                          : 'Copia diaria',
                    ),
                    onTap: () => Navigator.pop(c, f),
                  ),
              ],
            ),
    );
    if (f != null && mounted) await _restaurar(f.readAsString);
  }

  Future<void> _compartir() => intentar(context, () async {
    final r = context.respaldo;
    final f = File(p.join(Directory.systemTemp.path, 'mis-cobros-${claveFecha(DateTime.now())}.json'));
    await f.writeAsString(await r.exportar(), flush: true);
    await SharePlus.instance.share(
      ShareParams(
        files: [XFile(f.path, mimeType: 'application/json')],
        subject: 'Copia de Mis Cobros',
      ),
    );
  });

  @override
  Widget build(BuildContext context) {
    final r = context.respaldo;
    return Scaffold(
      appBar: AppBar(title: const Text('Copia de seguridad')),
      body: ListenableBuilder(
        listenable: r,
        builder: (context, _) => ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Card(
              color: r.uriNube == null || r.errorNube != null
                  ? context.colores.errorContainer
                  : context.colores.primaryContainer,
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      r.uriNube == null
                          ? 'Google Drive sin conectar'
                          : r.esDrive
                          ? 'Google Drive conectado'
                          : 'Copia conectada, pero no está en Drive',
                      style: context.textos.titleMedium,
                    ),
                    const SizedBox(height: 6),
                    Text(
                      r.uriNube == null
                          ? 'Toca el botón y, en la ventana que se abre, abre el menú de las tres rayitas, escoge Drive y luego Guardar. '
                                'Se hace una sola vez; de ahí en adelante la copia se actualiza sola.'
                          : 'Última copia: ${_cuando(r.ultimaNube)}'
                                '${r.esDrive ? '' : '\nEl archivo quedó en el teléfono: si se pierde, se pierde la copia. Vuelve a conectar y escoge Drive.'}'
                                '${r.errorNube == null ? '' : '\nNo se pudo guardar la última vez. Se vuelve a intentar al abrir la aplicación; si sigue así, vuelve a conectar.'}',
                    ),
                    const SizedBox(height: 12),
                    FilledButton.icon(
                      icon: const Icon(Icons.add_to_drive),
                      label: Text(r.uriNube == null ? 'Conectar Google Drive' : 'Volver a conectar'),
                      onPressed: () => intentar(context, () async {
                        if (await context.base.vacia()) {
                          throw Aviso(
                            'Primero recupera tu información o agrega un cliente; no hay nada que guardar.',
                          );
                        }
                        await r.conectarNube();
                      }),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 8),
            Renglon('En la aplicación', _cuando(r.ultimaLocal)),
            Renglon('En Descargas/MisCobros', r.enDescargas ? 'sí' : 'no'),
            const SizedBox(height: 8),
            OutlinedButton.icon(
              icon: const Icon(Icons.save),
              label: const Text('Guardar copia ahora'),
              onPressed: () => intentar(context, () async {
                if (await context.base.vacia()) throw Aviso('Todavía no hay información que guardar.');
                await r.ejecutar();
                if (r.errorNube != null) throw Aviso('Se guardó en el teléfono, pero no en Drive.');
              }, listo: 'Copia guardada.'),
            ),
            OutlinedButton.icon(
              icon: const Icon(Icons.share),
              label: const Text('Enviar copia por WhatsApp, correo…'),
              onPressed: _compartir,
            ),
            const Seccion('Recuperar información'),
            OutlinedButton.icon(
              icon: const Icon(Icons.cloud_download),
              label: const Text('Desde Drive o un archivo'),
              onPressed: () => _restaurar(r.telefono.abrirArchivo),
            ),
            OutlinedButton.icon(
              icon: const Icon(Icons.history),
              label: const Text('Desde una copia de la aplicación'),
              onPressed: _escogerInterna,
            ),
          ],
        ),
      ),
    );
  }
}
