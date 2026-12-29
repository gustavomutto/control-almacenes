import 'package:material_ui/material_ui.dart';

import '../base.dart';
import '../logica.dart';
import 'comun.dart';
import 'mas.dart';
import 'vender.dart';

class Inicio extends StatelessWidget {
  const Inicio(this.irACobros, {super.key});
  final VoidCallback irACobros;

  @override
  Widget build(BuildContext context) => Vista(
    cargar: (b) async => (await b.resumen(hoy), await b.pendientes(), await b.vacia()),
    builder: (context, d) {
      final (r, pendientes, vacia) = d;
      final dia = proximoDiaCobro(hoy, context.base.diasCobro);
      final ruta = Base.ruta(pendientes, dia);
      final porCobrar = ruta.fold(0, (s, c) => s + c.debeHasta(dia));
      final cs = context.colores;
      return Scaffold(
        appBar: AppBar(title: Text(context.base.negocio.isEmpty ? 'Mis Cobros' : context.base.negocio)),
        floatingActionButton: FloatingActionButton.extended(
          onPressed: () => context.abrir(const Vender()),
          icon: const Icon(Icons.point_of_sale),
          label: const Text('Vender'),
        ),
        body: ListView(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 96),
          children: [
            if (vacia)
              Card(
                color: cs.secondaryContainer,
                child: ListTile(
                  leading: const Icon(Icons.settings_backup_restore),
                  title: const Text('¿Ya usabas la aplicación?'),
                  subtitle: const Text('Recupera tu información desde Drive o desde el teléfono.'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => context.abrir(const PantallaRespaldo()),
                ),
              )
            else
              const _AvisoRespaldo(),
            Card(
              color: cs.primaryContainer,
              clipBehavior: Clip.antiAlias,
              child: InkWell(
                onTap: irACobros,
                child: Padding(
                  padding: const EdgeInsets.all(18),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        dia == hoy ? 'Hoy es día de cobro' : 'Próximo cobro: ${fechaLarga(dia)}',
                        style: context.textos.titleMedium,
                      ),
                      const SizedBox(height: 6),
                      Text(
                        pesos(porCobrar),
                        style: context.textos.headlineMedium?.copyWith(fontWeight: FontWeight.w700),
                      ),
                      Text(
                        ruta.isEmpty
                            ? 'No hay cobros para ese día'
                            : '${ruta.map((c) => c.clienteId).toSet().length} clientes por visitar · toca para ver la ruta',
                      ),
                    ],
                  ),
                ),
              ),
            ),
            const Seccion('Lo que te deben'),
            _Par([
              _Dato('Total en la calle', pesos(r.porCobrar)),
              const SizedBox(width: 10),
              _Dato(
                'Atrasado',
                pesos(r.atrasado),
                pie: r.clientesAtrasados == 1 ? '1 cliente' : '${r.clientesAtrasados} clientes',
                color: r.atrasado > 0 ? cs.error : null,
              ),
            ]),
            const Seccion('Este mes'),
            _Par([
              _Dato('Vendido', pesos(r.vendidoMes)),
              const SizedBox(width: 10),
              _Dato('Ganancia', pesos(r.gananciaMes), pie: 'de lo vendido, aunque falte cobrar'),
            ]),
            const SizedBox(height: 10),
            _Par([
              _Dato('Plata recibida', pesos(r.cobradoMes)),
              const SizedBox(width: 10),
              _Dato('Recibida hoy', pesos(r.cobradoHoy)),
            ]),
            Seccion('Mercancía (${r.unidades} ${r.unidades == 1 ? 'unidad' : 'unidades'})'),
            _Par([
              _Dato('Te costó', pesos(r.inventarioCosto)),
              const SizedBox(width: 10),
              _Dato('Vale de contado', pesos(r.inventarioVenta)),
            ]),
          ],
        ),
      );
    },
  );
}

class _Par extends StatelessWidget {
  const _Par(this.hijos);
  final List<Widget> hijos;
  @override
  Widget build(BuildContext context) => IntrinsicHeight(
    child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: hijos),
  );
}

class _Dato extends StatelessWidget {
  const _Dato(this.titulo, this.valor, {this.pie, this.color});
  final String titulo, valor;
  final String? pie;
  final Color? color;
  @override
  Widget build(BuildContext context) => Expanded(
    child: Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(titulo, style: context.textos.bodyMedium),
            const SizedBox(height: 4),
            FittedBox(
              child: Text(
                valor,
                style: context.textos.titleLarge?.copyWith(fontWeight: FontWeight.w700, color: color),
              ),
            ),
            if (pie != null) Text(pie!, style: context.textos.bodySmall),
          ],
        ),
      ),
    ),
  );
}

class _AvisoRespaldo extends StatelessWidget {
  const _AvisoRespaldo();
  @override
  Widget build(BuildContext context) {
    final r = context.respaldo;
    return ListenableBuilder(
      listenable: r,
      builder: (context, _) {
        final vieja = r.ultimaNube == null || reloj().difference(r.ultimaNube!).inDays >= 3;
        final String? texto = r.uriNube == null
            ? 'Conecta Google Drive para no perder la información si se daña o se pierde el teléfono.'
            : r.pendienteNube && vieja
            ? 'Hace días no se guarda la copia en Drive. Toca para revisar.'
            : null;
        if (texto == null) return const SizedBox.shrink();
        return Card(
          color: context.colores.errorContainer,
          child: ListTile(
            leading: const Icon(Icons.cloud_off),
            title: const Text('Tu información no está en Drive'),
            subtitle: Text(texto),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => context.abrir(const PantallaRespaldo()),
          ),
        );
      },
    );
  }
}
