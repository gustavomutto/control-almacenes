/* Catálogo general: los mismos productos en todos los almacenes, cada uno con SU inventario.

   Cómo está armado:
   · `catalogo` es la lista maestra: nombre, unidad, precio de venta, costo.
   · Cada almacén conserva su fila en `productos` (con sus existencias, su kardex, sus ventas),
     enlazada al producto del catálogo con `catalogo_id`. Nada de lo que ya funciona cambia de
     tabla: facturar, cotizar, traslados, conteos e informes siguen leyendo `productos`.
   · El nombre, la unidad y el precio que ve cada almacén salen del catálogo. Si un almacén
     necesita otro precio para un producto, va en `catalogo_precios` (precio propio).
   · `catalogo_alias` guarda los otros nombres con que los almacenes tenían ese producto
     («TOR LAMINA», «Tor lamina» → «TORNILLO LAMINA»), y `catalogo_quitar` los nombres que se
     sacan de los almacenes al activar (recortes, pruebas…).

   Antes de activar, el catálogo se prepara sin tocar los almacenes. Al activar, en una sola
   transacción, cada almacén queda con un producto por cada uno del catálogo: se enlaza el que
   ya tenía (renombrado), se juntan los que eran el mismo escrito distinto (sumando existencias,
   con su ajuste en el kardex), y se crean en cero los que no tenía. */

const XLSX = require('xlsx');
const { partirColores } = require('./colores');
const { limpiarNombre, claveNombre, asegurarCandado } = require('./productos');
const { palabras, unificarProductos } = require('./unificar');
const { aNumero, aBooleano } = require('./importar');

// ---------------------------------------------------------------- estado

async function leerAjuste(db, clave) {
  const { rows } = await db.query('SELECT valor, actualizado_en FROM ajustes WHERE clave = $1', [clave]);
  return rows[0] || null;
}

async function ponerAjuste(db, clave, valor) {
  await db.query(
    `INSERT INTO ajustes (clave, valor, actualizado_en) VALUES ($1,$2,now())
     ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, actualizado_en = now()`,
    [clave, valor]
  );
}

// Lo consultan muchas pantallas: se guarda unos segundos para no ir a la base cada vez.
let cache = { valor: null, hasta: 0 };
async function catalogoActivo(db) {
  if (Date.now() < cache.hasta) return cache.valor;
  const a = await leerAjuste(db, 'catalogo_activo');
  cache = { valor: Boolean(a && a.valor === 'si'), hasta: Date.now() + 5000 };
  return cache.valor;
}
function olvidarEstado() {
  cache = { valor: null, hasta: 0 };
}

async function estado(db) {
  const [act, fecha, cuenta] = await Promise.all([
    leerAjuste(db, 'catalogo_activo'),
    leerAjuste(db, 'catalogo_activado_en'),
    db.query('SELECT COUNT(*) FILTER (WHERE activo)::int AS activos, COUNT(*)::int AS todos FROM catalogo'),
  ]);
  return {
    activo: Boolean(act && act.valor === 'si'),
    activadoEn: fecha ? fecha.valor : null,
    productos: cuenta.rows[0].activos,
  };
}

const MENSAJE_BLOQUEO =
  'Los almacenes trabajan con el catálogo general: los productos se crean, se renombran y se les cambia el precio en «Catálogo» (administración).';

// ---------------------------------------------------------------- parecidos

function esNumerico(t) {
  return /\d/.test(t);
}

function trigramas(s) {
  const t = `  ${s} `;
  const out = new Set();
  for (let i = 0; i < t.length - 2; i++) out.add(t.slice(i, i + 3));
  return out;
}

// «LAMINAS» = «LAMINA», «5MTS» = «5M»: para comparar, no para mostrar.
function raiz(t) {
  if (esNumerico(t)) return t.replace(/^(\d+(?:[.,/]\d+)?)\s*(mts|mtrs|mt|metros|metro|m)$/, '$1m').replace(/^(\d+(?:[.,/]\d+)?)mm$/, '$1');
  return t.length > 3 && t.endsWith('s') ? t.slice(0, -1) : t;
}

function distancia(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

function prepararNombre(nombre) {
  const clave = claveNombre(nombre);
  const toks = [...new Set(palabras(nombre).map(raiz))];
  return {
    clave,
    toks,
    nums: new Set(toks.filter(esNumerico)),
    tri: trigramas(clave.replace(/[^a-z0-9]+/g, ' ')),
  };
}

// De 0 a 1. Entiende abreviaturas («TOR» = «TORNILLO», «MERC» = «MERCURY») y castiga
// cuando las medidas no coinciden («12W» no es «18W», «1/2» no es «3/4»).
function parecido(a, b) {
  if (a.clave === b.clave) return 1;
  if (!a.toks.length || !b.toks.length) return 0;
  const [corta, larga] = a.toks.length <= b.toks.length ? [a.toks, b.toks] : [b.toks, a.toks];
  let suma = 0;
  const usadas = new Set();
  for (const t of corta) {
    let mejor = 0;
    let cual = -1;
    larga.forEach((u, i) => {
      if (usadas.has(i)) return;
      let v = 0;
      if (t === u) v = 1;
      else if (!esNumerico(t) && !esNumerico(u) && Math.min(t.length, u.length) >= 3 && (t.startsWith(u) || u.startsWith(t))) v = 0.8;
      else if (!esNumerico(t) && !esNumerico(u) && Math.min(t.length, u.length) >= 4) {
        // Errores de escritura: «VIGETAS» / «VIGUETAS», «ESTENCION» / «EXTENSION».
        const dd = distancia(t, u);
        if (dd === 1 || (dd === 2 && Math.min(t.length, u.length) >= 7)) v = 0.75;
      }
      if (v > mejor) {
        mejor = v;
        cual = i;
      }
    });
    if (cual >= 0) usadas.add(cual);
    suma += mejor;
  }
  const tok = suma / Math.max(a.toks.length, b.toks.length);
  let comunes = 0;
  for (const g of a.tri) if (b.tri.has(g)) comunes++;
  const dice = (2 * comunes) / (a.tri.size + b.tri.size || 1);
  let v = 0.7 * tok + 0.3 * dice;
  const distintas = [...a.nums].some((n) => !b.nums.has(n)) || [...b.nums].some((n) => !a.nums.has(n));
  if (distintas) v *= a.nums.size && b.nums.size ? 0.45 : 0.75;
  return Math.max(0, Math.min(1, v));
}

// Para cada nombre, los productos del catálogo más parecidos (mirando también sus otros nombres).
function sugeridor(items, alias) {
  const candidatos = [];
  for (const it of items) candidatos.push({ id: it.id, nombre: it.nombre, p: prepararNombre(it.nombre) });
  for (const a of alias) {
    const it = items.find((x) => x.id === a.catalogo_id);
    if (it) candidatos.push({ id: it.id, nombre: it.nombre, p: prepararNombre(a.nombre) });
  }
  return (nombre, cuantos = 3) => {
    const p = prepararNombre(nombre);
    const mejor = new Map();
    for (const c of candidatos) {
      const v = parecido(p, c.p);
      if (v < 0.35) continue;
      if (!mejor.has(c.id) || mejor.get(c.id).parecido < v) mejor.set(c.id, { id: c.id, nombre: c.nombre, parecido: v });
    }
    return [...mejor.values()].sort((x, y) => y.parecido - x.parecido).slice(0, cuantos);
  };
}

// Sugerencia que se puede dar por buena sin mirar mucho.
const PARECIDO_SEGURO = 0.85;

// ---------------------------------------------------------------- lectura

async function almacenesActivos(db) {
  const { rows } = await db.query('SELECT id, nombre, es_bodega FROM almacenes WHERE activo ORDER BY nombre');
  return rows;
}

async function itemsActivos(db) {
  const { rows } = await db.query(
    `SELECT c.id, c.nombre, c.nombre_clave, c.unidad, c.precio_venta::float8 AS precio_venta,
            c.precio_costo::float8 AS precio_costo, c.controla_stock, c.base, c.variante, g.nombre AS categoria
       FROM catalogo c LEFT JOIN categorias g ON g.id = c.categoria_id
      WHERE c.activo ORDER BY c.nombre`
  );
  return rows;
}

async function aliasDe(db) {
  const { rows } = await db.query('SELECT nombre_clave, nombre, catalogo_id FROM catalogo_alias ORDER BY nombre');
  return rows;
}

// clave de nombre → id del catálogo (por su nombre o por uno de sus otros nombres).
function mapaClaves(items, alias) {
  const m = new Map();
  for (const a of alias) m.set(a.nombre_clave, a.catalogo_id);
  for (const it of items) m.set(it.nombre_clave, it.id); // el nombre propio gana
  return m;
}

// La lista del catálogo con lo que tiene cada almacén.
async function listar(db, { buscar = '', verQuitados = false, categoria = '' } = {}) {
  const almacenes = await almacenesActivos(db);
  // categoria: '' todas, 'sin' sin categoría, o el id.
  const { rows: items } = await db.query(
    `SELECT c.id, c.nombre, c.unidad, c.precio_venta::float8 AS precio_venta, c.precio_costo::float8 AS precio_costo,
            c.controla_stock, c.activo, c.base, c.variante, c.categoria_id, g.nombre AS categoria,
            c.usa_color, COALESCE(c.colores, '{}') AS colores, COALESCE(c.codigo, '') AS codigo,
            COALESCE((SELECT string_agg(a.nombre, ' | ' ORDER BY a.nombre) FROM catalogo_alias a WHERE a.catalogo_id = c.id), '') AS otros
       FROM catalogo c LEFT JOIN categorias g ON g.id = c.categoria_id
      WHERE ($1::boolean OR c.activo)
        AND ($2::text = '' OR ($2 = 'sin' AND c.categoria_id IS NULL) OR c.categoria_id::text = $2)
      ORDER BY c.activo DESC, g.nombre NULLS LAST, COALESCE(c.base, c.nombre), c.variante NULLS FIRST`,
    [verQuitados, String(categoria || '')]
  );
  const { rows: precios } = await db.query('SELECT catalogo_id, almacen_id, precio::float8 AS precio FROM catalogo_precios');
  const excluidos = new Set((await db.query('SELECT catalogo_id, almacen_id FROM catalogo_excluidos')).rows.map((x) => `${x.catalogo_id}:${x.almacen_id}`));
  const { rows: prods } = await db.query(
    `SELECT id, almacen_id, catalogo_id, existencias::float8 AS existencias, precio_venta::float8 AS precio_venta, colores
       FROM productos WHERE catalogo_id IS NOT NULL AND activo`
  );
  const t = claveNombre(buscar);
  const lista = items
    .filter((it) => !t || claveNombre(it.codigo + ' ' + it.nombre + ' ' + it.otros + ' ' + (it.categoria || '')).includes(t))
    .map((it) => {
      const sedes = almacenes.map((a) => {
        const pr = precios.find((x) => x.catalogo_id === it.id && x.almacen_id === a.id);
        const prod = prods.find((x) => x.catalogo_id === it.id && x.almacen_id === a.id);
        return {
          almacenId: a.id,
          almacen: a.nombre,
          precioPropio: pr ? pr.precio : null,
          existencias: prod ? prod.existencias : null,
          productoId: prod ? prod.id : null,
          // La administración lo quitó solo de este almacén.
          excluido: excluidos.has(`${it.id}:${a.id}`),
          // Colores propios de ese almacén (null = usa los del catálogo).
          colores: prod ? prod.colores : null,
        };
      });
      return {
        ...it,
        sedes,
        existenciasTotal: sedes.reduce((s, x) => s + (x.existencias || 0), 0),
        conPrecioPropio: sedes.filter((s) => s.precioPropio !== null).length,
      };
    });
  return { almacenes, items: lista };
}

// Qué pasa con los productos de cada almacén frente al catálogo.
async function situacion(db) {
  const [almacenes, items, alias, quitar] = await Promise.all([
    almacenesActivos(db),
    itemsActivos(db),
    aliasDe(db),
    db.query('SELECT nombre_clave, nombre FROM catalogo_quitar ORDER BY nombre').then((r) => r.rows),
  ]);
  const mapa = mapaClaves(items, alias);
  const idsActivos = new Set(items.map((i) => i.id));
  const setQuitar = new Set(quitar.map((q) => q.nombre_clave));

  const { rows: prods } = await db.query(
    `SELECT p.id, p.almacen_id, p.nombre, p.nombre_clave, p.unidad, p.catalogo_id,
            p.precio_venta::float8 AS precio_venta, p.precio_costo::float8 AS precio_costo,
            p.existencias::float8 AS existencias
       FROM productos p JOIN almacenes a ON a.id = p.almacen_id AND a.activo
      WHERE p.activo
      ORDER BY p.nombre`
  );
  const porSede = new Map(almacenes.map((a) => [a.id, { almacen: a, enlazados: 0, coinciden: 0, quitar: 0, pendientes: 0, items: new Set(), juntan: 0 }]));
  const pendientes = new Map();
  for (const p of prods) {
    const s = porSede.get(p.almacen_id);
    if (!s) continue;
    let itemId = null;
    if (p.catalogo_id && idsActivos.has(p.catalogo_id)) {
      s.enlazados++;
      itemId = p.catalogo_id;
    } else if (mapa.has(p.nombre_clave)) {
      s.coinciden++;
      itemId = mapa.get(p.nombre_clave);
    } else if (setQuitar.has(p.nombre_clave)) {
      s.quitar++;
    } else {
      s.pendientes++;
      if (!pendientes.has(p.nombre_clave)) pendientes.set(p.nombre_clave, { clave: p.nombre_clave, nombres: new Map(), sedes: [], existencias: 0, unidad: p.unidad, precios: [], costos: [] });
      const g = pendientes.get(p.nombre_clave);
      g.nombres.set(p.nombre, (g.nombres.get(p.nombre) || 0) + 1);
      g.sedes.push({ almacenId: p.almacen_id, almacen: s.almacen.nombre, productoId: p.id, existencias: p.existencias });
      g.existencias += p.existencias;
      if (p.precio_venta > 0) g.precios.push(p.precio_venta);
      if (p.precio_costo > 0) g.costos.push(p.precio_costo);
    }
    if (itemId) {
      if (s.items.has(itemId)) s.juntan++;
      s.items.add(itemId);
    }
  }
  const sugerir = sugeridor(items, alias);
  const listaPendientes = [...pendientes.values()]
    .map((g) => {
      const nombre = [...g.nombres.entries()].sort((a, b) => b[1] - a[1])[0][0];
      return {
        clave: g.clave,
        nombre,
        sedes: g.sedes,
        existencias: g.existencias,
        unidad: g.unidad,
        precio: masComun(g.precios),
        costo: masComun(g.costos),
        sugerencias: sugerir(nombre),
      };
    })
    .sort((a, b) => (b.sugerencias[0]?.parecido || 0) - (a.sugerencias[0]?.parecido || 0) || a.nombre.localeCompare(b.nombre, 'es'));

  const sedes = [...porSede.values()].map((s) => ({
    almacen: s.almacen,
    enlazados: s.enlazados,
    coinciden: s.coinciden,
    juntan: s.juntan,
    quitar: s.quitar,
    pendientes: s.pendientes,
    faltan: items.length - s.items.size, // se crean en cero al activar
  }));
  return { almacenes, items, alias, quitar, sedes, pendientes: listaPendientes };
}

function masComun(valores) {
  if (!valores.length) return 0;
  const c = new Map();
  for (const v of valores) c.set(v, (c.get(v) || 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0];
}

// ---------------------------------------------------------------- reglas de nombres

// ¿Ese nombre ya lo usa otro producto del catálogo (como nombre o como otro nombre)?
async function nombreOcupado(db, nombre, { excepto = null } = {}) {
  const clave = claveNombre(nombre);
  const { rows } = await db.query(
    `SELECT id, nombre, 'nombre' AS como FROM catalogo WHERE activo AND nombre_clave = $1 AND ($2::int IS NULL OR id <> $2)
     UNION ALL
     SELECT c.id, c.nombre, 'alias' FROM catalogo_alias a JOIN catalogo c ON c.id = a.catalogo_id
      WHERE c.activo AND a.nombre_clave = $1 AND ($2::int IS NULL OR c.id <> $2)
     LIMIT 1`,
    [clave, excepto]
  );
  return rows[0] || null;
}

function partirOtros(texto) {
  return String(texto || '')
    .split(/\s*[|;\n]\s*/)
    .map(limpiarNombre)
    .filter(Boolean);
}

// Deja los otros nombres de un producto exactamente como dice la lista.
async function ponerAlias(db, itemId, nombres) {
  const item = (await db.query('SELECT nombre_clave FROM catalogo WHERE id = $1', [itemId])).rows[0];
  await db.query('DELETE FROM catalogo_alias WHERE catalogo_id = $1', [itemId]);
  const vistos = new Set();
  for (const n of nombres) {
    const clave = claveNombre(n);
    if (!clave || clave === item.nombre_clave || vistos.has(clave)) continue;
    vistos.add(clave);
    const otro = await nombreOcupado(db, n, { excepto: itemId });
    if (otro) throw new Error(`«${n}» ya es ${otro.como === 'nombre' ? 'el nombre' : 'otro nombre'} de «${otro.nombre}» en el catálogo.`);
    await db.query(
      `INSERT INTO catalogo_alias (nombre_clave, nombre, catalogo_id) VALUES ($1,$2,$3)
       ON CONFLICT (nombre_clave) DO UPDATE SET nombre = EXCLUDED.nombre, catalogo_id = EXCLUDED.catalogo_id`,
      [clave, n, itemId]
    );
    await db.query('DELETE FROM catalogo_quitar WHERE nombre_clave = $1', [clave]);
  }
}

async function agregarAlias(db, itemId, nombre) {
  const clave = claveNombre(nombre);
  const item = (await db.query('SELECT nombre_clave FROM catalogo WHERE id = $1 AND activo', [itemId])).rows[0];
  if (!item) throw new Error('Ese producto ya no está en el catálogo.');
  if (clave === item.nombre_clave) return;
  const otro = await nombreOcupado(db, nombre, { excepto: itemId });
  if (otro && otro.como === 'nombre') throw new Error(`«${nombre}» es el nombre de «${otro.nombre}» en el catálogo.`);
  await db.query(
    `INSERT INTO catalogo_alias (nombre_clave, nombre, catalogo_id) VALUES ($1,$2,$3)
     ON CONFLICT (nombre_clave) DO UPDATE SET nombre = EXCLUDED.nombre, catalogo_id = EXCLUDED.catalogo_id`,
    [clave, limpiarNombre(nombre), itemId]
  );
  await db.query('DELETE FROM catalogo_quitar WHERE nombre_clave = $1', [clave]);
}

// ---------------------------------------------------------------- sincronizar con los almacenes

/* Deja cada almacén igual al catálogo. Con `itemIds` solo esos productos; con `almacenIds`
   solo esos almacenes. Trabaja en el cliente que le pasen (debe estar en una transacción). */
async function sincronizar(client, { itemIds = null, almacenIds = null, usuarioId = null, soloCatalogo = false } = {}) {
  const r = { enlazados: 0, juntados: 0, creados: 0, devueltos: 0, quitados: 0, actualizados: 0 };
  const items = (await itemsActivos(client)).filter((i) => !itemIds || itemIds.includes(i.id));
  const alias = await aliasDe(client);
  const clavesDe = new Map(items.map((i) => [i.id, new Set([i.nombre_clave])]));
  for (const a of alias) if (clavesDe.has(a.catalogo_id)) clavesDe.get(a.catalogo_id).add(a.nombre_clave);
  const { rows: preciosPropios } = await client.query('SELECT catalogo_id, almacen_id, precio::float8 AS precio FROM catalogo_precios');
  const propio = new Map(preciosPropios.map((p) => [`${p.catalogo_id}:${p.almacen_id}`, p.precio]));
  const quitar = new Set((await client.query('SELECT nombre_clave FROM catalogo_quitar')).rows.map((x) => x.nombre_clave));
  const excluidos = new Set((await client.query('SELECT catalogo_id, almacen_id FROM catalogo_excluidos')).rows.map((x) => `${x.catalogo_id}:${x.almacen_id}`));

  const almacenes = (await almacenesActivos(client)).filter((a) => !almacenIds || almacenIds.includes(a.id));
  for (const a of almacenes) {
    const { rows: prods } = await client.query(
      `SELECT p.*, p.existencias::float8 AS ex, COALESCE(v.n, 0)::int AS ventas
         FROM productos p
         LEFT JOIN (SELECT i.producto_id, COUNT(*) AS n FROM documento_items i
                     JOIN productos q ON q.id = i.producto_id AND q.almacen_id = $1 GROUP BY 1) v ON v.producto_id = p.id
        WHERE p.almacen_id = $1
        ORDER BY p.id`,
      [a.id]
    );
    const activos = prods.filter((p) => p.activo);

    for (const it of items) {
      const claves = clavesDe.get(it.id);
      const cand = activos.filter((p) => p.catalogo_id === it.id || (!p.catalogo_id && claves.has(p.nombre_clave)) || (p.catalogo_id && !items.some((x) => x.id === p.catalogo_id) && !itemIds && claves.has(p.nombre_clave)));
      if (excluidos.has(`${it.id}:${a.id}`)) {
        // Quitado solo de este almacén: lo que tenga con ese nombre sale (no se borra) y no se crea.
        for (const p of cand.filter((x) => x.activo)) {
          await client.query('UPDATE productos SET activo = false, catalogo_id = $2, actualizado_en = now() WHERE id = $1', [p.id, it.id]);
          p.activo = false;
          p.catalogo_id = it.id;
          r.quitados++;
        }
        continue;
      }
      let keeper;
      if (cand.length === 0) {
        // ¿Lo tuvo y está quitado? Se devuelve (con sus existencias de entonces); si no, se crea en cero.
        const viejo =
          prods.find((p) => !p.activo && p.catalogo_id === it.id) ||
          prods.find((p) => !p.activo && !p.catalogo_id && claves.has(p.nombre_clave));
        if (viejo) {
          keeper = viejo;
          r.devueltos++;
        } else {
          await liberarNombre(client, a.id, it.nombre, null);
          const { rows } = await client.query(
            `INSERT INTO productos (almacen_id, nombre, unidad, precio_venta, precio_costo, existencias, controla_stock, catalogo_id)
             VALUES ($1,$2,$3,$4,$5,0,$6,$7) RETURNING *`,
            [a.id, it.nombre, it.unidad, propio.get(`${it.id}:${a.id}`) ?? it.precio_venta, it.precio_costo, it.controla_stock, it.id]
          );
          prods.push(rows[0]);
          r.creados++;
          continue;
        }
      } else {
        keeper = cand
          .slice()
          .sort(
            (x, y) =>
              (y.catalogo_id === it.id) - (x.catalogo_id === it.id) ||
              (y.nombre_clave === it.nombre_clave) - (x.nombre_clave === it.nombre_clave) ||
              y.ventas - x.ventas ||
              y.ex - x.ex ||
              x.id - y.id
          )[0];
        const otros = cand.filter((p) => p.id !== keeper.id);
        if (otros.length) {
          await unificarProductos(null, {
            almacenId: a.id,
            realId: keeper.id,
            repetidoIds: otros.map((p) => p.id),
            recalcularCosto: false,
            marcarDefecto: false,
            sumarExistencias: true,
            usuarioId,
            aplicar: true,
            cliente: client,
          });
          for (const o of otros) {
            o.activo = false;
            o.catalogo_id = null;
          }
          r.juntados += otros.length;
        }
      }

      // Sin precio general (0) se respeta el precio que ya tenía ese almacén.
      const precio = propio.get(`${it.id}:${a.id}`) ?? (it.precio_venta > 0 ? it.precio_venta : Number(keeper.precio_venta) || 0);
      const costo = it.precio_costo > 0 ? it.precio_costo : Number(keeper.precio_costo);
      const cambia =
        keeper.catalogo_id !== it.id ||
        !keeper.activo ||
        keeper.nombre !== it.nombre ||
        keeper.unidad !== it.unidad ||
        Number(keeper.precio_venta) !== precio ||
        Number(keeper.precio_costo) !== costo ||
        keeper.controla_stock !== it.controla_stock;
      if (!cambia) continue;
      if (keeper.catalogo_id !== it.id) r.enlazados++;
      else r.actualizados++;
      if (keeper.nombre !== it.nombre) await liberarNombre(client, a.id, it.nombre, keeper.id);
      await client.query(
        `UPDATE productos SET catalogo_id = $2, nombre = $3, unidad = $4, precio_venta = $5, precio_costo = $6,
                controla_stock = $7, activo = true, actualizado_en = now()
          WHERE id = $1`,
        [keeper.id, it.id, it.nombre, it.unidad, precio, costo, it.controla_stock]
      );
      Object.assign(keeper, { catalogo_id: it.id, nombre: it.nombre, activo: true });
    }

    if (!itemIds) {
      // Con el catálogo como lista completa, lo que no quedó enlazado a ningún producto del
      // catálogo sale del almacén (no se borra; sus ventas quedan intactas).
      if (soloCatalogo) {
        for (const p of prods) {
          if (!p.activo || p.catalogo_id) continue;
          await client.query('UPDATE productos SET activo = false, actualizado_en = now() WHERE id = $1', [p.id]);
          p.activo = false;
          r.quitados++;
        }
      }
      // Lo que quedó enlazado a un producto que ya no está en el catálogo, y los nombres marcados
      // para quitar: salen del almacén (no se borran; sus ventas quedan intactas).
      const idsItems = new Set(items.map((i) => i.id));
      for (const p of prods) {
        if (!p.activo) continue;
        const huerfano = p.catalogo_id && !idsItems.has(p.catalogo_id);
        const marcado = !p.catalogo_id && quitar.has(p.nombre_clave);
        if (!huerfano && !marcado) continue;
        await client.query('UPDATE productos SET activo = false, catalogo_id = NULL, actualizado_en = now() WHERE id = $1', [p.id]);
        p.activo = false;
        r.quitados++;
      }
    }
  }
  return r;
}

// Antes de ponerle a un producto el nombre del catálogo: si otro producto (quitado) de ese
// almacén ya se llama exactamente así, se le cambia el nombre para que no choquen.
async function liberarNombre(client, almacenId, nombre, exceptoId) {
  const { rows } = await client.query(
    `SELECT id, nombre, activo FROM productos
      WHERE almacen_id = $1 AND (nombre = $2 OR (activo AND nombre_clave = $3)) AND ($4::int IS NULL OR id <> $4)`,
    [almacenId, nombre, claveNombre(nombre), exceptoId]
  );
  for (const p of rows) {
    await client.query(
      `UPDATE productos SET nombre = left(nombre, 140) || ' (antes #' || id || ')', activo = false, catalogo_id = NULL,
              actualizado_en = now() WHERE id = $1`,
      [p.id]
    );
  }
}

async function enTransaccion(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = await fn(client);
    await client.query('COMMIT');
    return r;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------- productos del catálogo

// El nombre de una variante es «base + variante». Si no hay base, es el nombre tal cual.
function componerNombre(base, variante) {
  return limpiarNombre([base, variante].filter(Boolean).join(' '));
}

function datosItem(d) {
  const base = limpiarNombre(d.base || '');
  const variante = limpiarNombre(d.variante || '');
  if (variante && !base) throw new Error('Para poner una variante, escribe también el producto base.');
  const nombre = base && variante ? componerNombre(base, variante) : limpiarNombre(d.nombre || base);
  if (!nombre) throw new Error('El producto necesita un nombre.');
  const venta = aNumero(d.precio_venta);
  const costo = aNumero(d.precio_costo);
  if (venta < 0 || costo < 0) throw new Error('Los precios no pueden ser negativos.');
  return {
    nombre,
    base: base && variante ? base : null,
    variante: base && variante ? variante : null,
    // undefined = no se toca; '' o null = sin categoría.
    categoria: d.categoria === undefined ? undefined : d.categoria,
    unidad: String(d.unidad || 'unidad').trim().slice(0, 30) || 'unidad',
    precio_venta: venta,
    precio_costo: costo,
    controla_stock: d.controla_stock === undefined ? true : aBooleano(d.controla_stock, true),
    // undefined = no se toca.
    usa_color: d.usa_color === undefined ? undefined : aBooleano(d.usa_color, false),
    colores: d.colores === undefined ? undefined : partirColores(d.colores),
    // undefined = no se toca; '' = sin código.
    codigo: d.codigo === undefined ? undefined : String(d.codigo || '').trim().toUpperCase().slice(0, 30),
  };
}

// El código no puede estar en otro producto del catálogo.
async function ponerCodigo(c, id, codigo) {
  if (codigo === undefined) return;
  if (codigo) {
    const { rows } = await c.query('SELECT nombre FROM catalogo WHERE activo AND upper(codigo) = $1 AND id <> $2', [codigo, id]);
    if (rows.length) throw new Error(`El código ${codigo} ya lo tiene «${rows[0].nombre}».`);
  }
  await c.query('UPDATE catalogo SET codigo = $2 WHERE id = $1', [id, codigo || null]);
}

// ---------------------------------------------------------------- variantes de color → un producto con colores

/* Las variantes que solo son colores (LAMINA NACIONAL BLANCO, … PLATA, … MARMOL) pasan a ser UN
   producto «LAMINA NACIONAL», con un precio y un inventario, que se vende por color. Las
   existencias de las variantes se suman en cada almacén y sus nombres quedan como «otros
   nombres» (un Excel viejo los sigue reconociendo). Las ventas viejas no se tocan. */
async function juntarEnColores(pool, { base, usuarioId }) {
  const b = limpiarNombre(base || '');
  if (!b) throw new Error('Falta el producto base.');
  return enTransaccion(pool, async (c) => {
    const { rows: vars } = await c.query(
      `SELECT * FROM catalogo WHERE activo AND base IS NOT NULL AND lower(base) = lower($1) ORDER BY id FOR UPDATE`,
      [b]
    );
    if (vars.length < 2) throw new Error(`«${b}» no tiene variantes para juntar.`);
    const precios = new Set(vars.map((v) => Number(v.precio_venta)));
    if (precios.size > 1) {
      throw new Error(
        `Las variantes de «${b}» tienen precios distintos (${[...precios].map((p) => p.toLocaleString('es-CO')).join(', ')}). ` +
          'Si de verdad cambian de precio, no son solo colores: déjalas como variantes.'
      );
    }
    const [queda, ...otras] = vars;
    const colores = partirColores(vars.map((v) => v.variante));
    const viejos = vars.map((v) => v.nombre);
    const costo = Math.max(...vars.map((v) => Number(v.precio_costo) || 0));
    // El nombre «base» puede estar usado como otro nombre de alguien: se libera.
    await c.query('DELETE FROM catalogo_alias WHERE nombre_clave = $1', [claveNombre(b)]);
    await c.query(
      `UPDATE catalogo SET nombre = $2, base = NULL, variante = NULL, usa_color = true, colores = $3,
              precio_costo = $4, actualizado_en = now() WHERE id = $1`,
      [queda.id, b, colores, costo]
    );
    await c.query('UPDATE catalogo SET activo = false, actualizado_en = now() WHERE id = ANY($1::int[])', [otras.map((o) => o.id)]);
    await c.query('UPDATE catalogo_alias SET catalogo_id = $1 WHERE catalogo_id = ANY($2::int[])', [queda.id, otras.map((o) => o.id)]);
    await c.query('UPDATE catalogo_precios SET catalogo_id = $1 WHERE catalogo_id = ANY($2::int[]) AND NOT EXISTS (SELECT 1 FROM catalogo_precios x WHERE x.catalogo_id = $1 AND x.almacen_id = catalogo_precios.almacen_id)', [queda.id, otras.map((o) => o.id)]);
    await c.query('DELETE FROM catalogo_precios WHERE catalogo_id = ANY($1::int[])', [otras.map((o) => o.id)]);
    for (const n of viejos) {
      const clave = claveNombre(n);
      if (clave === claveNombre(b)) continue;
      await c.query(
        `INSERT INTO catalogo_alias (nombre_clave, nombre, catalogo_id) VALUES ($1,$2,$3)
         ON CONFLICT (nombre_clave) DO UPDATE SET nombre = EXCLUDED.nombre, catalogo_id = EXCLUDED.catalogo_id`,
        [clave, n, queda.id]
      );
    }
    let r = null;
    if (await catalogoActivo(c)) {
      // En cada almacén, los productos de las otras variantes se juntan con el que queda.
      const { rows: almacenes } = await c.query('SELECT id FROM almacenes WHERE activo');
      for (const a of almacenes) {
        const { rows: prods } = await c.query(
          `SELECT id, catalogo_id FROM productos WHERE almacen_id = $1 AND activo AND catalogo_id = ANY($2::int[]) ORDER BY (catalogo_id = $3) DESC, id`,
          [a.id, vars.map((v) => v.id), queda.id]
        );
        if (prods.length > 1) {
          let keep = prods[0];
          if (keep.catalogo_id !== queda.id) await c.query('UPDATE productos SET catalogo_id = $1 WHERE id = $2', [queda.id, keep.id]);
          await unificarProductos(null, {
            almacenId: a.id,
            realId: keep.id,
            repetidoIds: prods.slice(1).map((p) => p.id),
            recalcularCosto: false,
            marcarDefecto: false,
            sumarExistencias: true,
            usuarioId,
            aplicar: true,
            cliente: c,
          });
          await c.query('UPDATE productos SET catalogo_id = NULL WHERE id = ANY($1::int[])', [prods.slice(1).map((p) => p.id)]);
        } else if (prods.length === 1 && prods[0].catalogo_id !== queda.id) {
          await c.query('UPDATE productos SET catalogo_id = $1 WHERE id = $2', [queda.id, prods[0].id]);
        }
      }
      r = await sincronizar(c, { itemIds: [queda.id], usuarioId });
    }
    return { id: queda.id, nombre: b, colores, juntadas: otras.length, sync: r };
  });
}

// ---------------------------------------------------------------- categorías

// Acepta el id o el nombre. Con un nombre que no existe, la crea.
async function resolverCategoria(db, valor) {
  if (valor === undefined) return undefined;
  if (valor === null || String(valor).trim() === '') return null;
  if (/^\d+$/.test(String(valor))) {
    const { rows } = await db.query('SELECT id FROM categorias WHERE id = $1', [Number(valor)]);
    if (rows.length) return rows[0].id;
  }
  const nombre = limpiarNombre(valor).slice(0, 60);
  const { rows } = await db.query(
    `INSERT INTO categorias (nombre) VALUES ($1)
     ON CONFLICT (nombre_clave) DO UPDATE SET nombre = categorias.nombre
     RETURNING id`,
    [nombre]
  );
  return rows[0].id;
}

async function listarCategorias(db) {
  const { rows } = await db.query(
    `SELECT g.id, g.nombre, COUNT(c.id) FILTER (WHERE c.activo)::int AS productos
       FROM categorias g LEFT JOIN catalogo c ON c.categoria_id = g.id
      GROUP BY g.id ORDER BY g.nombre`
  );
  return rows;
}

async function crearCategoria(db, nombre) {
  const n = limpiarNombre(nombre).slice(0, 60);
  if (!n) throw new Error('La categoría necesita un nombre.');
  const { rows } = await db.query('SELECT 1 FROM categorias WHERE nombre_clave = $1', [claveNombre(n)]);
  if (rows.length) throw new Error(`Ya existe la categoría «${n}».`);
  await db.query('INSERT INTO categorias (nombre) VALUES ($1)', [n]);
}

async function renombrarCategoria(db, id, nombre) {
  const n = limpiarNombre(nombre).slice(0, 60);
  if (!n) throw new Error('La categoría necesita un nombre.');
  const { rows } = await db.query('SELECT 1 FROM categorias WHERE nombre_clave = $1 AND id <> $2', [claveNombre(n), id]);
  if (rows.length) throw new Error(`Ya existe la categoría «${n}».`);
  await db.query('UPDATE categorias SET nombre = $2 WHERE id = $1', [id, n]);
}

// Los productos quedan sin categoría; no se borra ningún producto.
async function borrarCategoria(db, id) {
  await db.query('DELETE FROM categorias WHERE id = $1', [id]);
}

// Varios productos a una categoría de una vez.
async function moverACategoria(db, itemIds, categoria) {
  const ids = (itemIds || []).map(Number).filter(Boolean);
  if (!ids.length) throw new Error('Marca al menos un producto.');
  const cat = await resolverCategoria(db, categoria);
  await db.query('UPDATE catalogo SET categoria_id = $2, actualizado_en = now() WHERE id = ANY($1::int[])', [ids, cat]);
  return ids.length;
}

async function crearItem(pool, datos, { usuarioId } = {}) {
  const d = datosItem(datos);
  return enTransaccion(pool, async (c) => {
    const otro = await nombreOcupado(c, d.nombre);
    if (otro) throw new Error(`Ya está en el catálogo como «${otro.nombre}».`);
    const categoriaId = await resolverCategoria(c, d.categoria);
    const { rows } = await c.query(
      `INSERT INTO catalogo (nombre, unidad, precio_venta, precio_costo, controla_stock, base, variante, categoria_id,
                             usa_color, colores)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [d.nombre, d.unidad, d.precio_venta, d.precio_costo, d.controla_stock, d.base, d.variante, categoriaId ?? null,
       Boolean(d.usa_color), d.colores && d.colores.length ? d.colores : null]
    );
    const id = rows[0].id;
    await ponerCodigo(c, id, d.codigo);
    if (datos.otros !== undefined) await ponerAlias(c, id, partirOtros(datos.otros));
    await c.query('DELETE FROM catalogo_quitar WHERE nombre_clave = $1', [claveNombre(d.nombre)]);
    if (await catalogoActivo(c)) await sincronizar(c, { itemIds: [id], usuarioId });
    return id;
  });
}

async function editarItem(pool, id, datos, { usuarioId } = {}) {
  const d = datosItem(datos);
  return enTransaccion(pool, async (c) => {
    const { rows } = await c.query('SELECT * FROM catalogo WHERE id = $1 FOR UPDATE', [id]);
    if (!rows.length) throw new Error('Producto no encontrado.');
    const antes = rows[0];
    const otro = await nombreOcupado(c, d.nombre, { excepto: id });
    if (otro && otro.como === 'nombre') throw new Error(`Ya hay otro producto en el catálogo que se llama «${otro.nombre}».`);
    if (otro) await c.query('DELETE FROM catalogo_alias WHERE nombre_clave = $1', [claveNombre(d.nombre)]);
    const categoriaId = await resolverCategoria(c, d.categoria);
    await c.query(
      `UPDATE catalogo SET nombre = $2, unidad = $3, precio_venta = $4, precio_costo = $5, controla_stock = $6,
              base = $7, variante = $8,
              categoria_id = CASE WHEN $9 THEN categoria_id ELSE $10::int END,
              usa_color = COALESCE($11::boolean, usa_color),
              colores = CASE WHEN $12::boolean THEN colores ELSE $13::text[] END,
              actualizado_en = now() WHERE id = $1`,
      [id, d.nombre, d.unidad, d.precio_venta, d.precio_costo, d.controla_stock, d.base, d.variante,
       categoriaId === undefined, categoriaId ?? null,
       d.usa_color === undefined ? null : d.usa_color,
       d.colores === undefined, d.colores && d.colores.length ? d.colores : null]
    );
    await ponerCodigo(c, id, d.codigo);
    if (datos.otros !== undefined) await ponerAlias(c, id, partirOtros(datos.otros));
    // El nombre anterior queda como «otro nombre»: así un Excel viejo lo sigue reconociendo.
    if (claveNombre(antes.nombre) !== claveNombre(d.nombre)) await agregarAlias(c, id, antes.nombre);
    if (await catalogoActivo(c)) await sincronizar(c, { itemIds: [id], usuarioId });
  });
}

// Quitar de algunos almacenes nada más: el producto sigue en el catálogo y en los demás.
async function quitarDeAlmacenes(pool, id, almacenIds, { usuarioId } = {}) {
  const ids = [...new Set((almacenIds || []).map(Number).filter((n) => n > 0))];
  if (!ids.length) throw new Error('Escoge al menos un almacén.');
  return enTransaccion(pool, async (c) => {
    const { rows } = await c.query('SELECT id FROM catalogo WHERE id = $1 AND activo', [id]);
    if (!rows.length) throw new Error('Producto no encontrado.');
    for (const a of ids) {
      await c.query(
        'INSERT INTO catalogo_excluidos (catalogo_id, almacen_id, creado_por) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
        [id, a, usuarioId || null]
      );
    }
    const { rowCount } = await c.query(
      'UPDATE productos SET activo = false, actualizado_en = now() WHERE catalogo_id = $1 AND almacen_id = ANY($2::int[]) AND activo',
      [id, ids]
    );
    return rowCount;
  });
}

// Lo vuelve a poner en un almacén del que se había quitado (con las existencias que tenía).
async function devolverAAlmacen(pool, id, almacenId, { usuarioId } = {}) {
  return enTransaccion(pool, async (c) => {
    await c.query('DELETE FROM catalogo_excluidos WHERE catalogo_id = $1 AND almacen_id = $2', [id, almacenId]);
    if (await catalogoActivo(c)) await sincronizar(c, { itemIds: [Number(id)], almacenIds: [Number(almacenId)], usuarioId });
  });
}

async function quitarItem(pool, id) {
  return enTransaccion(pool, async (c) => {
    await c.query('UPDATE catalogo SET activo = false, actualizado_en = now() WHERE id = $1', [id]);
    // En los almacenes sale del catálogo (no se borra: las facturas viejas quedan como estaban).
    const { rowCount } = await c.query(
      'UPDATE productos SET activo = false, actualizado_en = now() WHERE catalogo_id = $1 AND activo',
      [id]
    );
    return rowCount;
  });
}

async function devolverItem(pool, id, { usuarioId } = {}) {
  return enTransaccion(pool, async (c) => {
    const { rows } = await c.query('SELECT nombre FROM catalogo WHERE id = $1', [id]);
    if (!rows.length) throw new Error('Producto no encontrado.');
    const otro = await nombreOcupado(c, rows[0].nombre, { excepto: id });
    if (otro) throw new Error(`No se puede devolver: «${otro.nombre}» ya usa ese nombre en el catálogo.`);
    await c.query('UPDATE catalogo SET activo = true, actualizado_en = now() WHERE id = $1', [id]);
    if (await catalogoActivo(c)) await sincronizar(c, { itemIds: [Number(id)], usuarioId });
  });
}

// precio null o '' = vuelve al precio general.
async function precioPropio(pool, itemId, almacenId, precio, { usuarioId } = {}) {
  return enTransaccion(pool, async (c) => {
    if (precio === null || precio === undefined || String(precio).trim() === '') {
      await c.query('DELETE FROM catalogo_precios WHERE catalogo_id = $1 AND almacen_id = $2', [itemId, almacenId]);
    } else {
      const v = aNumero(precio);
      if (v < 0) throw new Error('El precio no puede ser negativo.');
      await c.query(
        `INSERT INTO catalogo_precios (catalogo_id, almacen_id, precio) VALUES ($1,$2,$3)
         ON CONFLICT (catalogo_id, almacen_id) DO UPDATE SET precio = EXCLUDED.precio`,
        [itemId, almacenId, v]
      );
    }
    if (await catalogoActivo(c)) await sincronizar(c, { itemIds: [Number(itemId)], almacenIds: [Number(almacenId)], usuarioId });
  });
}

// ---------------------------------------------------------------- decisiones de emparejar

/* decisiones: [{ clave, nombre, accion: 'es'|'nuevo'|'quitar', destino }]
   · es: ese nombre es otro nombre del producto `destino` (id o nombre del catálogo).
   · nuevo: se agrega al catálogo tal cual (nombre, unidad y precio más común).
   · quitar: se saca de los almacenes al activar. */
async function guardarDecisiones(pool, decisiones, { usuarioId } = {}) {
  const r = { es: 0, nuevo: 0, quitar: 0, errores: [] };
  const sit = await situacion(pool);
  const pend = new Map(sit.pendientes.map((p) => [p.clave, p]));
  await enTransaccion(pool, async (c) => {
    for (const d of decisiones) {
      const accion = String(d.accion || '').trim();
      if (!accion) continue;
      const clave = d.clave || claveNombre(d.nombre);
      const p = pend.get(clave);
      const nombre = limpiarNombre(d.nombre || (p && p.nombre) || '');
      if (!nombre) continue;
      try {
        await c.query('SAVEPOINT d');
        if (accion === 'es') {
          const destino = await buscarItem(c, d.destino);
          if (!destino) throw new Error(`«${d.destino}» no está en el catálogo.`);
          await agregarAlias(c, destino.id, nombre);
          r.es++;
        } else if (accion === 'nuevo') {
          const otro = await nombreOcupado(c, nombre);
          if (otro) {
            await agregarAlias(c, otro.id, nombre);
            r.es++;
          } else {
            const sug = sugerirCategoria(nombre);
            const marca = detectarMarca(nombre);
            await c.query(
              `INSERT INTO catalogo (nombre, unidad, precio_venta, precio_costo, categoria_id, base, variante) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
              [nombre, (p && p.unidad) || 'unidad', (p && p.precio) || 0, (p && p.costo) || 0,
               sug ? await resolverCategoria(c, sug) : null, marca ? marca.base : null, marca ? marca.variante : null]
            );
            await c.query('DELETE FROM catalogo_quitar WHERE nombre_clave = $1', [claveNombre(nombre)]);
            r.nuevo++;
          }
        } else if (accion === 'quitar') {
          await c.query('DELETE FROM catalogo_alias WHERE nombre_clave = $1', [claveNombre(nombre)]);
          await c.query(
            `INSERT INTO catalogo_quitar (nombre_clave, nombre) VALUES ($1,$2)
             ON CONFLICT (nombre_clave) DO UPDATE SET nombre = EXCLUDED.nombre`,
            [claveNombre(nombre), nombre]
          );
          r.quitar++;
        }
        await c.query('RELEASE SAVEPOINT d');
      } catch (err) {
        await c.query('ROLLBACK TO SAVEPOINT d');
        r.errores.push(`«${nombre}»: ${err.message}`);
      }
    }
    if (await catalogoActivo(c)) Object.assign(r, { sync: await sincronizar(c, { usuarioId }) });
  });
  return r;
}

async function buscarItem(db, ref) {
  if (ref === null || ref === undefined || ref === '') return null;
  if (/^\d+$/.test(String(ref))) {
    const { rows } = await db.query('SELECT * FROM catalogo WHERE id = $1 AND activo', [Number(ref)]);
    if (rows.length) return rows[0];
  }
  const clave = claveNombre(ref);
  const { rows } = await db.query(
    `SELECT c.* FROM catalogo c WHERE c.activo AND c.nombre_clave = $1
     UNION ALL
     SELECT c.* FROM catalogo_alias a JOIN catalogo c ON c.id = a.catalogo_id WHERE c.activo AND a.nombre_clave = $1
     LIMIT 1`,
    [clave]
  );
  return rows[0] || null;
}

async function deshacerQuitar(pool, clave) {
  await pool.query('DELETE FROM catalogo_quitar WHERE nombre_clave = $1', [clave]);
}
async function borrarAlias(pool, clave) {
  await pool.query('DELETE FROM catalogo_alias WHERE nombre_clave = $1', [clave]);
}

// ---------------------------------------------------------------- activar

async function activar(pool, { usuarioId, aplicar, enCero = false }) {
  const sit = await situacion(pool);
  if (sit.items.length === 0) throw new Error('El catálogo está vacío: primero sube el Excel con los productos.');
  if (aplicar && sit.pendientes.length) {
    throw new Error(`Todavía hay ${sit.pendientes.length} nombre(s) sin decidir en «Emparejar».`);
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = await sincronizar(client, { usuarioId });
    if (enCero) r.enCero = await todoEnCero(client, { usuarioId });
    if (aplicar) {
      await ponerAjuste(client, 'catalogo_activo', 'si');
      await ponerAjuste(client, 'catalogo_activado_en', new Date().toISOString());
      await client.query('COMMIT');
      olvidarEstado();
      await asegurarCandado(pool);
    } else {
      await client.query('ROLLBACK');
    }
    return { ...r, pendientes: sit.pendientes.length, aplicado: Boolean(aplicar) };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Inventario inicial: todos los productos del catálogo quedan en 0 en todos los almacenes,
// para que la gente de inventario ingrese las cantidades contadas. Cada cambio queda en el kardex.
async function todoEnCero(client, { usuarioId }) {
  const { rows } = await client.query(
    `SELECT id, existencias::float8 AS e FROM productos
      WHERE activo AND catalogo_id IS NOT NULL AND existencias <> 0`
  );
  for (const p of rows) {
    await client.query('UPDATE productos SET existencias = 0, actualizado_en = now() WHERE id = $1', [p.id]);
    await client.query(
      `INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, nota, registrado_por)
       VALUES ($1, 'ajuste', $2, 'Inventario inicial del catálogo general: arranca en 0', $3)`,
      [p.id, -p.e, usuarioId || null]
    );
  }
  return rows.length;
}

// Volver atrás: los almacenes pueden otra vez crear y editar sus productos. No deshace lo que
// ya se juntó ni renombró; solo apaga el catálogo general.
async function desactivar(pool) {
  await ponerAjuste(pool, 'catalogo_activo', 'no');
  olvidarEstado();
}

// Cuando se crea un almacén nuevo con el catálogo activo, nace con todos los productos en cero.
async function prepararAlmacen(pool, almacenId, { usuarioId } = {}) {
  if (!(await catalogoActivo(pool))) return null;
  return enTransaccion(pool, (c) => sincronizar(c, { almacenIds: [Number(almacenId)], usuarioId }));
}

// ---------------------------------------------------------------- Excel

function norm(t) {
  return String(t || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hojaDe(filas, anchos) {
  const h = XLSX.utils.json_to_sheet(filas);
  if (anchos) h['!cols'] = anchos.map((w) => ({ wch: w }));
  return h;
}

const INSTRUCCIONES = [
  ['CATÁLOGO GENERAL — cómo llenar este archivo'],
  [''],
  ['Hoja «Catálogo»: una fila por producto. Es la lista que van a tener TODOS los almacenes.'],
  ['· CATEGORIA: Iluminación, Láminas, WPC… (si no existe, se crea). Vacío = sin categoría.'],
  ['· NOMBRE: como debe llamarse en todos los almacenes. No puede repetirse.'],
  ['· PRODUCTO BASE y VARIANTE: para productos con referencias o proveedores. Ej: base «LAMINA NACIONAL»'],
  ['   y variantes «BLANCO», «MARMOL PLATA», «EJECUTIVO»; base «LED 12W RED/INC» y variantes «MERCURY»,'],
  ['   «KERNEL», «TITANIO». Cada variante es una fila, con su costo, su precio y su propio inventario.'],
  ['   Si llenas las dos, el NOMBRE queda «base + variante» (puedes dejar NOMBRE vacío).'],
  ['· COLORES: para láminas, WPC, UV, perfilería, rollos… UN producto con un precio y un inventario, que'],
  ['   se vende por color: «BLANCO, MARMOL, PLATA». Al facturar se escoge el color (no cambia precio ni'],
  ['   inventario). Es la lista con la que arranca cada almacén; cada uno la ajusta a lo que tiene.'],
  ['   Si el color cambia el precio o el costo (marcas de bombillos), usa VARIANTE, no COLORES.'],
  ['· UNIDAD: unidad, metro, caja… (si la dejas vacía queda «unidad»).'],
  ['· PRECIO VENTA: el precio general.'],
  ['· PRECIO COSTO: opcional. Si lo dejas vacío no se toca el costo que ya tenga cada almacén.'],
  ['· DESCUENTA INVENTARIO: SI o NO (vacío = SI).'],
  ['· OTROS NOMBRES: cómo lo tienen hoy los almacenes, separados por | . Ej: TOR LAMINA | Tor lamina'],
  ['   Así el sistema sabe que esos productos son este y los junta (sumando sus existencias).'],
  ['· PRECIO <almacén>: solo si ese almacén vende este producto a otro precio. Vacío = precio general.'],
  ['  Las columnas que digan «(informativo)» no se leen al subir el archivo.'],
  [''],
  ['Hoja «Quitar» (opcional): nombres de productos que hoy tienen los almacenes y que se van a sacar'],
  ['(recortes, pruebas, cosas que ya no se venden). No se borran: sus ventas viejas quedan intactas.'],
  [''],
  ['Las existencias NO van en este archivo: cada almacén conserva las suyas, y las que falten se'],
  ['cuentan con «Conteo físico» en Inventario.'],
];

async function libroCatalogo(pool) {
  const { almacenes, items } = await listar(pool);
  const { rows: quitar } = await pool.query('SELECT nombre FROM catalogo_quitar ORDER BY nombre');
  const filas = items.map((it) => {
    const f = {
      CATEGORIA: it.categoria || '',
      CODIGO: it.codigo || '',
      NOMBRE: it.nombre,
      'PRODUCTO BASE': it.base || '',
      VARIANTE: it.variante || '',
      COLORES: it.usa_color ? (it.colores || []).join(', ') : '',
      UNIDAD: it.unidad,
      'PRECIO VENTA': it.precio_venta,
      'PRECIO COSTO': it.precio_costo || '',
      'DESCUENTA INVENTARIO': it.controla_stock ? 'SI' : 'NO',
      'OTROS NOMBRES': it.otros,
    };
    for (const s of it.sedes) f[`PRECIO ${s.almacen}`] = s.precioPropio === null ? '' : s.precioPropio;
    return f;
  });
  if (!filas.length) filas.push(columnasVacias(almacenes));
  return armarLibro(filas, quitar.map((q) => ({ NOMBRE: q.nombre })), almacenes);
}

function columnasVacias(almacenes) {
  const f = { CATEGORIA: '', CODIGO: '', NOMBRE: '', 'PRODUCTO BASE': '', VARIANTE: '', COLORES: '', UNIDAD: '', 'PRECIO VENTA': '', 'PRECIO COSTO': '', 'DESCUENTA INVENTARIO': '', 'OTROS NOMBRES': '' };
  for (const a of almacenes) f[`PRECIO ${a.nombre}`] = '';
  return f;
}

function armarLibro(filas, quitar, almacenes, extra = []) {
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hojaDe(filas, [16, 12, 42, 28, 16, 30, 10, 13, 13, 12, 50, ...almacenes.map(() => 14), ...extra]), 'Catálogo');
  XLSX.utils.book_append_sheet(libro, hojaDe(quitar.length ? quitar : [{ NOMBRE: '' }], [50]), 'Quitar');
  XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet(INSTRUCCIONES), 'Instrucciones');
  return XLSX.write(libro, { type: 'buffer', bookType: 'xlsx' });
}

// Punto de partida: todos los productos que tienen hoy los almacenes, sin repetir nombres.
async function libroInicial(pool) {
  const almacenes = await almacenesActivos(pool);
  const { rows } = await pool.query(
    `SELECT p.nombre, p.nombre_clave, p.unidad, p.precio_venta::float8 AS v, p.precio_costo::float8 AS c,
            p.existencias::float8 AS e, a.nombre AS almacen
       FROM productos p JOIN almacenes a ON a.id = p.almacen_id AND a.activo
      WHERE p.activo ORDER BY p.nombre`
  );
  const g = new Map();
  for (const p of rows) {
    if (!g.has(p.nombre_clave)) g.set(p.nombre_clave, { nombres: new Map(), unidades: [], v: [], c: [], sedes: [], e: 0 });
    const x = g.get(p.nombre_clave);
    x.nombres.set(p.nombre, (x.nombres.get(p.nombre) || 0) + 1);
    x.unidades.push(p.unidad);
    if (p.v > 0) x.v.push(p.v);
    if (p.c > 0) x.c.push(p.c);
    x.sedes.push(`${p.almacen}: ${p.v ? '$' + Math.round(p.v).toLocaleString('es-CO') : '—'}`);
    x.e += p.e;
  }
  const filas = [...g.values()]
    .map((x) => {
      const nombre = [...x.nombres.entries()].sort((a, b) => b[1] - a[1])[0][0];
      const marca = detectarMarca(nombre);
      const f = {
        CATEGORIA: sugerirCategoria(nombre),
        NOMBRE: nombre,
        'PRODUCTO BASE': marca ? marca.base : '',
        VARIANTE: marca ? marca.variante : '',
        UNIDAD: masComunTexto(x.unidades),
        'PRECIO VENTA': masComun(x.v) || '',
        'PRECIO COSTO': masComun(x.c) || '',
        'DESCUENTA INVENTARIO': 'SI',
        'OTROS NOMBRES': '',
      };
      for (const a of almacenes) f[`PRECIO ${a.nombre}`] = '';
      f['EN ALMACENES (informativo)'] = x.sedes.join(' · ');
      return f;
    })
    .sort((a, b) => a.CATEGORIA.localeCompare(b.CATEGORIA, 'es') || a.NOMBRE.localeCompare(b.NOMBRE, 'es'));
  return armarLibro(filas, [], almacenes, [70]);
}


// ---------------------------------------------------------------- sugerencias para la lista inicial
// Solo ayudan a llenar el Excel la primera vez: todo se puede cambiar antes de subirlo.

const REGLAS_CATEGORIA = [
  ['Iluminación', /\b(led|leds|bombillo|bombillos|reflector|reflectores|lampara|lamparas|luminaria|luminarias|panel|aplique|apliques|spot|spod|neon|rgb|alta ?potencia|altapotencia|cinta led|manguera led|canaletas? (de )?luces|canaletas? led|mini ?bala|fram|framel)\b/],
  ['Eléctricos', /\b(cable|duplex|toma|tomas|tomacorriente|interruptor|interruptores|interructor|interr|inter|extension|extencion|estencion|multitoma|protector|polo tierra|caja electrica|cajas electricas|clavija|enchufe|breaker|cinta negra|cinta aislante)\b/],
  ['Láminas y cielo raso', /\b(lamina|laminas|cielo raso|cornisa|corniza|cornizas|cornisas|omega|omegas|vigueta|viguetas|vigetas|angulo|angulos|perfil|perfileria|union|uniones|h union|terminal|jota|jotas|esquinero|teja|tejas|caballete|machimbre|recorte|recortes|pedazo|pedazos)\b/],
  ['WPC y paneles', /\b(wpc|w\.p\.c|wall ?panel|wall panell|piso|pisos|moldura|listones?|riel wpc|uv|marmol|planta|tapete)\b/],
  ['Tornillería y fijación', /\b(tornillo|tornillos|tor|chazo|chazos|chasos|clavo|clavos|tiro|tiros|remache|autoperforante|autoper|drywall|driwall|puntilla)\b/],
  ['Pegantes y siliconas', /\b(silicona|siliconas|sili|silicon|pegante|pegantes|adhesivo|adhesivos|rollo adhesivo|no mas clavo|fix ?all|vinipel|cinta|cintas)\b/],
  ['Herramientas', /\b(taladro|taladros|martillo|martillos|bisturi|bistury|tijera|tijeras|pistola|pulidora|pulidoras|disco|discos|broca|brocas|metro|metros|nivel|palustre|candado|candados|punta|puntas|copa sierra|probador|set cimbra)\b/],
];

function sugerirCategoria(nombre) {
  const t = String(nombre || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  for (const [cat, re] of REGLAS_CATEGORIA) if (re.test(t)) return cat;
  return '';
}

// Las tres marcas de luces. Si el nombre trae UNA sola, se separa en base + variante.
const MARCAS = [
  ['MERCURY', /^(mercury|mercuryy|merc|mer)$/],
  ['KERNEL', /^(kernel|kern|ker|kernl|kernel)$/],
  ['TITANIO', /^(titanio|tita|tit)$/],
];

function detectarMarca(nombre) {
  const partes = limpiarNombre(nombre).split(' ');
  const halladas = [];
  partes.forEach((p, i) => {
    const t = p.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    for (const [marca, re] of MARCAS) if (re.test(t)) halladas.push({ i, marca });
  });
  // «LED 12W MER/TIT/KER» trae varias juntas: no se puede saber cuál es; se deja igual.
  if (halladas.length !== 1 || /\//.test(partes[halladas[0].i])) return null;
  const base = partes.filter((_, i) => i !== halladas[0].i).join(' ');
  if (!base) return null;
  return { base, variante: halladas[0].marca };
}

function masComunTexto(v) {
  const c = new Map();
  for (const x of v) c.set(x, (c.get(x) || 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1])[0][0] || 'unidad';
}

// Los nombres sin decidir, con la sugerencia ya puesta cuando es muy parecida.
async function libroPendientes(pool) {
  const sit = await situacion(pool);
  const filas = sit.pendientes.map((p) => {
    const s = p.sugerencias[0];
    return {
      'NOMBRE ACTUAL': p.nombre,
      'EN ALMACENES (informativo)': p.sedes.map((x) => `${x.almacen} (${x.existencias})`).join(' · '),
      'SUGERENCIA (informativo)': s ? s.nombre : '',
      'PARECIDO (informativo)': s ? Math.round(s.parecido * 100) + '%' : '',
      ES: s && s.parecido >= PARECIDO_SEGURO ? s.nombre : '',
    };
  });
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    libro,
    hojaDe(filas.length ? filas : [{ 'NOMBRE ACTUAL': '', ES: '' }], [42, 60, 42, 10, 42]),
    'Pendientes'
  );
  XLSX.utils.book_append_sheet(
    libro,
    XLSX.utils.aoa_to_sheet([
      ['EMPAREJAR — cómo llenar la columna ES'],
      [''],
      ['· El nombre de un producto del catálogo: es ese mismo producto (se junta con él al activar).'],
      ['· NUEVO: se agrega al catálogo tal como está.'],
      ['· QUITAR: se saca de los almacenes al activar (sus ventas viejas no se tocan).'],
      ['· Vacío: queda pendiente.'],
      [''],
      ['La columna ES ya trae la sugerencia cuando el parecido es alto: revísala antes de subir el archivo.'],
    ]),
    'Instrucciones'
  );
  return XLSX.write(libro, { type: 'buffer', bookType: 'xlsx' });
}

// Lee cualquiera de los dos archivos: el del catálogo o el de pendientes.
function leerArchivo(buffer, almacenes) {
  const libro = XLSX.read(buffer, { type: 'buffer' });
  const nombres = libro.SheetNames;
  const hojaPend = nombres.find((n) => norm(n) === 'pendientes');
  if (hojaPend) return { tipo: 'pendientes', ...leerPendientes(libro.Sheets[hojaPend]) };
  const hojaCat = nombres.find((n) => norm(n) === 'catalogo') || nombres[0];
  const hojaQuitar = nombres.find((n) => norm(n) === 'quitar');
  return { tipo: 'catalogo', ...leerHojaCatalogo(libro.Sheets[hojaCat], almacenes), quitar: hojaQuitar ? leerQuitar(libro.Sheets[hojaQuitar]) : null };
}

function leerPendientes(hoja) {
  const crudas = XLSX.utils.sheet_to_json(hoja, { defval: '', raw: true });
  if (!crudas.length) return { decisiones: [], errores: ['La hoja «Pendientes» está vacía.'] };
  const enc = Object.keys(crudas[0]);
  const colNombre = enc.find((h) => norm(h) === 'nombre actual');
  const colEs = enc.find((h) => norm(h) === 'es');
  if (!colNombre || !colEs) return { decisiones: [], errores: ['Faltan las columnas «NOMBRE ACTUAL» y «ES».'] };
  const decisiones = [];
  for (const f of crudas) {
    const nombre = limpiarNombre(f[colNombre]);
    const es = limpiarNombre(f[colEs]);
    if (!nombre || !es) continue;
    const n = norm(es);
    if (n === 'nuevo') decisiones.push({ nombre, accion: 'nuevo' });
    else if (n === 'quitar') decisiones.push({ nombre, accion: 'quitar' });
    else decisiones.push({ nombre, accion: 'es', destino: es });
  }
  return { decisiones, errores: [] };
}

function leerQuitar(hoja) {
  const crudas = XLSX.utils.sheet_to_json(hoja, { defval: '', raw: true });
  if (!crudas.length) return [];
  const col = Object.keys(crudas[0]).find((h) => ['nombre', 'producto'].includes(norm(h))) || Object.keys(crudas[0])[0];
  return crudas.map((f) => limpiarNombre(f[col])).filter(Boolean);
}

// «PLATA,MARMOL, EJECUTIVO» → ['PLATA','MARMOL','EJECUTIVO']. «NO TIENEN COLOR», «N/A» o vacío → [].
function partirVariantes(texto) {
  const t = String(texto || '').trim();
  if (!t || /^(no\b|n\/a$|na$|ninguno|ninguna|sin\b|-$)/i.test(t)) return [];
  return [...new Set(t.split(/\s*[,;|\/]\s*/).map((x) => limpiarNombre(x).toUpperCase()).filter(Boolean))];
}

function leerHojaCatalogo(hoja, almacenes) {
  if (!hoja) return { filas: [], errores: ['El archivo no tiene hojas.'] };
  const crudas = XLSX.utils.sheet_to_json(hoja, { defval: '', raw: true });
  if (!crudas.length) return { filas: [], errores: ['El archivo está vacío.'] };
  const enc = Object.keys(crudas[0]);
  const buscar = (...ops) => enc.find((h) => ops.includes(norm(h)));
  const col = {
    nombre: buscar('nombre', 'producto', 'nombre catalogo'),
    codigo: buscar('codigo', 'cod', 'codigo interno', 'ref', 'sku'),
    categoria: buscar('categoria', 'categorias', 'grupo', 'linea'),
    base: buscar('producto base', 'base'),
    variante: buscar('variante', 'referencia', 'proveedor', 'marca'),
    // Varias variantes en una celda, separadas por coma: «KERNEL,MERCURY,TITANIO» (cada una es un producto).
    variantes: buscar('variantes', 'marcas', 'referencias', 'acabados'),
    // Colores de UN producto (no son productos aparte): «PLATA,MARMOL,EJECUTIVO,BLANCO».
    colores: buscar('colores', 'color'),
    unidad: buscar('unidad', 'medida'),
    venta: buscar('precio venta', 'precio de venta', 'precio', 'venta'),
    costo: buscar('precio costo', 'precio de costo', 'costo'),
    stock: buscar('descuenta inventario', 'controla stock'),
    otros: buscar('otros nombres', 'tambien se llama', 'alias'),
  };
  if (!col.nombre && !(col.base && col.variante)) return { filas: [], errores: [`No encontré la columna NOMBRE. Encabezados: ${enc.join(', ')}.`] };
  const colPrecios = [];
  for (const h of enc) {
    const n = norm(h);
    if (!n.startsWith('precio ') || n.includes('informativo')) continue;
    const resto = n.slice(7);
    const a = almacenes.find((x) => norm(x.nombre) === resto);
    if (a) colPrecios.push({ col: h, almacen: a });
  }
  const filas = [];
  const errores = [];
  const vistos = new Map();
  // Una fila con «PLATA,MARMOL,BLANCO» en la columna de variantes se vuelve una fila por cada una.
  const expandidas = [];
  crudas.forEach((f, i) => {
    const lista = col.variantes ? partirVariantes(f[col.variantes]) : [];
    if (!lista.length) return expandidas.push({ f, i });
    const base = limpiarNombre(col.base ? f[col.base] || f[col.nombre] : f[col.nombre]);
    for (const v of lista) expandidas.push({ f: { ...f, [col.base || '__base']: base, [col.variante || '__variante']: v }, i });
  });
  if (col.variantes) {
    if (!col.base) col.base = '__base';
    if (!col.variante) col.variante = '__variante';
  }
  expandidas.forEach(({ f, i }) => {
    const fila = i + 2;
    const base = col.base ? limpiarNombre(f[col.base]) : '';
    const variante = col.variante ? limpiarNombre(f[col.variante]) : '';
    const nombre = base && variante ? componerNombre(base, variante) : limpiarNombre(f[col.nombre]);
    if (!nombre) return;
    if (variante && !base) errores.push(`Fila ${fila}: «${nombre}» tiene VARIANTE pero no PRODUCTO BASE; se toma como producto suelto.`);
    const clave = claveNombre(nombre);
    if (vistos.has(clave)) {
      errores.push(`Fila ${fila}: «${nombre}» ya estaba en la fila ${vistos.get(clave)}; se toma esta.`);
    }
    vistos.set(clave, fila);
    const venta = col.venta && String(f[col.venta]).trim() !== '' ? aNumero(f[col.venta]) : null;
    const costo = col.costo && String(f[col.costo]).trim() !== '' ? aNumero(f[col.costo]) : null;
    const precios = {};
    for (const p of colPrecios) {
      const v = f[p.col];
      precios[p.almacen.id] = String(v).trim() === '' ? null : aNumero(v);
    }
    filas.push({
      fila,
      nombre,
      clave,
      unidad: col.unidad ? String(f[col.unidad] || '').trim().slice(0, 30) || 'unidad' : null,
      categoria: col.categoria ? limpiarNombre(f[col.categoria]).slice(0, 60) : null,
      base: col.base || col.variante ? (base && variante ? base : '') : null,
      variante: col.base || col.variante ? (base && variante ? variante : '') : null,
      precio_venta: venta,
      precio_costo: costo,
      // null = el archivo no trae la columna; '' = sin código.
      codigo: col.codigo ? String(f[col.codigo] ?? '').trim().toUpperCase().slice(0, 30) : null,
      controla_stock: col.stock ? aBooleano(f[col.stock], true) : null,
      // null = el archivo no trae la columna (no se toca); [] = sin colores.
      colores: col.colores ? partirColores(f[col.colores]) : null,
      otros: col.otros ? partirOtros(f[col.otros]) : null,
      precios: colPrecios.length ? precios : null,
    });
  });
  const unicas = new Map();
  for (const f of filas) unicas.set(f.clave, f);
  return { filas: [...unicas.values()], errores, columnasPrecio: colPrecios.map((p) => p.almacen.nombre) };
}

// Qué haría el archivo, sin tocar nada.
async function revisarArchivo(pool, buffer) {
  const almacenes = await almacenesActivos(pool);
  const datos = leerArchivo(buffer, almacenes);
  if (datos.tipo === 'pendientes') {
    const items = await itemsActivos(pool);
    const alias = await aliasDe(pool);
    const mapa = mapaClaves(items, alias);
    const errores = [...datos.errores];
    for (const d of datos.decisiones) {
      if (d.accion === 'es' && !mapa.has(claveNombre(d.destino))) {
        errores.push(`«${d.nombre}»: «${d.destino}» no está en el catálogo (escríbelo igual que en el catálogo, o NUEVO / QUITAR).`);
      }
    }
    return { ...datos, errores };
  }

  const items = await itemsActivos(pool);
  const alias = await aliasDe(pool);
  const porClave = new Map(items.map((i) => [i.nombre_clave, i]));
  const errores = [...datos.errores];
  const nuevos = [];
  const cambios = [];
  const iguales = [];
  const enArchivo = new Set(datos.filas.map((f) => f.clave));
  const aliasArchivo = new Map();
  for (const f of datos.filas) {
    for (const o of f.otros || []) {
      const k = claveNombre(o);
      if (enArchivo.has(k) && k !== f.clave) errores.push(`Fila ${f.fila}: «${o}» aparece como otro nombre de «${f.nombre}», pero también es un producto del archivo.`);
      else if (aliasArchivo.has(k) && aliasArchivo.get(k) !== f.nombre) errores.push(`Fila ${f.fila}: «${o}» aparece como otro nombre de «${f.nombre}» y de «${aliasArchivo.get(k)}».`);
      aliasArchivo.set(k, f.nombre);
    }
  }
  for (const f of datos.filas) {
    const it = porClave.get(f.clave);
    if (!it) {
      nuevos.push(f);
      continue;
    }
    const dif = [];
    if (it.nombre !== f.nombre) dif.push(`nombre: ${it.nombre} → ${f.nombre}`);
    if (f.unidad !== null && it.unidad !== f.unidad) dif.push(`unidad: ${it.unidad} → ${f.unidad}`);
    if (f.precio_venta !== null && it.precio_venta !== f.precio_venta) dif.push(`precio: ${it.precio_venta} → ${f.precio_venta}`);
    if (f.precio_costo !== null && it.precio_costo !== f.precio_costo) dif.push(`costo: ${it.precio_costo} → ${f.precio_costo}`);
    if (f.controla_stock !== null && it.controla_stock !== f.controla_stock) dif.push('descuenta inventario');
    if (f.categoria !== null && claveNombre(it.categoria || '') !== claveNombre(f.categoria)) dif.push(`categoría: ${it.categoria || '—'} → ${f.categoria || '—'}`);
    if (f.base !== null && ((it.base || '') !== f.base || (it.variante || '') !== f.variante)) dif.push(`variante: ${f.variante ? f.base + ' / ' + f.variante : 'ninguna'}`);
    if (dif.length) cambios.push({ ...f, dif });
    else iguales.push(f);
  }
  const noVienen = items.filter((i) => !enArchivo.has(i.nombre_clave));
  const conPrecioPropio = datos.filas.filter((f) => f.precios && Object.values(f.precios).some((v) => v !== null)).length;
  return {
    tipo: 'catalogo',
    filas: datos.filas,
    quitar: datos.quitar,
    errores,
    nuevos,
    cambios,
    iguales,
    noVienen,
    conPrecioPropio,
    columnasPrecio: datos.columnasPrecio,
    aliasActuales: alias.length,
  };
}

// Guarda el archivo del catálogo. `quitarNoVienen`: los productos del catálogo que no están
// en el archivo salen del catálogo.
async function aplicarCatalogo(pool, { filas, quitar, quitarNoVienen = false, usuarioId }) {
  if (!Array.isArray(filas) || !filas.length) throw new Error('El archivo no trae productos.');
  return enTransaccion(pool, async (c) => {
    const r = { creados: 0, actualizados: 0, quitadosCatalogo: 0, alias: 0, precios: 0, quitar: 0 };
    const tocados = [];
    // Primero los nombres: así un «otro nombre» puede apuntar a un producto que viene más abajo.
    for (const f of filas) {
      const { rows } = await c.query('SELECT * FROM catalogo WHERE activo AND nombre_clave = $1', [f.clave]);
      const categoriaId = f.categoria === null || f.categoria === undefined ? undefined : await resolverCategoria(c, f.categoria);
      let id;
      if (rows.length) {
        const it = rows[0];
        id = it.id;
        await c.query(
          `UPDATE catalogo SET nombre = $2, unidad = COALESCE($3, unidad), precio_venta = COALESCE($4, precio_venta),
                  precio_costo = COALESCE($5, precio_costo), controla_stock = COALESCE($6, controla_stock),
                  actualizado_en = now()
            WHERE id = $1`,
          [id, f.nombre, f.unidad, f.precio_venta, f.precio_costo, f.controla_stock]
        );
        if (categoriaId !== undefined) await c.query('UPDATE catalogo SET categoria_id = $2 WHERE id = $1', [id, categoriaId]);
        if (f.base !== null && f.base !== undefined) {
          await c.query('UPDATE catalogo SET base = $2, variante = $3 WHERE id = $1', [id, f.base || null, f.variante || null]);
        }
        r.actualizados++;
      } else {
        // Si venía como «otro nombre» de un producto, ahora es un producto propio.
        await c.query('DELETE FROM catalogo_alias WHERE nombre_clave = $1', [f.clave]);
        const { rows: n } = await c.query(
          `INSERT INTO catalogo (nombre, unidad, precio_venta, precio_costo, controla_stock, categoria_id, base, variante)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
          [f.nombre, f.unidad || 'unidad', f.precio_venta || 0, f.precio_costo || 0, f.controla_stock === null ? true : f.controla_stock,
           categoriaId ?? null, f.base || null, f.variante || null]
        );
        id = n[0].id;
        r.creados++;
      }
      if (f.codigo !== null && f.codigo !== undefined) {
        // Un código no puede quedar en dos productos: si otro lo tenía, se le quita.
        if (f.codigo) await c.query("UPDATE catalogo SET codigo = NULL WHERE upper(codigo) = $1 AND id <> $2", [f.codigo, id]);
        await c.query('UPDATE catalogo SET codigo = $2 WHERE id = $1', [id, f.codigo || null]);
      }
      // Columna COLORES: con colores, el producto se vende por color; vacía, ya no.
      if (f.colores !== null && f.colores !== undefined) {
        await c.query('UPDATE catalogo SET usa_color = $2, colores = $3 WHERE id = $1', [
          id,
          f.colores.length > 0,
          f.colores.length ? f.colores : null,
        ]);
      }
      await c.query('DELETE FROM catalogo_quitar WHERE nombre_clave = $1', [f.clave]);
      f.id = id;
      tocados.push(id);
    }
    for (const f of filas) {
      if (f.otros !== null) {
        await ponerAlias(c, f.id, f.otros);
        r.alias += f.otros.length;
      }
      if (f.precios) {
        for (const [almacenId, precio] of Object.entries(f.precios)) {
          if (precio === null) {
            await c.query('DELETE FROM catalogo_precios WHERE catalogo_id = $1 AND almacen_id = $2', [f.id, almacenId]);
          } else {
            await c.query(
              `INSERT INTO catalogo_precios (catalogo_id, almacen_id, precio) VALUES ($1,$2,$3)
               ON CONFLICT (catalogo_id, almacen_id) DO UPDATE SET precio = EXCLUDED.precio`,
              [f.id, almacenId, precio]
            );
            r.precios++;
          }
        }
      }
    }
    if (quitarNoVienen) {
      const { rows } = await c.query('SELECT id FROM catalogo WHERE activo AND NOT (id = ANY($1::int[]))', [tocados]);
      for (const x of rows) {
        await c.query('UPDATE catalogo SET activo = false, actualizado_en = now() WHERE id = $1', [x.id]);
        await c.query('UPDATE productos SET activo = false, actualizado_en = now() WHERE catalogo_id = $1 AND activo', [x.id]);
        r.quitadosCatalogo++;
      }
    }
    for (const nombre of quitar || []) {
      const clave = claveNombre(nombre);
      const ocupado = await nombreOcupado(c, nombre);
      if (ocupado) continue; // es un producto (o un otro nombre) del catálogo: no se quita
      await c.query(
        `INSERT INTO catalogo_quitar (nombre_clave, nombre) VALUES ($1,$2)
         ON CONFLICT (nombre_clave) DO UPDATE SET nombre = EXCLUDED.nombre`,
        [clave, nombre]
      );
      r.quitar++;
    }
    if (await catalogoActivo(c)) r.sync = await sincronizar(c, { usuarioId, soloCatalogo: quitarNoVienen });
    return r;
  });
}

module.exports = {
  quitarDeAlmacenes,
  devolverAAlmacen,
  juntarEnColores,
  partirVariantes,
  componerNombre,
  listarCategorias,
  crearCategoria,
  renombrarCategoria,
  borrarCategoria,
  moverACategoria,
  MENSAJE_BLOQUEO,
  PARECIDO_SEGURO,
  catalogoActivo,
  olvidarEstado,
  estado,
  listar,
  situacion,
  parecido,
  prepararNombre,
  crearItem,
  editarItem,
  quitarItem,
  devolverItem,
  precioPropio,
  guardarDecisiones,
  deshacerQuitar,
  borrarAlias,
  activar,
  desactivar,
  prepararAlmacen,
  sincronizar,
  libroCatalogo,
  libroInicial,
  libroPendientes,
  revisarArchivo,
  aplicarCatalogo,
};
