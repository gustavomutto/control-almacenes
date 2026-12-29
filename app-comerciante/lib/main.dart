import 'dart:async';
import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:intl/date_symbol_data_local.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:sqflite/sqflite.dart';

import 'base.dart';
import 'respaldo.dart';
import 'ui/clientes.dart';
import 'ui/cobros.dart';
import 'ui/comun.dart';
import 'ui/inicio.dart';
import 'ui/mas.dart';
import 'ui/mercancia.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await initializeDateFormatting('es');
  final base = await Base.abrir(p.join(await getDatabasesPath(), 'mis_cobros.db'));
  final carpeta = Directory(p.join((await getApplicationSupportDirectory()).path, 'copias'));
  final respaldo = Respaldo(base, carpeta, Telefono());
  await respaldo.iniciar();
  runApp(MisCobros(base, respaldo));
  // Por si la última vez se cerró antes de alcanzar a copiar.
  unawaited(respaldo.ejecutar());
}

class MisCobros extends StatelessWidget {
  const MisCobros(this.base, this.respaldo, {super.key});
  final Base base;
  final Respaldo respaldo;

  ThemeData _tema(Brightness b) => ThemeData(
    colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF00695C), brightness: b),
    inputDecorationTheme: InputDecorationTheme(
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
    ),
    snackBarTheme: const SnackBarThemeData(behavior: SnackBarBehavior.floating),
  );

  @override
  Widget build(BuildContext context) => Datos(
    base: base,
    respaldo: respaldo,
    child: MaterialApp(
      title: 'Mis Cobros',
      debugShowCheckedModeBanner: false,
      theme: _tema(Brightness.light),
      darkTheme: _tema(Brightness.dark),
      locale: const Locale('es', 'CO'),
      supportedLocales: const [Locale('es', 'CO'), Locale('es')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      home: const Principal(),
    ),
  );
}

class Principal extends StatefulWidget {
  const Principal({super.key});
  @override
  State<Principal> createState() => _PrincipalState();
}

class _PrincipalState extends State<Principal> with WidgetsBindingObserver {
  int _i = 0;
  DateTime _dia = hoy;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState s) {
    if (s == AppLifecycleState.paused || s == AppLifecycleState.resumed) {
      unawaited(context.respaldo.alDia());
    }
    // Si quedó abierta desde ayer, vuelve a calcular atrasos y cobros.
    if (s == AppLifecycleState.resumed && _dia != hoy) setState(() => _dia = hoy);
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: KeyedSubtree(
      key: ValueKey(_dia),
      child: switch (_i) {
        0 => Inicio(() => setState(() => _i = 1)),
        1 => const Cobros(),
        2 => const Clientes(),
        3 => const Mercancia(),
        _ => const Mas(),
      },
    ),
    bottomNavigationBar: MediaQuery.withClampedTextScaling(
      maxScaleFactor: 1.15,
      child: NavigationBar(
        selectedIndex: _i,
        onDestinationSelected: (i) => setState(() => _i = i),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.home), label: 'Inicio'),
          NavigationDestination(icon: Icon(Icons.payments), label: 'Cobros'),
          NavigationDestination(icon: Icon(Icons.people), label: 'Clientes'),
          NavigationDestination(icon: Icon(Icons.kitchen), label: 'Mercancía'),
          NavigationDestination(icon: Icon(Icons.more_horiz), label: 'Más'),
        ],
      ),
    ),
  );
}
