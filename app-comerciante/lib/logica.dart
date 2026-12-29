/// Cuentas del negocio, sin base de datos ni pantallas. Todo en pesos enteros.
library;

import 'dart:math';

import 'package:intl/intl.dart';

enum Frecuencia {
  semanal('Cada semana'),
  quincenal('Cada 15 días'),
  mensual('Cada mes');

  const Frecuencia(this.etiqueta);
  final String etiqueta;
}

const nombresDias = [
  'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo', //
];
String nombreDia(int dia) => nombresDias[dia - 1];

final _miles = NumberFormat.decimalPattern('es_CO');
String pesos(int v) => '${v < 0 ? '-' : ''}\$${_miles.format(v.abs())}';

DateTime soloFecha(DateTime d) => DateTime(d.year, d.month, d.day);
String claveFecha(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
DateTime leerFecha(String s) => DateTime.parse(s.substring(0, 10));
DateTime sumarDias(DateTime d, int n) => DateTime(d.year, d.month, d.day + n);

/// El primer día de cobro en [d] o después.
DateTime proximoDiaCobro(DateTime d, Iterable<int> dias) {
  if (dias.isEmpty) return soloFecha(d);
  var f = soloFecha(d);
  while (!dias.contains(f.weekday)) {
    f = sumarDias(f, 1);
  }
  return f;
}

DateTime sumarMeses(DateTime d, int n) {
  final ultimo = DateTime(d.year, d.month + n + 1, 0).day;
  return DateTime(d.year, d.month + n, min(d.day, ultimo));
}

/// Fecha de la cuota [i] (0 = la primera). Siempre cae en el mismo día de la
/// semana que la primera: «cada 15 días» son 14 días exactos, y «cada mes» se
/// corre al día de cobro más cercano a la fecha del mes.
DateTime fechaCuota(DateTime primera, Frecuencia f, int i) {
  switch (f) {
    case Frecuencia.semanal:
      return sumarDias(primera, 7 * i);
    case Frecuencia.quincenal:
      return sumarDias(primera, 14 * i);
    case Frecuencia.mensual:
      final base = sumarMeses(primera, i);
      var dif = (primera.weekday - base.weekday) % 7;
      if (dif > 3) dif -= 7;
      return sumarDias(base, dif);
  }
}

/// Primera fecha sugerida: un periodo después de la venta, en día de cobro.
DateTime primeraCuotaSugerida(DateTime venta, Frecuencia f, Iterable<int> dias) {
  final base = switch (f) {
    Frecuencia.semanal => sumarDias(venta, 7),
    Frecuencia.quincenal => sumarDias(venta, 14),
    Frecuencia.mensual => sumarMeses(venta, 1),
  };
  // El día de cobro más cercano a esa fecha.
  for (var i = 0; i <= 3; i++) {
    for (final d in [sumarDias(base, i), sumarDias(base, -i)]) {
      if (dias.contains(d.weekday)) return d;
    }
  }
  return proximoDiaCobro(base, dias);
}

class Cuota {
  const Cuota(this.numero, this.vence, this.valor, [this.pagado = 0]);
  final int numero;
  final DateTime vence;
  final int valor;
  final int pagado;
  int get falta => valor - pagado;
}

/// Interés único sobre lo que queda fiado (después de la cuota inicial).
int interesPorcentaje(int financiado, double porcentaje) => (financiado * porcentaje / 100).round();

/// Reparte [saldo] en cuotas redondeadas a mil hacia arriba; la última lleva lo
/// que falte. La suma siempre es exactamente [saldo].
List<Cuota> planCuotas(int saldo, int cantidad, DateTime primera, Frecuencia f) {
  if (saldo <= 0 || cantidad <= 0) return const [];
  final valor = cantidad == 1 ? saldo : (saldo / cantidad / 1000).ceil() * 1000;
  final plan = <Cuota>[];
  var resta = saldo;
  for (var i = 0; i < cantidad && resta > 0; i++) {
    final v = min(valor, resta);
    plan.add(Cuota(i + 1, fechaCuota(primera, f, i), v));
    resta -= v;
  }
  return plan;
}

/// Aplica lo abonado a las cuotas, de la más vieja a la más nueva.
List<Cuota> repartir(List<Cuota> cuotas, int abonado) {
  final orden = [...cuotas]
    ..sort((a, b) {
      final c = a.vence.compareTo(b.vence);
      return c != 0 ? c : a.numero.compareTo(b.numero);
    });
  var resta = abonado;
  return [
    for (final c in orden)
      () {
        final p = min(c.valor, resta);
        resta -= p;
        return Cuota(c.numero, c.vence, c.valor, p);
      }(),
  ];
}

int costoPromedio(int cantidad, int costo, int entra, int costoEntra) {
  final hay = max(cantidad, 0);
  final total = hay + entra;
  return total <= 0 ? costoEntra : ((hay * costo + entra * costoEntra) / total).round();
}
