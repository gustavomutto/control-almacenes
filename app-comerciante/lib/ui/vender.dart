import 'package:material_ui/material_ui.dart';

import '../base.dart';
import '../logica.dart';
import 'clientes.dart';
import 'comun.dart';
import 'mercancia.dart';
import 'venta.dart';

class Vender extends StatefulWidget {
  const Vender({super.key, this.cliente, this.saldoAnterior = false});
  final Cliente? cliente;

  /// Registrar lo que el cliente ya debía antes de usar la aplicación.
  final bool saldoAnterior;
  @override
  State<Vender> createState() => _VenderState();
}

class _Linea {
  _Linea(this.producto, int precio) : precio = TextEditingController(text: aCampo(precio));
  final Producto producto;
  final TextEditingController precio;
  int cantidad = 1;
  bool editado = false;
}

class _VenderState extends State<Vender> {
  late Cliente? _cliente = widget.cliente;
  late bool _fiado = widget.saldoAnterior || widget.cliente != null;
  final _lineas = <_Linea>[];
  final _deuda = TextEditingController(), _inicial = TextEditingController();
  final _interes = TextEditingController(), _porcentaje = TextEditingController();
  final _cuotas = TextEditingController(text: '4'), _notas = TextEditingController();
  String _tipoInteres = 'no', _metodo = 'Efectivo';
  Frecuencia _frecuencia = Frecuencia.semanal;
  DateTime _fecha = hoy;
  DateTime? _primeraElegida;

  bool get _saldo => widget.saldoAnterior;
  int get _subtotal =>
      _saldo ? leerPesos(_deuda) : _lineas.fold(0, (s, l) => s + l.cantidad * leerPesos(l.precio));
  int get _financiado => _subtotal - leerPesos(_inicial);
  int get _valorInteres => switch (_tipoInteres) {
    'fijo' => leerPesos(_interes),
    'porcentaje' => interesPorcentaje(
      _financiado < 0 ? 0 : _financiado,
      double.tryParse(_porcentaje.text.replaceAll(',', '.')) ?? 0,
    ),
    _ => 0,
  };
  List<int> get _dias => _cliente?.diaCobro != null ? [_cliente!.diaCobro!] : context.base.diasCobro;
  DateTime get _primera =>
      _primeraElegida ??
      (_saldo ? proximoDiaCobro(hoy, _dias) : primeraCuotaSugerida(_fecha, _frecuencia, _dias));

  void _r([_]) => setState(() {});

  Future<void> _agregar() async {
    final p = await context.abrir<Producto>(const Mercancia(escoger: true));
    if (p == null) return;
    setState(() {
      final ya = _lineas.where((l) => l.producto.id == p.id).firstOrNull;
      if (ya == null) {
        _lineas.add(_Linea(p, _fiado ? p.fiado : p.contado));
      } else if (ya.cantidad < p.cantidad) {
        ya.cantidad++;
      }
    });
  }

  Future<void> _guardar() async {
    int? id;
    final bien = await intentar(context, () async {
      id = await context.base.registrarVenta(
        tipo: _saldo ? 'saldo' : (_fiado ? 'fiado' : 'contado'),
        fecha: _fecha,
        clienteId: _cliente?.id,
        items: [for (final l in _lineas) ItemVenta(l.producto, l.cantidad, leerPesos(l.precio))],
        saldoAnterior: leerPesos(_deuda),
        interes: _fiado ? _valorInteres : 0,
        inicial: _fiado ? leerPesos(_inicial) : 0,
        metodo: _metodo,
        frecuencia: _frecuencia,
        numCuotas: int.tryParse(_cuotas.text) ?? 0,
        primera: _primera,
        notas: _notas.text,
      );
    }, listo: _saldo ? 'Deuda guardada.' : 'Venta guardada.');
    if (bien && mounted) {
      await Navigator.of(context).pushReplacement(MaterialPageRoute(builder: (_) => DetalleVenta(id!)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final plan = planCuotas(
      _financiado + _valorInteres,
      int.tryParse(_cuotas.text) ?? 0,
      _primera,
      _frecuencia,
    );
    return Formulario(
      titulo: _saldo ? 'Deuda anterior' : 'Nueva venta',
      boton: _saldo ? 'Guardar deuda' : 'Guardar venta · ${pesos(_subtotal + (_fiado ? _valorInteres : 0))}',
      campos: [
        if (_saldo)
          const Text(
            'Para pasar lo que el cliente ya te debía. No cuenta como venta del mes ni toca la mercancía.',
          )
        else
          SegmentedButton<bool>(
            segments: const [
              ButtonSegment(value: false, label: Text('De contado'), icon: Icon(Icons.payments)),
              ButtonSegment(value: true, label: Text('Fiado'), icon: Icon(Icons.event_repeat)),
            ],
            selected: {_fiado},
            onSelectionChanged: (s) => setState(() {
              _fiado = s.first;
              for (final l in _lineas) {
                if (!l.editado) l.precio.text = aCampo(_fiado ? l.producto.fiado : l.producto.contado);
              }
            }),
          ),
        Card(
          margin: EdgeInsets.zero,
          child: ListTile(
            leading: const Icon(Icons.person),
            title: Text(_cliente?.nombre ?? 'Escoger cliente'),
            subtitle: Text(
              _cliente != null
                  ? [
                      if (_cliente!.pueblo.isNotEmpty) _cliente!.pueblo,
                      if (_cliente!.saldo > 0) 'ya debe ${pesos(_cliente!.saldo)}',
                    ].join(' · ')
                  : (_fiado ? 'Obligatorio para fiar' : 'Opcional'),
            ),
            trailing: const Icon(Icons.chevron_right),
            onTap: () async {
              final c = await context.abrir<Cliente>(const Clientes(escoger: true));
              if (c != null) setState(() => _cliente = c);
            },
          ),
        ),
        if (_saldo)
          CampoPesos(_deuda, '¿Cuánto te debe hoy?', alCambiar: _r)
        else ...[
          for (final l in _lineas) _linea(l),
          OutlinedButton.icon(
            onPressed: _agregar,
            icon: const Icon(Icons.add),
            label: const Text('Agregar artículo'),
          ),
        ],
        if (_fiado) ..._campos(plan),
        if (!_fiado) Metodo(_metodo, (m) => setState(() => _metodo = m)),
        if (!_saldo) CampoFecha('Fecha de la venta', _fecha, (d) => setState(() => _fecha = d), hasta: hoy),
        TextField(
          controller: _notas,
          textCapitalization: TextCapitalization.sentences,
          decoration: const InputDecoration(labelText: 'Notas (garantía, acuerdos…)'),
        ),
      ],
      alGuardar: _guardar,
    );
  }

  List<Widget> _campos(List<Cuota> plan) => [
    if (!_saldo) CampoPesos(_inicial, 'Cuota inicial (si dio algo)', alCambiar: _r),
    if (!_saldo && leerPesos(_inicial) > 0) Metodo(_metodo, (m) => setState(() => _metodo = m)),
    Text('¿Cada cuánto paga?', style: context.textos.titleSmall),
    Wrap(
      spacing: 8,
      children: [
        for (final f in Frecuencia.values)
          ChoiceChip(
            label: Text(f.etiqueta),
            selected: _frecuencia == f,
            onSelected: (_) => setState(() {
              _frecuencia = f;
              _primeraElegida = null;
            }),
          ),
      ],
    ),
    CampoNumero(_cuotas, '¿En cuántas cuotas?', alCambiar: _r),
    if (!_saldo) ...[
      Text('Interés', style: context.textos.titleSmall),
      Wrap(
        spacing: 8,
        children: [
          for (final (v, t) in [('no', 'Sin interés'), ('porcentaje', 'Porcentaje'), ('fijo', 'Valor fijo')])
            ChoiceChip(
              label: Text(t),
              selected: _tipoInteres == v,
              onSelected: (_) => setState(() => _tipoInteres = v),
            ),
        ],
      ),
      if (_tipoInteres == 'porcentaje') ...[
        CampoNumero(_porcentaje, 'Porcentaje, una sola vez (%)', decimal: true, alCambiar: _r),
        Text('Se cobra una vez sobre lo que queda debiendo: ${pesos(_valorInteres)}'),
      ],
      if (_tipoInteres == 'fijo') CampoPesos(_interes, 'Interés en pesos', alCambiar: _r),
    ],
    CampoFecha('Primera cuota', _primera, (d) => setState(() => _primeraElegida = d)),
    if (plan.isNotEmpty)
      Card(
        margin: EdgeInsets.zero,
        color: context.colores.secondaryContainer,
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            children: [
              Renglon('Queda debiendo', pesos(_financiado + _valorInteres), fuerte: true),
              for (final c in plan.length <= 6 ? plan : [...plan.take(4), plan.last])
                Renglon('${c.numero}. ${mayuscula(fechaCorta(c.vence))}', pesos(c.valor)),
              if (plan.length > 6) Text('… ${plan.length} cuotas en total'),
            ],
          ),
        ),
      ),
  ];

  Widget _linea(_Linea l) => Card(
    margin: EdgeInsets.zero,
    child: Padding(
      padding: const EdgeInsets.fromLTRB(16, 8, 8, 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(child: Text(l.producto.titulo, style: context.textos.titleMedium)),
              IconButton(
                tooltip: 'Quitar',
                onPressed: () => setState(() => _lineas.remove(l)),
                icon: const Icon(Icons.close),
              ),
            ],
          ),
          Text(
            'Te costó ${pesos(l.producto.costo)} · tienes ${l.producto.cantidad}',
            style: context.textos.bodySmall,
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: CampoPesos(l.precio, 'Precio', alCambiar: (_) => setState(() => l.editado = true)),
              ),
              IconButton(
                tooltip: 'Menos',
                onPressed: l.cantidad > 1 ? () => setState(() => l.cantidad--) : null,
                icon: const Icon(Icons.remove_circle_outline),
              ),
              Text('${l.cantidad}', style: context.textos.titleLarge),
              IconButton(
                tooltip: 'Más',
                onPressed: l.cantidad < l.producto.cantidad ? () => setState(() => l.cantidad++) : null,
                icon: const Icon(Icons.add_circle_outline),
              ),
            ],
          ),
        ],
      ),
    ),
  );
}
