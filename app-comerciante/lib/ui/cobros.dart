import 'package:material_ui/material_ui.dart';

import '../base.dart';
import '../logica.dart';
import 'abono.dart';
import 'comun.dart';
import 'venta.dart';

class Cobros extends StatefulWidget {
  const Cobros({super.key});
  @override
  State<Cobros> createState() => _CobrosState();
}

class _CobrosState extends State<Cobros> {
  /// null = todos los atrasados, sin importar el día.
  DateTime? _dia;
  bool _tocado = false;

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Cobros')),
    body: Vista(
      cargar: (b) async => (await b.pendientes(), await b.resumen(hoy)),
      builder: (context, d) {
        final (pendientes, r) = d;
        final dias = <DateTime>[];
        var f = hoy;
        while (dias.length < 4) {
          f = proximoDiaCobro(f, context.base.diasCobro);
          dias.add(f);
          f = sumarDias(f, 1);
        }
        if (!_tocado || (_dia != null && !dias.contains(_dia))) _dia = dias.first;
        final dia = _dia;
        int toca(Cuenta c) => dia == null ? c.atrasado(hoy) : c.debeHasta(dia);
        final lista = dia == null
            ? pendientes.where((c) => c.atrasado(hoy) > 0).toList()
            : Base.ruta(pendientes, dia);
        final pueblos = <String, List<Cuenta>>{};
        for (final c in lista) {
          (pueblos[c.pueblo.isEmpty ? 'Sin pueblo' : c.pueblo] ??= []).add(c);
        }
        final orden = pueblos.keys.toList()..sort();
        return Column(
          children: [
            SizedBox(
              height: 52,
              child: ListView(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(horizontal: 12),
                children: [
                  for (final (texto, valor) in [
                    for (final x in dias) (x == hoy ? 'Hoy' : mayuscula(fechaCorta(x)), x as DateTime?),
                    ('Todos los atrasados', null),
                  ])
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 4),
                      child: ChoiceChip(
                        label: Text(texto),
                        selected: _dia == valor,
                        onSelected: (_) => setState(() {
                          _tocado = true;
                          _dia = valor;
                        }),
                      ),
                    ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 8, 20, 4),
              child: Column(
                children: [
                  Renglon('Por cobrar', pesos(lista.fold(0, (s, c) => s + toca(c))), fuerte: true),
                  Renglon('Recibido hoy', pesos(r.cobradoHoy)),
                ],
              ),
            ),
            Expanded(
              child: lista.isEmpty
                  ? Vacio(
                      Icons.check_circle_outline,
                      dia == null ? 'Nadie está atrasado.' : 'No hay cobros para este día.',
                    )
                  : ListView(
                      padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
                      children: [
                        for (final p in orden) ...[
                          Seccion(
                            p,
                            extra: Text(
                              pesos(pueblos[p]!.fold(0, (s, c) => s + toca(c))),
                              style: context.textos.titleMedium,
                            ),
                          ),
                          for (final c in pueblos[p]!..sort((a, b) => a.cliente.compareTo(b.cliente)))
                            _Tarjeta(c, toca(c)),
                        ],
                      ],
                    ),
            ),
          ],
        );
      },
    ),
  );
}

class _Tarjeta extends StatelessWidget {
  const _Tarjeta(this.c, this.toca);
  final Cuenta c;
  final int toca;
  @override
  Widget build(BuildContext context) {
    final atrasado = c.atrasado(hoy);
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => context.abrir(DetalleVenta(c.id)),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 12, 12),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(c.cliente, style: context.textos.titleMedium),
                    Text(c.detalle, maxLines: 1, overflow: TextOverflow.ellipsis),
                    if (c.direccion.isNotEmpty)
                      Text(
                        c.direccion,
                        style: context.textos.bodySmall,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                      ),
                    Text('Saldo ${pesos(c.saldo)}', style: context.textos.bodySmall),
                    if (atrasado > 0)
                      Text(
                        'Atrasado ${pesos(atrasado)}',
                        style: TextStyle(color: context.colores.error, fontWeight: FontWeight.w600),
                      ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Column(
                children: [
                  Text(pesos(toca), style: context.textos.titleMedium?.copyWith(fontWeight: FontWeight.w700)),
                  const SizedBox(height: 4),
                  FilledButton(
                    onPressed: () => recibirAbono(context, c, sugerido: toca),
                    child: const Text('Cobrar'),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
