import 'package:material_ui/material_ui.dart';

import '../base.dart';
import '../logica.dart';
import 'comun.dart';
import 'vender.dart';
import 'venta.dart';

class Clientes extends StatefulWidget {
  const Clientes({super.key, this.escoger = false});

  /// Si es true, al tocar un cliente se devuelve a la pantalla anterior.
  final bool escoger;
  @override
  State<Clientes> createState() => _ClientesState();
}

class _ClientesState extends State<Clientes> {
  String _busca = '';

  Future<void> _nuevo() async {
    final id = await context.abrir<int>(const FormCliente());
    if (id == null || !mounted) return;
    if (!widget.escoger) return;
    final c = await context.base.cliente(id);
    if (mounted) Navigator.pop(context, c);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(widget.escoger ? 'Escoge el cliente' : 'Clientes')),
    floatingActionButton: FloatingActionButton.extended(
      heroTag: null,
      onPressed: _nuevo,
      icon: const Icon(Icons.person_add),
      label: const Text('Cliente'),
    ),
    body: Column(
      children: [
        Buscador('Nombre, pueblo o teléfono', (s) => setState(() => _busca = s)),
        Expanded(
          child: Vista(
            cargar: (b) => b.clientes(),
            builder: (context, todos) {
              final l = todos
                  .where((c) => coincide(_busca, [c.nombre, c.pueblo, c.telefono, c.cedula]))
                  .toList();
              if (l.isEmpty) {
                return Vacio(
                  Icons.people_outline,
                  todos.isEmpty ? 'Agrega tu primer cliente.' : 'No aparece ningún cliente así.',
                );
              }
              return ListView.builder(
                padding: const EdgeInsets.only(bottom: 96),
                itemCount: l.length,
                itemBuilder: (_, i) {
                  final c = l[i];
                  return ListTile(
                    leading: CircleAvatar(child: Text(c.nombre[0].toUpperCase())),
                    title: Text(c.nombre),
                    subtitle: c.pueblo.isEmpty ? null : Text(c.pueblo),
                    trailing: c.saldo == 0
                        ? const Text('Al día')
                        : Text(
                            pesos(c.saldo),
                            style: context.textos.titleMedium?.copyWith(fontWeight: FontWeight.w700),
                          ),
                    onTap: () =>
                        widget.escoger ? Navigator.pop(context, c) : context.abrir(DetalleCliente(c.id)),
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

class DetalleCliente extends StatelessWidget {
  const DetalleCliente(this.id, {super.key});
  final int id;

  @override
  Widget build(BuildContext context) => Vista(
    cargar: (b) async => (await b.cliente(id), await b.ventasDe(id)),
    builder: (context, d) {
      final (c, ventas) = d;
      final atrasado = ventas.fold(0, (s, v) => s + v.atrasado(hoy));
      return Scaffold(
        appBar: AppBar(
          title: Text(c.nombre),
          actions: [
            IconButton(
              tooltip: 'Editar',
              icon: const Icon(Icons.edit),
              onPressed: () => context.abrir(FormCliente(cliente: c)),
            ),
            IconButton(
              tooltip: 'Eliminar',
              icon: const Icon(Icons.delete_outline),
              onPressed: () async {
                if (!await confirmar(
                  context,
                  '¿Eliminar a ${c.nombre}?',
                  'Queda en la papelera y lo puedes recuperar cuando quieras.',
                  'Eliminar',
                )) {
                  return;
                }
                if (!context.mounted) return;
                if (await intentar(
                      context,
                      () => context.base.eliminarCliente(id),
                      listo: 'Cliente enviado a la papelera.',
                    ) &&
                    context.mounted) {
                  Navigator.pop(context);
                }
              },
            ),
          ],
        ),
        floatingActionButton: FloatingActionButton.extended(
          onPressed: () => context.abrir(Vender(cliente: c)),
          icon: const Icon(Icons.point_of_sale),
          label: const Text('Vender'),
        ),
        body: ListView(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 96),
          children: [
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Renglon('Debe', pesos(c.saldo), fuerte: true),
                    if (atrasado > 0) Renglon('Atrasado', pesos(atrasado), color: context.colores.error),
                    if (c.diaCobro != null) Renglon('Día de cobro', mayuscula(nombreDia(c.diaCobro!))),
                    for (final t in [
                      if (c.cedula.isNotEmpty) 'Cédula ${c.cedula}',
                      if (c.telefono.isNotEmpty) 'Tel. ${c.telefono}',
                      [c.pueblo, c.direccion].where((s) => s.isNotEmpty).join(' · '),
                      c.notas,
                    ])
                      if (t.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Text(t)),
                    if (c.telefono.isNotEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 12),
                        child: Wrap(
                          spacing: 8,
                          children: [
                            OutlinedButton.icon(
                              icon: const Icon(Icons.call),
                              label: const Text('Llamar'),
                              onPressed: () => context.respaldo.telefono.abrirEnlace('tel:${c.telefono}'),
                            ),
                            OutlinedButton.icon(
                              icon: const Icon(Icons.chat),
                              label: const Text('WhatsApp'),
                              onPressed: () => context.respaldo.telefono.abrirEnlace(
                                enlaceWhatsApp(
                                  c.telefono,
                                  c.saldo > 0
                                      ? 'Hola ${c.nombre}, le recuerdo que su saldo pendiente es de ${pesos(c.saldo)}.'
                                      : 'Hola ${c.nombre}',
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                  ],
                ),
              ),
            ),
            Seccion(
              'Compras y deudas',
              extra: TextButton(
                onPressed: () => context.abrir(Vender(cliente: c, saldoAnterior: true)),
                child: const Text('+ Deuda anterior'),
              ),
            ),
            if (ventas.isEmpty) const Text('Todavía no le has vendido nada.'),
            for (final v in ventas) TarjetaVenta(v, conCliente: false),
          ],
        ),
      );
    },
  );
}

class FormCliente extends StatefulWidget {
  const FormCliente({super.key, this.cliente});
  final Cliente? cliente;
  @override
  State<FormCliente> createState() => _FormClienteState();
}

class _FormClienteState extends State<FormCliente> {
  late final c = widget.cliente;
  late final _nombre = TextEditingController(text: c?.nombre);
  late final _telefono = TextEditingController(text: c?.telefono);
  late final _pueblo = TextEditingController(text: c?.pueblo);
  late final _direccion = TextEditingController(text: c?.direccion);
  late final _cedula = TextEditingController(text: c?.cedula);
  late final _notas = TextEditingController(text: c?.notas);
  late int? _dia = c?.diaCobro;

  @override
  Widget build(BuildContext context) {
    final dias = {...context.base.diasCobro, ?_dia}.toList()..sort();
    return Formulario(
      titulo: c == null ? 'Nuevo cliente' : 'Editar cliente',
      campos: [
        TextField(
          controller: _nombre,
          textCapitalization: TextCapitalization.words,
          decoration: const InputDecoration(labelText: 'Nombre *'),
        ),
        TextField(
          controller: _telefono,
          keyboardType: TextInputType.phone,
          decoration: const InputDecoration(labelText: 'Teléfono'),
        ),
        Vista(
          cargar: (b) async => {
            for (final c in await b.clientes())
              if (c.pueblo.isNotEmpty) c.pueblo,
          }.toList()..sort(),
          builder: (context, pueblos) => Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              TextField(
                controller: _pueblo,
                textCapitalization: TextCapitalization.words,
                decoration: const InputDecoration(labelText: 'Pueblo'),
              ),
              if (pueblos.isNotEmpty)
                Wrap(
                  spacing: 6,
                  children: [
                    for (final p in pueblos.take(12))
                      ActionChip(label: Text(p), onPressed: () => _pueblo.text = p),
                  ],
                ),
            ],
          ),
        ),
        TextField(
          controller: _direccion,
          textCapitalization: TextCapitalization.sentences,
          decoration: const InputDecoration(labelText: 'Dirección o cómo llegar'),
        ),
        Text('¿Qué día le cobras?', style: context.textos.titleSmall),
        Wrap(
          spacing: 8,
          children: [
            for (final d in dias)
              ChoiceChip(
                label: Text(mayuscula(nombreDia(d))),
                selected: _dia == d,
                onSelected: (_) => setState(() => _dia = d),
              ),
            ChoiceChip(
              label: const Text('Cualquiera'),
              selected: _dia == null,
              onSelected: (_) => setState(() => _dia = null),
            ),
          ],
        ),
        TextField(
          controller: _cedula,
          keyboardType: TextInputType.number,
          decoration: const InputDecoration(labelText: 'Cédula'),
        ),
        TextField(
          controller: _notas,
          maxLines: 3,
          minLines: 1,
          textCapitalization: TextCapitalization.sentences,
          decoration: const InputDecoration(labelText: 'Notas'),
        ),
      ],
      alGuardar: () async {
        int? id;
        final bien = await intentar(context, () async {
          id = await context.base.guardarCliente({
            'nombre': _nombre.text.trim(), 'telefono': _telefono.text.trim(), //
            'pueblo': _pueblo.text.trim(), 'direccion': _direccion.text.trim(),
            'cedula': _cedula.text.trim(), 'notas': _notas.text.trim(), 'dia_cobro': _dia,
          }, id: c?.id);
        }, listo: 'Cliente guardado.');
        if (bien && context.mounted) Navigator.pop(context, id);
      },
    );
  }
}
