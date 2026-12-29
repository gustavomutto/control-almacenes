import 'package:material_ui/material_ui.dart';

import '../base.dart';
import '../logica.dart';
import 'abono.dart';
import 'comun.dart';

class TarjetaVenta extends StatelessWidget {
  const TarjetaVenta(this.v, {super.key, this.conCliente = true});
  final Cuenta v;
  final bool conCliente;
  @override
  Widget build(BuildContext context) {
    final atrasado = v.atrasado(hoy);
    final (estado, color) = v.anulada
        ? ('Anulada', context.colores.outline)
        : v.saldo == 0
        ? ('Pagada', context.colores.primary)
        : atrasado > 0
        ? ('Atrasado ${pesos(atrasado)}', context.colores.error)
        : ('Debe ${pesos(v.saldo)}', context.colores.onSurface);
    return Card(
      clipBehavior: Clip.antiAlias,
      child: Fila2(
        titulo: conCliente ? v.cliente : v.detalle,
        sub: '${conCliente ? '${v.detalle}\n' : ''}${fechaAnio(v.fecha)}',
        valor: pesos(v.total),
        subValor: estado,
        color: color,
        onTap: () => context.abrir(DetalleVenta(v.id)),
      ),
    );
  }
}

class Ventas extends StatelessWidget {
  const Ventas({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Historial de ventas')),
    body: Vista(
      cargar: (b) => b.ventas(),
      builder: (_, l) => l.isEmpty
          ? const Vacio(Icons.receipt_long, 'Todavía no hay ventas.')
          : ListView.builder(
              padding: const EdgeInsets.all(12),
              itemCount: l.length,
              itemBuilder: (_, i) => TarjetaVenta(l[i]),
            ),
    ),
  );
}

class DetalleVenta extends StatelessWidget {
  const DetalleVenta(this.id, {super.key});
  final int id;

  String _estadoCuenta(BuildContext context, Cuenta v) => [
    if (context.base.negocio.isNotEmpty) '*${context.base.negocio}*',
    'Estado de cuenta de ${v.cliente}',
    '${v.detalle} (${fechaAnio(v.fecha)})',
    'Total: ${pesos(v.total)}',
    'Pagado: ${pesos(v.abonado)}',
    'Debe: ${pesos(v.saldo)}',
    if (v.proxima != null) 'Próxima cuota: ${pesos(v.proxima!.falta)} el ${fechaLarga(v.proxima!.vence)}',
  ].join('\n');

  @override
  Widget build(BuildContext context) => Vista(
    cargar: (b) async => (await b.venta(id), await b.itemsDe(id), await b.abonosDe(id)),
    builder: (context, d) {
      final (v, items, abonos) = d;
      final cs = context.colores;
      final ganancia =
          v.total - items.fold<int>(0, (s, i) => s + (i['cantidad'] as int) * (i['costo'] as int));
      return Scaffold(
        appBar: AppBar(
          title: Text(v.cliente),
          actions: [
            if (!v.anulada)
              IconButton(
                tooltip: 'Compartir',
                icon: const Icon(Icons.share),
                onPressed: () => compartirTexto(_estadoCuenta(context, v)),
              ),
            if (!v.anulada)
              IconButton(
                tooltip: 'Anular',
                icon: const Icon(Icons.block),
                onPressed: () async {
                  final ok = await confirmar(
                    context,
                    v.tipo == 'saldo' ? '¿Anular esta deuda?' : '¿Anular esta venta?',
                    [
                      if (v.tipo != 'saldo') 'La mercancía vuelve a tu inventario.',
                      if (v.abonado > 0) 'También se anulan los pagos recibidos (${pesos(v.abonado)}).',
                      'Queda en el historial como anulada y no se puede deshacer.',
                    ].join(' '),
                    'Anular',
                  );
                  if (ok && context.mounted) {
                    await intentar(context, () => context.base.anularVenta(id), listo: 'Anulada.');
                  }
                },
              ),
          ],
        ),
        bottomNavigationBar: v.saldo > 0
            ? SafeArea(
                minimum: const EdgeInsets.fromLTRB(16, 8, 16, 12),
                child: BotonGuardar(
                  'Recibir pago',
                  () => recibirAbono(context, v, sugerido: v.debeHasta(hoy)),
                ),
              )
            : null,
        body: ListView(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
          children: [
            if (v.anulada)
              Card(
                color: cs.errorContainer,
                child: const ListTile(
                  leading: Icon(Icons.block),
                  title: Text('Anulada: no cuenta en ninguna suma'),
                ),
              ),
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(mayuscula(fechaLarga(v.fecha)), style: context.textos.bodyMedium),
                    const SizedBox(height: 6),
                    for (final i in items)
                      Renglon(
                        '${(i['cantidad'] as int) > 1 ? '${i['cantidad']} × ' : ''}${i['descripcion']}',
                        pesos((i['cantidad'] as int) * (i['precio'] as int)),
                      ),
                    if (v.interes > 0) Renglon('Interés', pesos(v.interes)),
                    const Divider(),
                    Renglon('Total', pesos(v.total), fuerte: true),
                    if (!v.anulada) ...[
                      Renglon('Pagado', pesos(v.abonado)),
                      Renglon(
                        'Debe',
                        pesos(v.saldo),
                        fuerte: true,
                        color: v.saldo > 0 ? cs.error : cs.primary,
                      ),
                      if (v.tipo != 'saldo') Renglon('Tu ganancia', pesos(ganancia), color: cs.primary),
                    ],
                    if (v.notas.isNotEmpty)
                      Padding(padding: const EdgeInsets.only(top: 8), child: Text(v.notas)),
                  ],
                ),
              ),
            ),
            if (v.cuotas.isNotEmpty && !v.anulada) ...[
              const Seccion('Cuotas'),
              for (final c in v.cuotas)
                ListTile(
                  dense: true,
                  contentPadding: const EdgeInsets.symmetric(horizontal: 4),
                  leading: Icon(
                    c.falta == 0
                        ? Icons.check_circle
                        : c.vence.isBefore(hoy)
                        ? Icons.error
                        : Icons.radio_button_unchecked,
                    color: c.falta == 0 ? cs.primary : (c.vence.isBefore(hoy) ? cs.error : cs.outline),
                  ),
                  title: Text(
                    '${c.numero == 0 ? 'Inicial' : 'Cuota ${c.numero}'} · ${fechaCorta(c.vence)}',
                    style: context.textos.bodyLarge,
                  ),
                  subtitle: c.pagado > 0 && c.falta > 0 ? Text('Le falta ${pesos(c.falta)}') : null,
                  trailing: Text(pesos(c.valor), style: context.textos.bodyLarge),
                ),
            ],
            const Seccion('Pagos recibidos'),
            if (abonos.isEmpty) const Text('Todavía no ha pagado nada.'),
            for (final a in abonos)
              ListTile(
                contentPadding: const EdgeInsets.symmetric(horizontal: 4),
                title: Text(
                  pesos(a['valor'] as int),
                  style: a['anulado'] == null
                      ? null
                      : const TextStyle(decoration: TextDecoration.lineThrough),
                ),
                subtitle: Text(
                  [
                    fechaAnio(leerFecha(a['fecha'] as String)), a['metodo'], //
                    if ((a['nota'] as String).isNotEmpty) a['nota'],
                    if (a['anulado'] != null) 'anulado',
                  ].join(' · '),
                ),
                trailing: a['anulado'] != null || v.tipo == 'contado'
                    ? null
                    : IconButton(
                        tooltip: 'Anular pago',
                        icon: const Icon(Icons.undo),
                        onPressed: () async {
                          if (await confirmar(
                                context,
                                '¿Anular este pago?',
                                'El cliente vuelve a deber ${pesos(a['valor'] as int)}. El pago queda tachado en el historial.',
                                'Anular pago',
                              ) &&
                              context.mounted) {
                            await intentar(
                              context,
                              () => context.base.anularAbono(a['id'] as int),
                              listo: 'Pago anulado.',
                            );
                          }
                        },
                      ),
              ),
          ],
        ),
      );
    },
  );
}
