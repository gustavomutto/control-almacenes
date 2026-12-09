/* Colores de un producto.

   Láminas, WPC, UV, perfilería, rollos: es UN producto, con un precio y un inventario. El color
   no cambia ni el precio ni el inventario; se escoge al facturar para que en bodega sepan qué
   entregar («LAMINA NACIONAL · PLATA»).

   · En el catálogo: `usa_color` (se vende por color) y `colores`, la lista con la que arranca
     cada almacén.
   · En cada almacén: `productos.colores`, su propia lista (según lo que tiene). Mientras no la
     cambie, usa la del catálogo. */

const { limpiarNombre } = require('./productos');

// Para unir con un producto `p` (con `catalogo c` unido): ¿se vende por color? y su lista.
const SQL_USA_COLOR = 'COALESCE(c.usa_color, false)';
const SQL_COLORES = "COALESCE(p.colores, c.colores, '{}'::text[])";

function limpiarColor(t) {
  return limpiarNombre(String(t || '')).toUpperCase().slice(0, 40);
}

// «PLATA, MARMOL | blanco» → ['PLATA','MARMOL','BLANCO'], sin repetir.
function partirColores(texto) {
  const lista = Array.isArray(texto) ? texto : String(texto || '').split(/\s*[,;|\/\n]\s*/);
  const vistos = new Set();
  const out = [];
  for (const x of lista) {
    const c = limpiarColor(x);
    if (!c || vistos.has(c)) continue;
    vistos.add(c);
    out.push(c);
  }
  return out;
}

async function productoConColor(db, { almacenId, productoId, bloquear = false }) {
  const { rows } = await db.query(
    `SELECT p.id, p.nombre, ${SQL_USA_COLOR} AS usa_color, ${SQL_COLORES} AS colores
       FROM productos p LEFT JOIN catalogo c ON c.id = p.catalogo_id
      WHERE p.id = $1 AND p.almacen_id = $2 ${bloquear ? 'FOR UPDATE OF p' : ''}`,
    [productoId, almacenId]
  );
  return rows[0] || null;
}

async function agregarColor(pool, { almacenId, productoId, color }) {
  const c = limpiarColor(color);
  if (!c) throw new Error('Escribe el color.');
  const p = await productoConColor(pool, { almacenId, productoId });
  if (!p) throw new Error('Producto no encontrado.');
  if (!p.usa_color) throw new Error(`«${p.nombre}» no se vende por color.`);
  if (p.colores.includes(c)) return { producto: p, colores: p.colores, color: c };
  const colores = [...p.colores, c];
  await pool.query('UPDATE productos SET colores = $1, actualizado_en = now() WHERE id = $2', [colores, p.id]);
  return { producto: p, colores, color: c };
}

async function quitarColor(pool, { almacenId, productoId, color }) {
  const c = limpiarColor(color);
  const p = await productoConColor(pool, { almacenId, productoId });
  if (!p) throw new Error('Producto no encontrado.');
  const colores = p.colores.filter((x) => x !== c);
  await pool.query('UPDATE productos SET colores = $1, actualizado_en = now() WHERE id = $2', [colores, p.id]);
  return { producto: p, colores };
}

// Los productos de un almacén que se venden por color, con su lista.
async function productosConColor(pool, almacenId) {
  const { rows } = await pool.query(
    `SELECT p.id, p.nombre, p.unidad, p.existencias::float8 AS existencias, g.nombre AS categoria,
            ${SQL_COLORES} AS colores, (p.colores IS NOT NULL) AS propia, COALESCE(c.colores, '{}') AS del_catalogo
       FROM productos p JOIN catalogo c ON c.id = p.catalogo_id LEFT JOIN categorias g ON g.id = c.categoria_id
      WHERE p.almacen_id = $1 AND p.activo AND c.usa_color
      ORDER BY g.nombre NULLS LAST, p.nombre`,
    [almacenId]
  );
  return rows;
}

// Revisa el color de cada línea de una factura. `productos` es un Map id -> { usa_color, colores, nombre }.
function revisarColores(lineas, productos) {
  for (const l of lineas) {
    const p = l.producto_id ? productos.get(l.producto_id) : null;
    if (!p || !p.usa_color) {
      l.color = l.color ? limpiarColor(l.color) || null : null;
      continue;
    }
    const c = limpiarColor(l.color);
    if (!c) throw new Error(`Escoge el color de «${p.nombre}»: así en bodega saben qué entregar.`);
    if (!(p.colores || []).includes(c)) {
      throw new Error(`«${c}» no está en los colores de «${p.nombre}» de este almacén. Agrégalo en Colores.`);
    }
    l.color = c;
  }
}

module.exports = {
  SQL_USA_COLOR,
  SQL_COLORES,
  limpiarColor,
  partirColores,
  productoConColor,
  agregarColor,
  quitarColor,
  productosConColor,
  revisarColores,
};
