import 'package:material_ui/material_ui.dart';

import '../base.dart';
import '../logica.dart';
import 'comun.dart';

class Mercancia extends StatefulWidget {
  const Mercancia({super.key, this.escoger = false});
  final bool escoger;
  @override
  State<Mercancia> createState() => _MercanciaState();
}

class _MercanciaState extends State<Mercancia> {
  String _busca = '';

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(widget.escoger ? 'Escoge el artículo' : 'Mercancía')),
    floatingActionButton: FloatingActionButton.extended(
      heroTag: null,
      onPressed: () => context.abrir(const FormProducto()),
      icon: const Icon(Icons.add),
      label: const Text('Artículo'),
    ),
    body: Column(
      children: [
        Buscador('Nevera, marca o serial', (s) => setState(() => _busca = s)),
        Expanded(
          child: Vista(
            cargar: (b) => b.productos(),
            builder: (context, todos) {
              final l = todos
                  .where(
                    (p) =>
                        (!widget.escoger || p.cantidad > 0) &&
                        coincide(_busca, [p.nombre, p.marca, p.serial, p.usado ? 'usado' : 'nuevo']),
                  )
                  .toList();
              if (l.isEmpty) {
                return Vacio(
                  Icons.kitchen_outlined,
                  todos.isEmpty ? 'Agrega lo que tienes para vender.' : 'No hay artículos disponibles así.',
                );
              }
              return ListView.builder(
                padding: const EdgeInsets.only(bottom: 96),
                itemCount: l.length,
                itemBuilder: (_, i) {
                  final p = l[i];
                  return Fila2(
                    inicio: CircleAvatar(
                      backgroundColor: p.cantidad == 0 ? context.colores.errorContainer : null,
                      child: Text('${p.cantidad}'),
                    ),
                    titulo: p.titulo,
                    sub:
                        '${p.usado ? 'Usado' : 'Nuevo'} · te costó ${pesos(p.costo)}'
                        '${p.cantidad == 0 ? ' · agotado' : ''}',
                    valor: pesos(p.contado),
                    subValor: 'fiado ${pesos(p.fiado)}',
                    onTap: () =>
                        widget.escoger ? Navigator.pop(context, p) : context.abrir(DetalleProducto(p.id)),
                  );
                },
              );
            },
          ),
        ),
      ],
    ),
  );
}

class DetalleProducto extends StatelessWidget {
  const DetalleProducto(this.id, {super.key});
  final int id;

  @override
  Widget build(BuildContext context) => Vista(
    cargar: (b) async => (await b.producto(id), await b.movimientos(id)),
    builder: (context, d) {
      final (p, movs) = d;
      return Scaffold(
        appBar: AppBar(
          title: Text(p.titulo),
          actions: [
            IconButton(
              tooltip: 'Editar',
              icon: const Icon(Icons.edit),
              onPressed: () => context.abrir(FormProducto(producto: p)),
            ),
            IconButton(
              tooltip: 'Eliminar',
              icon: const Icon(Icons.delete_outline),
              onPressed: () async {
                if (!await confirmar(
                  context,
                  '¿Eliminar ${p.titulo}?',
                  'Queda en la papelera y lo puedes recuperar cuando quieras.',
                  'Eliminar',
                )) {
                  return;
                }
                if (!context.mounted) return;
                if (await intentar(
                      context,
                      () => context.base.eliminarProducto(id),
                      listo: 'Artículo enviado a la papelera.',
                    ) &&
                    context.mounted) {
                  Navigator.pop(context);
                }
              },
            ),
          ],
        ),
        body: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Renglon('Tienes', '${p.cantidad}', fuerte: true),
                    Renglon('Estado', p.usado ? 'Usado' : 'Nuevo'),
                    Renglon('Te costó (promedio)', pesos(p.costo)),
                    Renglon('Precio de contado', pesos(p.contado)),
                    Renglon('  ganas', pesos(p.contado - p.costo), color: context.colores.primary),
                    Renglon('Precio fiado', pesos(p.fiado)),
                    Renglon('  ganas', pesos(p.fiado - p.costo), color: context.colores.primary),
                    if (p.serial.isNotEmpty) Renglon('Serial', p.serial),
                    if (p.notas.isNotEmpty) Text(p.notas),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 12),
            Wrap(
              spacing: 10,
              runSpacing: 4,
              children: [
                FilledButton.icon(
                  icon: const Icon(Icons.add_shopping_cart),
                  label: const Text('Compré más'),
                  onPressed: () => context.abrir(FormCompra(p)),
                ),
                OutlinedButton(
                  onPressed: () => context.abrir(FormAjuste(p)),
                  child: const Text('Corregir cantidad'),
                ),
              ],
            ),
            const Seccion('Compras y correcciones'),
            for (final m in movs)
              ListTile(
                contentPadding: const EdgeInsets.symmetric(horizontal: 4),
                title: Text(
                  m['tipo'] == 'compra' ? 'Compra a ${pesos(m['costo'] as int)}' : 'Corrección de cantidad',
                ),
                subtitle: Text(
                  [
                    fechaAnio(leerFecha(m['fecha'] as String)),
                    if ((m['nota'] as String).isNotEmpty) m['nota'],
                  ].join(' · '),
                ),
                trailing: Text(
                  '${(m['cantidad'] as int) > 0 ? '+' : ''}${m['cantidad']}',
                  style: context.textos.titleMedium,
                ),
              ),
          ],
        ),
      );
    },
  );
}

class FormProducto extends StatefulWidget {
  const FormProducto({super.key, this.producto});
  final Producto? producto;
  @override
  State<FormProducto> createState() => _FormProductoState();
}

class _FormProductoState extends State<FormProducto> {
  late final p = widget.producto;
  late final _nombre = TextEditingController(text: p?.nombre);
  late final _marca = TextEditingController(text: p?.marca);
  late final _serial = TextEditingController(text: p?.serial);
  late final _notas = TextEditingController(text: p?.notas);
  late final _costo = TextEditingController(text: aCampo(p?.costo ?? 0));
  late final _contado = TextEditingController(text: aCampo(p?.contado ?? 0));
  late final _fiado = TextEditingController(text: aCampo(p?.fiado ?? 0));
  final _cantidad = TextEditingController(text: '1');
  late bool _usado = p?.usado ?? false;
  DateTime _fecha = hoy;

  String? _gana(TextEditingController c) {
    final v = leerPesos(c), costo = leerPesos(_costo);
    if (v == 0) return null;
    return v >= costo ? 'Ganas ${pesos(v - costo)}' : 'Pierdes ${pesos(costo - v)}';
  }

  @override
  Widget build(BuildContext context) => Formulario(
    titulo: p == null ? 'Nuevo artículo' : 'Editar artículo',
    campos: [
      TextField(
        controller: _nombre,
        textCapitalization: TextCapitalization.sentences,
        decoration: const InputDecoration(labelText: 'Artículo *', hintText: 'Nevera, lavadora, televisor…'),
      ),
      TextField(
        controller: _marca,
        textCapitalization: TextCapitalization.words,
        decoration: const InputDecoration(labelText: 'Marca y modelo'),
      ),
      SegmentedButton<bool>(
        segments: const [
          ButtonSegment(value: false, label: Text('Nuevo')),
          ButtonSegment(value: true, label: Text('Usado')),
        ],
        selected: {_usado},
        onSelectionChanged: (s) => setState(() => _usado = s.first),
      ),
      if (p == null) CampoNumero(_cantidad, '¿Cuántos tienes?'),
      CampoPesos(
        _costo,
        '¿Cuánto te costó cada uno?',
        ayuda: 'Incluye el arreglo o el transporte si los pagaste.',
        alCambiar: (_) => setState(() {}),
      ),
      CampoPesos(_contado, 'Precio de contado', ayuda: _gana(_contado), alCambiar: (_) => setState(() {})),
      CampoPesos(
        _fiado,
        'Precio fiado',
        ayuda: _gana(_fiado) ?? 'Si lo dejas vacío, queda igual al de contado.',
        alCambiar: (_) => setState(() {}),
      ),
      if (p == null) CampoFecha('Fecha de compra', _fecha, (d) => setState(() => _fecha = d), hasta: hoy),
      TextField(
        controller: _serial,
        decoration: const InputDecoration(labelText: 'Serial'),
      ),
      TextField(
        controller: _notas,
        minLines: 1,
        maxLines: 3,
        textCapitalization: TextCapitalization.sentences,
        decoration: const InputDecoration(labelText: 'Notas', hintText: 'Detalles, a quién se lo compraste…'),
      ),
    ],
    alGuardar: () async {
      final contado = leerPesos(_contado), fiado = leerPesos(_fiado);
      final datos = <String, Object?>{
        'nombre': _nombre.text.trim(), 'marca': _marca.text.trim(), 'serial': _serial.text.trim(), //
        'usado': _usado ? 1 : 0, 'costo': leerPesos(_costo), 'precio_contado': contado,
        'precio_fiado': fiado == 0 ? contado : fiado, 'notas': _notas.text.trim(),
      };
      final bien = await intentar(
        context,
        () => p == null
            ? context.base.crearProducto(datos, cantidad: int.tryParse(_cantidad.text) ?? 0, fecha: _fecha)
            : context.base.editarProducto(p!.id, datos),
        listo: 'Artículo guardado.',
      );
      if (bien && context.mounted) Navigator.pop(context);
    },
  );
}

class FormCompra extends StatefulWidget {
  const FormCompra(this.p, {super.key});
  final Producto p;
  @override
  State<FormCompra> createState() => _FormCompraState();
}

class _FormCompraState extends State<FormCompra> {
  final _cantidad = TextEditingController(text: '1');
  late final _costo = TextEditingController(text: aCampo(widget.p.costo));
  final _nota = TextEditingController();
  DateTime _fecha = hoy;
  @override
  Widget build(BuildContext context) => Formulario(
    titulo: 'Compré más: ${widget.p.titulo}',
    campos: [
      CampoNumero(_cantidad, '¿Cuántos compraste?'),
      CampoPesos(
        _costo,
        '¿Cuánto te costó cada uno?',
        ayuda: 'Si el precio cambió, el costo queda en el promedio de lo que tienes.',
      ),
      CampoFecha('Fecha', _fecha, (d) => setState(() => _fecha = d), hasta: hoy),
      TextField(
        controller: _nota,
        decoration: const InputDecoration(labelText: 'Nota (a quién, factura…)'),
      ),
    ],
    alGuardar: () async {
      final bien = await intentar(
        context,
        () => context.base.registrarCompra(
          widget.p.id,
          int.tryParse(_cantidad.text) ?? 0,
          leerPesos(_costo),
          _fecha,
          _nota.text.trim(),
        ),
        listo: 'Compra guardada.',
      );
      if (bien && context.mounted) Navigator.pop(context);
    },
  );
}

class FormAjuste extends StatefulWidget {
  const FormAjuste(this.p, {super.key});
  final Producto p;
  @override
  State<FormAjuste> createState() => _FormAjusteState();
}

class _FormAjusteState extends State<FormAjuste> {
  late final _cantidad = TextEditingController(text: '${widget.p.cantidad}');
  final _nota = TextEditingController();
  @override
  Widget build(BuildContext context) => Formulario(
    titulo: 'Corregir cantidad',
    campos: [
      Text('${widget.p.titulo}: la aplicación dice que tienes ${widget.p.cantidad}.'),
      CampoNumero(_cantidad, '¿Cuántos tienes de verdad?'),
      TextField(
        controller: _nota,
        decoration: const InputDecoration(labelText: '¿Por qué?', hintText: 'Se dañó, conté mal…'),
      ),
    ],
    alGuardar: () async {
      final n = int.tryParse(_cantidad.text);
      final bien = await intentar(context, () async {
        if (n == null) throw Aviso('Escribe la cantidad.');
        await context.base.ajustarCantidad(widget.p.id, n, _nota.text.trim());
      }, listo: 'Cantidad corregida.');
      if (bien && context.mounted) Navigator.pop(context);
    },
  );
}
