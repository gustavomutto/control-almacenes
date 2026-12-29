import 'package:material_ui/material_ui.dart';

import '../base.dart';
import '../logica.dart';
import 'comun.dart';

/// Hoja para recibir un pago. [sugerido] es lo que toca cobrar en esa visita.
Future<void> recibirAbono(BuildContext context, Cuenta c, {int? sugerido}) async {
  final proxima = c.proxima?.falta ?? c.saldo;
  final toca = (sugerido ?? 0) > 0 ? sugerido! : proxima;
  final valor = TextEditingController(text: aCampo(toca));
  final nota = TextEditingController();
  var metodo = 'Efectivo';
  var fecha = hoy;
  final guardado = await showModalBottomSheet<int>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    useSafeArea: true,
    builder: (hoja) => StatefulBuilder(
      builder: (hoja, set) => SingleChildScrollView(
        padding: EdgeInsets.fromLTRB(20, 0, 20, 20 + MediaQuery.viewInsetsOf(hoja).bottom),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(c.cliente, style: hoja.textos.titleLarge),
            Text('${c.detalle} · debe ${pesos(c.saldo)}'),
            const SizedBox(height: 16),
            CampoPesos(valor, '¿Cuánto te pagó?'),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              children: [
                for (final (t, v) in {
                  if (toca != proxima) ('Lo que toca', toca),
                  ('Una cuota', proxima),
                  ('Todo', c.saldo),
                })
                  ActionChip(label: Text('$t ${pesos(v)}'), onPressed: () => valor.text = aCampo(v)),
              ],
            ),
            const SizedBox(height: 12),
            Metodo(metodo, (m) => set(() => metodo = m)),
            const SizedBox(height: 14),
            CampoFecha('Fecha', fecha, (d) => set(() => fecha = d), hasta: hoy),
            const SizedBox(height: 14),
            TextField(
              controller: nota,
              decoration: const InputDecoration(labelText: 'Nota (opcional)'),
            ),
            const SizedBox(height: 18),
            BotonGuardar('Guardar pago', () async {
              final v = leerPesos(valor);
              String? error;
              try {
                await context.base.registrarAbono(c.id, v, fecha, metodo, nota.text);
              } on Aviso catch (e) {
                error = e.mensaje;
              } catch (e) {
                error = 'No se pudo guardar: $e';
              }
              if (!hoja.mounted) return;
              if (error == null) {
                Navigator.pop(hoja, v);
              } else {
                await showDialog<void>(
                  context: hoja,
                  builder: (d) => AlertDialog(
                    content: Text(error!),
                    actions: [TextButton(onPressed: () => Navigator.pop(d), child: const Text('Entendido'))],
                  ),
                );
              }
            }),
          ],
        ),
      ),
    ),
  );
  if (guardado == null || !context.mounted) return;
  final base = context.base;
  final resta = c.saldo - guardado;
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(
      SnackBar(
        duration: const Duration(seconds: 8),
        persist: false,
        content: Text(
          resta == 0 ? '¡Quedó a paz y salvo!' : 'Pago guardado. Queda debiendo ${pesos(resta)}.',
        ),
        action: SnackBarAction(
          label: 'RECIBO',
          onPressed: () => compartirTexto(recibo(base.negocio, c, guardado, fecha, metodo)),
        ),
      ),
    );
}

String recibo(String negocio, Cuenta c, int valor, DateTime fecha, String metodo) {
  final resta = c.saldo - valor;
  return [
    if (negocio.isNotEmpty) '*$negocio*',
    'Recibo de pago',
    'Cliente: ${c.cliente}',
    'Fecha: ${fechaAnio(fecha)}',
    'Por: ${c.detalle}',
    'Pagó: ${pesos(valor)} ($metodo)',
    resta == 0 ? 'Queda a paz y salvo. ¡Gracias!' : 'Saldo pendiente: ${pesos(resta)}',
  ].join('\n');
}
