import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import 'package:share_plus/share_plus.dart';

import '../base.dart';
import '../logica.dart';
import '../respaldo.dart';

/// Da acceso a los datos desde cualquier pantalla.
class Datos extends InheritedWidget {
  const Datos({super.key, required this.base, required this.respaldo, required super.child});
  final Base base;
  final Respaldo respaldo;
  static Datos de(BuildContext c) => c.getInheritedWidgetOfExactType<Datos>()!;
  @override
  bool updateShouldNotify(Datos old) => false;
}

extension Atajos on BuildContext {
  Base get base => Datos.de(this).base;
  Respaldo get respaldo => Datos.de(this).respaldo;
  ColorScheme get colores => Theme.of(this).colorScheme;
  TextTheme get textos => Theme.of(this).textTheme;
  Future<T?> abrir<T>(Widget w) => Navigator.of(this).push<T>(MaterialPageRoute(builder: (_) => w));
}

DateTime Function() reloj = DateTime.now;
DateTime get hoy => soloFecha(reloj());
String fechaCorta(DateTime d) => DateFormat("EEE d 'de' MMM", 'es').format(d);
String fechaLarga(DateTime d) => DateFormat("EEEE d 'de' MMMM", 'es').format(d);
String fechaAnio(DateTime d) => DateFormat("d MMM y", 'es').format(d);
String mayuscula(String s) => s.isEmpty ? s : s[0].toUpperCase() + s.substring(1);

/// Carga datos y los vuelve a cargar cada vez que algo cambia.
class Vista<T> extends StatefulWidget {
  const Vista({super.key, required this.cargar, required this.builder});
  final Future<T> Function(Base) cargar;
  final Widget Function(BuildContext, T) builder;
  @override
  State<Vista<T>> createState() => _VistaState<T>();
}

class _VistaState<T> extends State<Vista<T>> {
  Base? _base;
  T? _dato;
  Object? _error;
  bool _listo = false;
  int _turno = 0;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_base == null) {
      _base = context.base..addListener(_cargar);
      _cargar();
    }
  }

  Future<void> _cargar() async {
    final turno = ++_turno;
    try {
      final d = await widget.cargar(_base!);
      if (!mounted || turno != _turno) return;
      setState(() {
        _dato = d;
        _error = null;
        _listo = true;
      });
    } catch (e) {
      if (mounted && turno == _turno) setState(() => _error = e);
    }
  }

  @override
  void dispose() {
    _base?.removeListener(_cargar);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_error != null) return Center(child: Text('No se pudo cargar: $_error'));
    if (!_listo) return const Center(child: CircularProgressIndicator());
    return widget.builder(context, _dato as T);
  }
}

/// Ejecuta algo y muestra el aviso si una regla no lo permite.
Future<bool> intentar(BuildContext c, Future<void> Function() f, {String? listo}) async {
  final m = ScaffoldMessenger.of(c);
  String? mensaje = listo;
  var bien = true;
  try {
    await f();
  } on Aviso catch (e) {
    mensaje = e.mensaje;
    bien = false;
  } catch (e) {
    mensaje = 'No se pudo guardar: $e';
    bien = false;
  }
  if (mensaje != null) {
    m
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(mensaje)));
  }
  return bien;
}

Future<bool> confirmar(BuildContext c, String titulo, String texto, String accion) async =>
    await showDialog<bool>(
      context: c,
      builder: (c) => AlertDialog(
        title: Text(titulo),
        content: Text(texto),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: const Text('No')),
          FilledButton(onPressed: () => Navigator.pop(c, true), child: Text(accion)),
        ],
      ),
    ) ??
    false;

Future<void> compartirTexto(String t) => SharePlus.instance.share(ShareParams(text: t));

/// Enlace de WhatsApp; a los celulares colombianos de 10 dígitos les pone el 57.
String enlaceWhatsApp(String telefono, String texto) {
  var n = telefono.replaceAll(RegExp(r'\D'), '');
  if (n.length == 10) n = '57$n';
  return 'https://wa.me/$n?text=${Uri.encodeComponent(texto)}';
}

class _Miles extends TextInputFormatter {
  @override
  TextEditingValue formatEditUpdate(TextEditingValue a, TextEditingValue b) {
    final n = int.tryParse(b.text.replaceAll(RegExp(r'\D'), ''));
    final t = n == null ? '' : NumberFormat.decimalPattern('es_CO').format(n);
    return TextEditingValue(
      text: t,
      selection: TextSelection.collapsed(offset: t.length),
    );
  }
}

int leerPesos(TextEditingController c) => int.tryParse(c.text.replaceAll('.', '')) ?? 0;
String aCampo(int v) => v == 0 ? '' : NumberFormat.decimalPattern('es_CO').format(v);

class CampoPesos extends StatelessWidget {
  const CampoPesos(
    this.control,
    this.etiqueta, {
    super.key,
    this.alCambiar,
    this.autofocus = false,
    this.ayuda,
  });
  final TextEditingController control;
  final String etiqueta;
  final String? ayuda;
  final ValueChanged<String>? alCambiar;
  final bool autofocus;
  @override
  Widget build(BuildContext context) => TextField(
    controller: control,
    autofocus: autofocus,
    keyboardType: TextInputType.number,
    inputFormatters: [LengthLimitingTextInputFormatter(13), _Miles()],
    onChanged: alCambiar,
    decoration: InputDecoration(labelText: etiqueta, prefixText: '\$ ', helperText: ayuda, helperMaxLines: 2),
  );
}

class CampoNumero extends StatelessWidget {
  const CampoNumero(this.control, this.etiqueta, {super.key, this.alCambiar, this.decimal = false});
  final TextEditingController control;
  final String etiqueta;
  final ValueChanged<String>? alCambiar;
  final bool decimal;
  @override
  Widget build(BuildContext context) => TextField(
    controller: control,
    keyboardType: TextInputType.numberWithOptions(decimal: decimal),
    inputFormatters: [
      LengthLimitingTextInputFormatter(5),
      FilteringTextInputFormatter.allow(RegExp(decimal ? '[0-9.,]' : '[0-9]')),
    ],
    onChanged: alCambiar,
    decoration: InputDecoration(labelText: etiqueta),
  );
}

class CampoFecha extends StatelessWidget {
  const CampoFecha(this.etiqueta, this.fecha, this.alCambiar, {super.key, this.desde, this.hasta});
  final String etiqueta;
  final DateTime fecha;
  final DateTime? desde, hasta;
  final ValueChanged<DateTime> alCambiar;
  @override
  Widget build(BuildContext context) => InkWell(
    borderRadius: BorderRadius.circular(12),
    onTap: () async {
      final d = await showDatePicker(
        context: context,
        initialDate: fecha,
        firstDate: desde ?? DateTime(2015),
        lastDate: hasta ?? DateTime(2100),
      );
      if (d != null) alCambiar(d);
    },
    child: InputDecorator(
      decoration: InputDecoration(labelText: etiqueta, suffixIcon: const Icon(Icons.calendar_month)),
      child: Text(mayuscula(DateFormat("EEEE d 'de' MMMM y", 'es').format(fecha))),
    ),
  );
}

class Metodo extends StatelessWidget {
  const Metodo(this.valor, this.alCambiar, {super.key});
  final String valor;
  final ValueChanged<String> alCambiar;
  @override
  Widget build(BuildContext context) => SegmentedButton<String>(
    segments: const [
      ButtonSegment(value: 'Efectivo', label: Text('Efectivo')),
      ButtonSegment(value: 'Transferencia', label: Text('Nequi / transf.')),
    ],
    selected: {valor},
    showSelectedIcon: false,
    onSelectionChanged: (s) => alCambiar(s.first),
  );
}

class Buscador extends StatelessWidget {
  const Buscador(this.pista, this.alCambiar, {super.key});
  final String pista;
  final ValueChanged<String> alCambiar;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
    child: TextField(
      onChanged: alCambiar,
      decoration: InputDecoration(hintText: pista, prefixIcon: const Icon(Icons.search)),
    ),
  );
}

String _plano(String s) {
  const de = 'áéíóúüñ', a = 'aeiouun';
  var r = s.toLowerCase();
  for (var i = 0; i < de.length; i++) {
    r = r.replaceAll(de[i], a[i]);
  }
  return r;
}

/// Busca sin importar tildes ni mayúsculas; todas las palabras deben estar.
bool coincide(String busca, List<String> en) {
  final t = _plano(en.join(' '));
  return _plano(busca).split(' ').every(t.contains);
}

class Vacio extends StatelessWidget {
  const Vacio(this.icono, this.texto, {super.key});
  final IconData icono;
  final String texto;
  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(40),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icono, size: 56, color: context.colores.outline),
          const SizedBox(height: 12),
          Text(texto, textAlign: TextAlign.center, style: context.textos.bodyLarge),
        ],
      ),
    ),
  );
}

class Seccion extends StatelessWidget {
  const Seccion(this.texto, {super.key, this.extra});
  final String texto;
  final Widget? extra;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.fromLTRB(4, 20, 4, 8),
    child: Row(
      children: [
        Expanded(child: Text(texto, style: context.textos.titleMedium)),
        ?extra,
      ],
    ),
  );
}

class Renglon extends StatelessWidget {
  const Renglon(this.a, this.b, {super.key, this.fuerte = false, this.color});
  final String a, b;
  final bool fuerte;
  final Color? color;
  @override
  Widget build(BuildContext context) {
    final e = (fuerte ? context.textos.titleMedium : context.textos.bodyLarge)?.copyWith(
      color: color,
      fontWeight: fuerte ? FontWeight.w700 : null,
    );
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        children: [
          Expanded(child: Text(a, style: e)),
          const SizedBox(width: 12),
          Text(b, style: e),
        ],
      ),
    );
  }
}

/// Columna con espacio entre campos, para formularios.
class Formulario extends StatelessWidget {
  const Formulario({
    super.key,
    required this.titulo,
    required this.campos,
    required this.alGuardar,
    this.boton = 'Guardar',
    this.acciones,
  });
  final String titulo, boton;
  final List<Widget> campos;
  final List<Widget>? acciones;
  final Future<void> Function() alGuardar;
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(titulo), actions: acciones),
    body: ListView.separated(
      padding: const EdgeInsets.all(16),
      itemCount: campos.length,
      separatorBuilder: (_, _) => const SizedBox(height: 14),
      itemBuilder: (_, i) => campos[i],
    ),
    bottomNavigationBar: SafeArea(
      minimum: const EdgeInsets.fromLTRB(16, 8, 16, 12),
      child: Padding(
        padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
        child: BotonGuardar(boton, alGuardar),
      ),
    ),
  );
}

/// Botón que no se puede tocar dos veces mientras guarda.
class BotonGuardar extends StatefulWidget {
  const BotonGuardar(this.texto, this.accion, {super.key});
  final String texto;
  final Future<void> Function() accion;
  @override
  State<BotonGuardar> createState() => _BotonGuardarState();
}

class _BotonGuardarState extends State<BotonGuardar> {
  bool _ocupado = false;
  @override
  Widget build(BuildContext context) => FilledButton(
    style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(52)),
    onPressed: _ocupado
        ? null
        : () async {
            setState(() => _ocupado = true);
            try {
              await widget.accion();
            } finally {
              if (mounted) setState(() => _ocupado = false);
            }
          },
    child: Text(widget.texto, style: const TextStyle(fontSize: 17)),
  );
}

/// Renglón de lista con dos líneas a cada lado; crece si el teléfono usa letra
/// grande (el trailing de ListTile no crece).
class Fila2 extends StatelessWidget {
  const Fila2({
    super.key,
    this.inicio,
    required this.titulo,
    required this.sub,
    required this.valor,
    this.subValor,
    this.color,
    this.onTap,
  });
  final Widget? inicio;
  final String titulo, sub, valor;
  final String? subValor;
  final Color? color;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => InkWell(
    onTap: onTap,
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      child: Row(
        children: [
          if (inicio != null) Padding(padding: const EdgeInsets.only(right: 14), child: inicio),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(titulo, style: context.textos.bodyLarge),
                Text(sub, style: context.textos.bodySmall),
              ],
            ),
          ),
          const SizedBox(width: 10),
          Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(valor, style: context.textos.titleMedium),
              if (subValor != null) Text(subValor!, style: context.textos.bodySmall?.copyWith(color: color)),
            ],
          ),
        ],
      ),
    ),
  );
}
