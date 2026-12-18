/**
 * Sitio de demostración: llena la base con una operación ficticia que se ve viva.
 *
 * SOLO corre con SITIO_DEMO=true. En cualquier otra base no hace nada (borraría los datos).
 *
 *  - Si la base está vacía o los datos son de otro día: la borra entera y genera 30 días de
 *    ventas, cotizaciones, entradas y cierres de caja en cuatro almacenes. Así cada día empieza
 *    limpia, aunque el visitante haya cambiado cosas.
 *  - Si los datos ya son de hoy: agrega las ventas del día hasta la hora actual.
 *
 * Railway lo corre antes de cada despliegue del sitio demo y cada hora con un cron.
 * Se ejecuta con HORA_APERTURA=00:00 y HORA_CIERRE=23:59 para que las funciones de caja
 * dejen abrir y facturar a cualquier hora; el cierre de las 5:30 p. m. se hace aquí mismo.
 */
import { execSync } from 'node:child_process';
import bcrypt from 'bcryptjs';
import { eq, sql } from 'drizzle-orm';
import { db, pool, schema } from './index';
import { emitirFactura, anularFactura, turnoAbierto } from '../lib/facturas';
import { abrirTurno, registrarConteo } from '../lib/caja';
import { crearCotizacion, anularCotizacion } from '../lib/cotizaciones';
import { registrarEntrada } from '../lib/entradas';
import type { UsuarioActual } from '../lib/usuario';

const { usuarios, almacenes, cajas, productos, categorias, clientes, regiones } = schema;

const APERTURA = 7 * 60 + 30; // 7:30 a. m.
const ULTIMA_VENTA = 17 * 60 + 25; // 5:25 p. m.
const CIERRE = '17:30';

let semilla = Date.now() % 2147483647;
const rnd = () => (semilla = (semilla * 1103515245 + 12345) % 2147483648) / 2147483648;
const entre = (a: number, b: number) => Math.floor(a + rnd() * (b - a + 1));
const uno = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];

/** Reloj de Bogotá (UTC−5, sin horario de verano). */
const bogota = () => new Date(Date.now() - 5 * 3600e3);
const hoyISO = () => bogota().toISOString().slice(0, 10);
const minutosAhora = () => bogota().getUTCHours() * 60 + bogota().getUTCMinutes();
function diaISO(diasAtras: number) {
  const h = bogota();
  return new Date(Date.UTC(h.getUTCFullYear(), h.getUTCMonth(), h.getUTCDate() - diasAtras)).toISOString().slice(0, 10);
}
/** Instante del día (días atrás, minutos desde medianoche) en hora de Bogotá. */
function momento(diasAtras: number, minutos: number) {
  const hh = String(Math.floor(minutos / 60)).padStart(2, '0');
  const mm = String(minutos % 60).padStart(2, '0');
  return `${diaISO(diasAtras)}T${hh}:${mm}:${String(entre(0, 59)).padStart(2, '0')}-05:00`;
}

function comoUsuario(r: typeof usuarios.$inferSelect): UsuarioActual {
  return { id: r.id, nombre: r.nombre, usuario: r.usuario, rol: r.rol, regionId: r.regionId, almacenId: r.almacenId, almacenNombre: null, regionNombre: null };
}
async function usuarioPor(nombre: string) {
  const [r] = await db.select().from(usuarios).where(eq(usuarios.usuario, nombre));
  return r;
}

// ─────────────────────────── Catálogo ───────────────────────────

type Prod = { id: number; precio: number; iva: number; rango: [number, number]; peso: number };
// código, nombre, unidad, precio sin IVA, IVA, costo, categoría, cantidad típica por venta, existencias
const CATALOGO: [string, string, string, number, number, number, string, [number, number], number][] = [
  ['LAM-PVC-6', 'Lámina PVC 6 m blanca', 'UND', 48000, 19, 31000, 'Cielos rasos', [4, 30], 900],
  ['LAM-PVC-6M', 'Lámina PVC 6 m madera', 'UND', 56000, 19, 37500, 'Cielos rasos', [4, 20], 500],
  ['CORN-PVC', 'Cornisa PVC 6 m', 'UND', 9000, 19, 5200, 'Cielos rasos', [4, 20], 1200],
  ['ANG-PVC', 'Ángulo PVC 6 m', 'UND', 6500, 19, 3900, 'Cielos rasos', [4, 20], 1200],
  ['OMEGA-3', 'Omega galvanizada 3 m', 'UND', 7500, 19, 4600, 'Perfilería', [6, 40], 2000],
  ['PARAL-89', 'Paral 89 mm cal. 26', 'UND', 18500, 19, 12800, 'Perfilería', [4, 30], 1400],
  ['CANAL-90', 'Canal 90 mm cal. 26', 'UND', 16900, 19, 11600, 'Perfilería', [2, 20], 1400],
  ['DRY-ST12', 'Placa drywall ST 1/2" 1,22x2,44', 'UND', 38500, 19, 27900, 'Drywall', [2, 25], 1200],
  ['DRY-RH12', 'Placa drywall RH 1/2" (humedad)', 'UND', 52000, 19, 38200, 'Drywall', [2, 15], 600],
  ['MASILLA-28', 'Masilla drywall 28 kg', 'CUÑETE', 89000, 19, 64000, 'Drywall', [1, 4], 300],
  ['CINTA-PAP', 'Cinta de papel 75 m', 'ROLLO', 9800, 19, 6100, 'Drywall', [1, 6], 600],
  ['TORN-6', 'Tornillo drywall 6x1', 'UND', 80, 19, 35, 'Tornillería', [100, 800], 60000],
  ['TORN-8', 'Tornillo lámina 8x1/2 punta broca', 'UND', 120, 19, 58, 'Tornillería', [100, 500], 40000],
  ['CHAZO-14', 'Chazo plástico 1/4 con tornillo', 'UND', 150, 19, 70, 'Tornillería', [50, 300], 30000],
  ['TUBO-12', 'Tubo PVC presión 1/2"', 'UND', 12500, 19, 8100, 'Tubería', [2, 15], 800],
  ['TUBO-SAN4', 'Tubo sanitario 4" x 6 m', 'UND', 68000, 19, 49500, 'Tubería', [1, 6], 300],
  ['CODO-12', 'Codo PVC presión 1/2"', 'UND', 900, 19, 420, 'Tubería', [4, 30], 5000],
  ['SOLD-PVC', 'Soldadura PVC 1/4 gal', 'UND', 32000, 19, 22500, 'Tubería', [1, 3], 300],
  ['CEM-50', 'Cemento gris 50 kg', 'BULTO', 32000, 0, 27500, 'Construcción', [1, 20], 1500],
  ['ARENA-M3', 'Arena lavada', 'M3', 95000, 0, 70000, 'Construcción', [1, 3], 200],
  ['VARILLA-38', 'Varilla corrugada 3/8" x 6 m', 'UND', 21500, 19, 16800, 'Construcción', [2, 30], 1500],
  ['PINT-VIN-G', 'Pintura vinilo tipo 1 blanco galón', 'GALÓN', 58000, 19, 39000, 'Pinturas', [1, 6], 400],
  ['PINT-VIN-C', 'Pintura vinilo tipo 1 blanco cuñete', 'CUÑETE', 245000, 19, 172000, 'Pinturas', [1, 2], 120],
  ['RODILLO-9', 'Rodillo felpa 9"', 'UND', 14500, 19, 8200, 'Pinturas', [1, 4], 300],
  ['TALADRO-1/2', 'Taladro percutor 1/2" 650 W', 'UND', 219000, 19, 158000, 'Herramientas', [1, 1], 40],
  ['ATORN-20V', 'Atornillador inalámbrico 20 V', 'UND', 329000, 19, 241000, 'Herramientas', [1, 1], 30],
  ['CABLE-12', 'Cable THHN 12 AWG', 'M', 3200, 19, 2100, 'Eléctricos', [10, 100], 8000],
  ['TOMA-DOB', 'Toma doble con polo a tierra', 'UND', 7800, 19, 4300, 'Eléctricos', [1, 10], 900],
];

// usuario, caja (prefijo del almacén, posición), volumen relativo
const CAJEROS: [string, string, number, number][] = [
  ['cajero.smc', 'SMC', 0, 1.2],
  ['cajero2.smc', 'SMC', 1, 0.9],
  ['cajero.smr', 'SMR', 0, 0.8],
  ['cajero.vup', 'VUP', 0, 1.1],
  ['cajero2.vup', 'VUP', 1, 0.8],
  ['cajero.vno', 'VNO', 0, 0.7],
];
// Daniela no abre hoy: tiene pendiente el conteo de la caja que se cerró sola ayer.
const CAJERO_CON_CONTEO_PENDIENTE = 'cajero.smr';

async function catalogo(): Promise<Prod[]> {
  const out: Prod[] = [];
  for (const [codigo, , , precio, iva, , cat, rango] of CATALOGO) {
    const [p] = await db.select({ id: productos.id }).from(productos).where(eq(productos.codigo, codigo));
    if (!p) continue; // el visitante pudo haberlo borrado o cambiado
    out.push({ id: p.id, precio, iva, rango, peso: precio > 200000 ? 1 : ['Tornillería', 'Cielos rasos', 'Perfilería', 'Drywall'].includes(cat) ? 6 : 3 });
  }
  return out;
}

function generador(prod: Prod[]) {
  const pesoTotal = prod.reduce((s, p) => s + p.peso, 0);
  const lineas = (max: number) => {
    const usados = new Set<number>();
    const out: { productoId: number; cantidad: number; precioUnit: number; descuentoPct: number }[] = [];
    for (let i = 0, n = entre(1, max); i < n; i++) {
      let r = rnd() * pesoTotal;
      const p = prod.find((x) => (r -= x.peso) < 0) ?? prod[0];
      if (usados.has(p.id)) continue;
      usados.add(p.id);
      let cant = entre(p.rango[0], p.rango[1]);
      if (p.rango[1] >= 100) cant = Math.round(cant / 50) * 50 || 50;
      out.push({ productoId: p.id, cantidad: cant, precioUnit: p.precio, descuentoPct: rnd() < 0.12 ? uno([3, 5, 10]) : 0 });
    }
    return out;
  };
  const total = (ls: ReturnType<typeof lineas>) =>
    ls.reduce((s, l) => {
      const p = prod.find((x) => x.id === l.productoId)!;
      const base = Math.round(l.cantidad * l.precioUnit);
      const neto = base - Math.round((base * l.descuentoPct) / 100);
      return s + neto + Math.round((neto * p.iva) / 100);
    }, 0);
  const pagos = (t: number) => {
    const r = rnd();
    if (r < 0.52) {
      const billete = t < 50000 ? 10000 : t < 200000 ? 50000 : 100000;
      return [{ metodo: 'EFECTIVO' as const, valor: rnd() < 0.4 ? t : Math.ceil(t / billete) * billete, referencia: '' }];
    }
    if (r < 0.78) return [{ metodo: 'TARJETA' as const, valor: t, referencia: `APROB ${entre(100000, 999999)}` }];
    if (r < 0.95) return [{ metodo: 'TRANSFERENCIA' as const, valor: t, referencia: `${uno(['Nequi', 'Bancolombia', 'Daviplata'])} ${entre(1000, 9999)}` }];
    const ef = Math.round((t * 0.4) / 1000) * 1000;
    return [
      { metodo: 'EFECTIVO' as const, valor: ef, referencia: '' },
      { metodo: 'TARJETA' as const, valor: t - ef, referencia: `APROB ${entre(100000, 999999)}` },
    ];
  };
  return { lineas, total, pagos };
}

async function clientesDemo() {
  const todos = await db.select().from(clientes);
  const cf = todos.find((c) => c.documento === '222222222222') ?? todos[0];
  return { cf, otros: todos.filter((c) => c.id !== cf.id) };
}

/** Pone fecha y hora reales a una factura y a sus movimientos de kardex. */
async function fechar(facturaId: number, cuando: string) {
  await db.execute(sql`UPDATE facturas SET creado_en = ${cuando}::timestamptz WHERE id = ${facturaId}`);
  await db.execute(sql`UPDATE movimientos SET creado_en = ${cuando}::timestamptz WHERE factura_id = ${facturaId}`);
}

/** Cierra el turno como lo hace el sistema a las 5:30 p. m. del día en que se abrió. */
async function cerrarALaHora(turnoId: number) {
  await db.execute(sql`
    UPDATE turnos_caja t SET
      cerrado_en = (((t.abierto_en AT TIME ZONE 'America/Bogota')::date + ${CIERRE}::time) AT TIME ZONE 'America/Bogota'),
      cierre_automatico = true,
      efectivo_esperado = t.base_inicial + COALESCE((
        SELECT SUM(p.valor) FROM factura_pagos p JOIN facturas f ON f.id = p.factura_id
        WHERE f.turno_id = t.id AND f.estado = 'EMITIDA' AND p.metodo = 'EFECTIVO'), 0)
    WHERE t.id = ${turnoId}`);
}

async function cajaDe(prefijo: string, posicion: number) {
  const [a] = await db.select().from(almacenes).where(eq(almacenes.prefijoFactura, prefijo));
  const cs = await db.select().from(cajas).where(eq(cajas.almacenId, a.id)).orderBy(cajas.id);
  return cs[posicion]?.id;
}

// ─────────────────────────── Empezar de cero ───────────────────────────

async function empezarDeCero() {
  console.log('Sitio demo: se borra la base y se generan 30 días de operación…');
  await db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;`);
  execSync('npm run -s db:migrate', { stdio: 'inherit' });
  execSync('npm run -s db:seed', {
    stdio: 'inherit',
    env: { ...process.env, SEED_DEMO: 'true', ADMIN2_CLAVE: process.env.ADMIN2_CLAVE || 'Demo123*' },
  });

  const admin = await usuarioPor(process.env.ADMIN_USUARIO || 'admin');
  const contador = await usuarioPor('contador');

  // Almacenes con datos completos y un cuarto almacén
  const [vp] = await db.select().from(regiones).where(eq(regiones.nombre, 'Valledupar'));
  const datos: Record<string, [string, string]> = {
    'Santa Marta Centro': ['Cra 5 # 18-42, Centro', '605 421 3344'],
    'Santa Marta Rodadero': ['Calle 7 # 2-15, El Rodadero', '605 422 8890'],
    'Valledupar Principal': ['Calle 16 # 9-28, Centro', '605 574 1122'],
  };
  for (const [nombre, [direccion, telefono]] of Object.entries(datos)) {
    await db.update(almacenes).set({ nit: '900.456.789-1', direccion, telefono, piePagina: 'Gracias por su compra' }).where(eq(almacenes.nombre, nombre));
  }
  const [vno] = await db
    .insert(almacenes)
    .values({ nombre: 'Valledupar Novalito', regionId: vp.id, prefijoFactura: 'VNO', nit: '900.456.789-1', direccion: 'Cra 19 # 6-110, Novalito', telefono: '605 571 9030', piePagina: 'Gracias por su compra' })
    .returning();
  await db.insert(cajas).values({ almacenId: vno.id, nombre: 'Caja 1' });
  const alm = Object.fromEntries((await db.select().from(almacenes)).map((a) => [a.prefijoFactura, a]));

  // Personal con nombres de verdad
  const clave = await bcrypt.hash('Demo123*', 10);
  const personas: [string, string, 'CAJERO' | 'CONTADOR' | 'VENTAS' | 'ADMIN', string | null][] = [
    ['cajero.smc', 'María Fernanda Ríos', 'CAJERO', 'SMC'],
    ['cajero2.smc', 'Luis Carlos Ospina', 'CAJERO', 'SMC'],
    ['cajero.smr', 'Daniela Pérez Cantillo', 'CAJERO', 'SMR'],
    ['cajero.vup', 'Andrés Mendoza Arzuaga', 'CAJERO', 'VUP'],
    ['cajero2.vup', 'Katherine Ariza Daza', 'CAJERO', 'VUP'],
    ['cajero.vno', 'Jorge Iván Maestre', 'CAJERO', 'VNO'],
    ['contador', 'Claudia Patricia Gómez', 'CONTADOR', null],
    ['contador.vup', 'Ricardo Baute Oñate', 'CONTADOR', null],
    ['ventas', 'Gerencia comercial', 'VENTAS', null],
    [process.env.ADMIN2_USUARIO || 'admin2', 'Gerencia comercial', 'VENTAS', null],
    [process.env.ADMIN_USUARIO || 'admin', 'Administrador general', 'ADMIN', null],
  ];
  for (const [usr, nombre, rol, pre] of personas) {
    const ya = await usuarioPor(usr);
    if (ya) await db.update(usuarios).set({ nombre }).where(eq(usuarios.id, ya.id));
    else await db.insert(usuarios).values({ usuario: usr, nombre, claveHash: clave, rol, almacenId: pre ? alm[pre].id : null });
  }
  // El usuario con el que entra el visitante: administrador completo
  await db.insert(usuarios).values({
    usuario: process.env.DEMO_USUARIO || 'demo',
    nombre: 'Invitado',
    claveHash: await bcrypt.hash(process.env.DEMO_CLAVE || 'demo', 10),
    rol: 'ADMIN',
  });

  // Catálogo con categorías
  const catId: Record<string, number> = {};
  for (const c of new Set(CATALOGO.map((x) => x[6]))) {
    const [ya] = await db.select().from(categorias).where(eq(categorias.nombre, c));
    catId[c] = ya ? ya.id : (await db.insert(categorias).values({ nombre: c }).returning())[0].id;
  }
  for (const [codigo, nombre, unidad, precio, iva, , c] of CATALOGO) {
    const [p] = await db.select().from(productos).where(eq(productos.codigo, codigo));
    if (p) await db.update(productos).set({ nombre, precioVenta: precio, categoriaId: catId[c] }).where(eq(productos.id, p.id));
    else await db.insert(productos).values({ codigo, nombre, unidad, precioVenta: precio, ivaPct: iva, categoriaId: catId[c] });
  }
  const prod = await catalogo();

  // El inventario entra con compras a proveedores hace 35 días
  await db.execute(sql`DELETE FROM movimientos; DELETE FROM existencias;`);
  const proveedores = ['Distribuidora Andina de PVC S.A.S.', 'Aceros y Perfiles del Caribe', 'Ferretería Mayorista Barranquilla'];
  const factor: Record<string, number> = { SMC: 3, SMR: 1.8, VUP: 2.7, VNO: 1.5 };
  for (const pre of ['SMC', 'SMR', 'VUP', 'VNO']) {
    const grupos = [CATALOGO.slice(0, 11), CATALOGO.slice(11, 21), CATALOGO.slice(21)];
    for (const [g, grupo] of grupos.entries()) {
      await registrarEntrada(comoUsuario(admin), {
        almacenId: alm[pre].id,
        proveedor: proveedores[g],
        documentoProveedor: `FE-${entre(10000, 99999)}`,
        lineas: grupo.map(([codigo, , , , , costo, , , stock]) => ({
          productoId: prod[CATALOGO.findIndex((x) => x[0] === codigo)].id,
          cantidad: Math.round(stock * factor[pre]),
          costoUnit: costo,
        })),
      });
    }
  }
  await db.execute(sql`UPDATE entradas SET creado_en = now() - interval '35 days'; UPDATE movimientos SET creado_en = now() - interval '35 days';`);
  await db.execute(sql`UPDATE existencias SET stock_minimo = CASE WHEN cantidad > 5000 THEN 5000 WHEN cantidad > 500 THEN 200 ELSE 20 END`);

  // Clientes
  const lista: [string, string, string, string, string][] = [
    ['NIT', '901.234.567-8', 'Constructora Sierra Nevada S.A.S.', '310 555 2041', 'Cra 4 # 22-10, Santa Marta'],
    ['NIT', '900.876.543-2', 'Acabados y Cielos del Magdalena', '315 555 7731', 'Calle 29 # 8-55, Santa Marta'],
    ['NIT', '901.112.233-4', 'Inversiones Bahía Taganga', '300 555 1290', 'Taganga, Santa Marta'],
    ['NIT', '900.998.877-6', 'Obras Civiles del Cesar Ltda.', '318 555 4402', 'Calle 44 # 12-30, Valledupar'],
    ['NIT', '901.556.677-1', 'Remodelaciones Vallenatas S.A.S.', '301 555 9018', 'Cra 9 # 15-22, Valledupar'],
    ['CC', '1082345678', 'Jairo Enrique Montero', '312 555 3340', 'Santa Marta'],
    ['CC', '1065789012', 'Yolanda Castro Mejía', '317 555 8120', 'Valledupar'],
    ['CC', '85467123', 'Hernán Darío Vives', '304 555 6611', 'Santa Marta'],
    ['CC', '77012345', 'Óscar Luis Romero', '311 555 2200', 'Valledupar'],
    ['CC', '1004356789', 'Sandra Milena Orozco', '320 555 4531', 'Santa Marta'],
    ['NIT', '900.345.111-0', 'Hotel Playa Linda', '605 555 0099', 'El Rodadero, Santa Marta'],
    ['CC', '1065600111', 'Wilmer Fuentes Arias', '316 555 7770', 'Valledupar'],
  ];
  for (const [tipoDocumento, documento, nombre, telefono, direccion] of lista) {
    await db.insert(clientes).values({ tipoDocumento, documento, nombre, telefono, direccion }).onConflictDoNothing();
  }
  const { cf, otros } = await clientesDemo();
  const g = generador(prod);

  // Cotizaciones que se facturan unos días después
  const porFacturar: Record<string, { id: number; lineas: ReturnType<typeof g.lineas>; clienteId: number; dia: number }[]> = {};

  for (let dia = 30; dia >= 1; dia--) {
    const domingo = new Date(diaISO(dia) + 'T12:00:00Z').getUTCDay() === 0;
    const tendencia = 0.85 + (30 - dia) * 0.008;
    for (const [usr, pre, pos, volumen] of CAJEROS) {
      const cajero = await usuarioPor(usr);
      const cu = comoUsuario(cajero);
      const turno = await abrirTurno(cu, (await cajaDe(pre, pos))!, uno([100000, 150000, 200000]));
      const horas: number[] = [];
      for (let i = 0, n = Math.round(entre(9, 17) * volumen * tendencia * (domingo ? 0.45 : 1)); i < n; i++) {
        // más ventas a media mañana y a media tarde
        const pico = rnd() < 0.5 ? 9.5 * 60 : 15 * 60;
        const m = Math.round(rnd() < 0.6 ? pico + (rnd() - 0.5) * 150 : APERTURA + 5 + rnd() * (ULTIMA_VENTA - APERTURA - 5));
        horas.push(Math.min(ULTIMA_VENTA, Math.max(APERTURA + 4, m)));
      }
      horas.sort((a, b) => a - b);
      const fechas: [number, string][] = [];
      const cola = (porFacturar[usr] ??= []);
      for (const c of cola.filter((c) => c.dia >= dia)) {
        if (!horas.length) break;
        const f = await emitirFactura(cu, { clienteId: c.clienteId, cotizacionId: c.id, notas: '', lineas: c.lineas, pagos: g.pagos(g.total(c.lineas)) });
        fechas.push([f.id, momento(dia, horas.shift()!)]);
        cola.splice(cola.indexOf(c), 1);
      }
      for (const m of horas) {
        const grande = rnd() < 0.25;
        const lineas = g.lineas(grande ? 6 : 3);
        if (!lineas.length) continue;
        const clienteId = grande || rnd() < 0.3 ? uno(otros).id : cf.id;
        const f = await emitirFactura(cu, { clienteId, notas: '', lineas, pagos: g.pagos(g.total(lineas)) });
        fechas.push([f.id, momento(dia, m)]);
      }
      for (let i = 0, n = entre(0, 2); i < n; i++) {
        const lineas = g.lineas(7);
        if (!lineas.length) continue;
        const clienteId = uno(otros).id;
        const c = await crearCotizacion(cu, { clienteId, notas: rnd() < 0.3 ? 'Precio sujeto a disponibilidad' : '', lineas });
        const cuando = momento(dia, entre(APERTURA + 20, ULTIMA_VENTA));
        await db.execute(sql`UPDATE cotizaciones SET creado_en = ${cuando}::timestamptz,
          valida_hasta = (${cuando}::timestamptz AT TIME ZONE 'America/Bogota')::date + 15 WHERE id = ${c.id}`);
        const r = rnd();
        if (r < 0.45 && dia > 1) cola.push({ id: c.id, lineas, clienteId, dia: Math.max(1, dia - entre(1, 4)) });
        else if (r < 0.52) await anularCotizacion(cu, c.id, 'El cliente compró en otro lado');
      }
      for (const [id, cuando] of fechas) await fechar(id, cuando);
      await db.execute(sql`UPDATE turnos_caja SET abierto_en = ${momento(dia, APERTURA - entre(2, 15))}::timestamptz WHERE id = ${turno.id}`);
      await cerrarALaHora(turno.id);
      if (!(dia === 1 && usr === CAJERO_CON_CONTEO_PENDIENTE)) {
        const [t] = await db.select().from(schema.turnosCaja).where(eq(schema.turnosCaja.id, turno.id));
        const r = rnd();
        const dif = r < 0.8 ? 0 : r < 0.9 ? -uno([2000, 5000, 10000, 1500]) : uno([1000, 3000]);
        await registrarConteo(cu, turno.id, (t.efectivoEsperado ?? 0) + dif, dif < 0 ? 'Revisar con supervisor' : '');
      }
      if (rnd() < 0.06 && fechas.length > 2) {
        const [id, cuando] = fechas[1];
        await anularFactura(comoUsuario(contador), id, 'Error en la cantidad, se refacturó');
        await db.execute(sql`UPDATE facturas SET anulada_en = creado_en + interval '20 minutes' WHERE id = ${id}`);
        await db.execute(sql`UPDATE movimientos SET creado_en = ${cuando}::timestamptz + interval '20 minutes' WHERE factura_id = ${id} AND tipo = 'ANULACION_VENTA'`);
      }
    }
    console.log(`  ${diaISO(dia)} listo`);
  }
}

// ─────────────────────────── Ventas de hoy ───────────────────────────

/** Agrega las ventas de hoy desde la última hasta ahora (o hasta las 5:25 p. m.). */
async function ventasDeHoy() {
  const fin = Math.min(minutosAhora() - 2, ULTIMA_VENTA);
  if (fin <= APERTURA + 5) return console.log('  antes de la apertura: no hay ventas de hoy todavía');
  const prod = await catalogo();
  if (!prod.length) return;
  const g = generador(prod);
  const { cf, otros } = await clientesDemo();
  const hoy = hoyISO();
  let total = 0;

  for (const [usr, pre, pos, volumen] of CAJEROS) {
    if (usr === CAJERO_CON_CONTEO_PENDIENTE) continue;
    const cajero = await usuarioPor(usr);
    if (!cajero || !cajero.activo) continue;
    const cu = comoUsuario(cajero);
    let turno = await turnoAbierto(cajero.id);
    if (!turno) {
      const ya = await db.execute(sql`SELECT 1 FROM turnos_caja WHERE usuario_id = ${cajero.id}
        AND (abierto_en AT TIME ZONE 'America/Bogota')::date = ${hoy}::date`);
      if (ya.rows.length) continue; // hoy ya abrió y cerró
      const cajaId = await cajaDe(pre, pos);
      if (!cajaId) continue;
      try {
        const t = await abrirTurno(cu, cajaId, uno([100000, 150000, 200000]));
        await db.execute(sql`UPDATE turnos_caja SET abierto_en = ${momento(0, APERTURA - entre(2, 15))}::timestamptz WHERE id = ${t.id}`);
      } catch (e) {
        console.log(`  ${usr}: no se pudo abrir la caja (${(e as Error).message})`);
        continue;
      }
      turno = await turnoAbierto(cajero.id);
      if (!turno) continue;
    }
    const r = await db.execute<{ m: number | null }>(sql`
      SELECT (EXTRACT(HOUR FROM MAX(creado_en) AT TIME ZONE 'America/Bogota') * 60
            + EXTRACT(MINUTE FROM MAX(creado_en) AT TIME ZONE 'America/Bogota'))::int AS m
      FROM facturas WHERE turno_id = ${turno.id}`);
    const desde = Math.max(APERTURA + 3, r.rows[0]?.m ?? APERTURA + 3);
    if (fin <= desde) continue;
    // unas 13 ventas por cada 10 horas de una caja normal
    const esperado = (entre(9, 17) * volumen * (fin - desde)) / 600;
    const n = Math.floor(esperado) + (rnd() < esperado % 1 ? 1 : 0);
    const horas = Array.from({ length: n }, () => entre(desde + 1, fin)).sort((a, b) => a - b);
    for (const m of horas) {
      const grande = rnd() < 0.25;
      const lineas = g.lineas(grande ? 6 : 3);
      if (!lineas.length) continue;
      try {
        const f = await emitirFactura(cu, { clienteId: grande || rnd() < 0.3 ? uno(otros).id : cf.id, notas: '', lineas, pagos: g.pagos(g.total(lineas)) });
        await fechar(f.id, momento(0, m));
        total++;
      } catch (e) {
        console.log(`  ${usr}: venta omitida (${(e as Error).message})`);
      }
    }
  }
  console.log(`  ventas de hoy agregadas: ${total}`);
}

async function main() {
  if (process.env.SITIO_DEMO !== 'true') {
    console.log('db:demo solo corre en el sitio de demostración (SITIO_DEMO=true). No se hizo nada.');
    return;
  }
  const r = await db.execute<{ hay: boolean }>(sql`SELECT to_regclass('public.facturas') IS NOT NULL AS hay`);
  let deCero = !r.rows[0].hay;
  if (!deCero) {
    const p = await db.execute<{ primero: string | null }>(sql`
      SELECT MIN((creado_en AT TIME ZONE 'America/Bogota')::date)::text AS primero FROM facturas`);
    const primero = p.rows[0].primero;
    // Los datos van de hace 30 días a hoy; si el primer día ya no es ese, son de otro día.
    deCero = !primero || primero !== diaISO(30);
  }
  if (deCero) await empezarDeCero();
  else execSync('npm run -s db:migrate', { stdio: 'inherit' });
  await ventasDeHoy();
  const t = await db.execute<{ n: string; total: string }>(sql`
    SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total FROM facturas
    WHERE estado = 'EMITIDA' AND (creado_en AT TIME ZONE 'America/Bogota')::date = ${hoyISO()}::date`);
  console.log(`Sitio demo listo. Hoy: ${t.rows[0].n} facturas por $ ${Number(t.rows[0].total).toLocaleString('es-CO')}`);
}

main()
  .then(() => pool.end())
  .catch(async (err) => {
    console.error(err);
    await pool.end();
    process.exit(1);
  });
