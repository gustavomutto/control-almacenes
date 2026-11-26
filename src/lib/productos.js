/* Un producto se reconoce por su nombre dentro de SU almacén, sin importar mayúsculas,
   tildes ni espacios de sobra: «Tubo 1/2», «TUBO 1/2» y «tubo  1/2 » son el mismo.
   Todo lo que crea productos (catálogo, bodega, Excel y traslados) pasa por aquí, para que
   nunca se cree un repetido. Cada almacén tiene los suyos: nada de esto mira otras sedes. */

// Cómo se guarda el nombre: tal como lo escribieron, pero sin espacios de sobra.
function limpiarNombre(nombre) {
  return String(nombre || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

// La misma cuenta que la columna `nombre_clave` de la base (ver schema.sql).
function claveNombre(nombre) {
  return limpiarNombre(nombre)
    .replace(/[ÁÉÍÓÚÜáéíóúü]/g, (c) => 'AEIOUUaeiouu'['ÁÉÍÓÚÜáéíóúü'.indexOf(c)])
    .toLowerCase();
}

// La expresión de SQL equivalente, para comparar con textos que no son de la tabla
// productos (por ejemplo, la descripción guardada en una factura).
function claveSql(expr) {
  return `lower(translate(regexp_replace(btrim(${expr}), '\\s+', ' ', 'g'), 'ÁÉÍÓÚÜáéíóúü', 'AEIOUUaeiouu'))`;
}

// El producto de ESTE almacén que se llama así (escrito como sea). Si hay uno activo, ese;
// si no, uno desactivado, para revivirlo en vez de crear otro. `db` puede ser el pool o un
// cliente dentro de una transacción. `excepto` sirve al renombrar (no compararse consigo).
async function buscarPorNombre(db, almacenId, nombre, { excepto = null, bloquear = false } = {}) {
  const { rows } = await db.query(
    `SELECT * FROM productos
      WHERE almacen_id = $1 AND nombre_clave = ${claveSql('$2::text')} AND ($3::int IS NULL OR id <> $3)
      ORDER BY activo DESC, id
      LIMIT 1 ${bloquear ? 'FOR UPDATE' : ''}`,
    // La clave se calcula en la base, con la misma fórmula de la columna: así no hay
    // diferencias entre cómo la calcula JavaScript y cómo la calcula Postgres.
    [almacenId, limpiarNombre(nombre), excepto]
  );
  return rows[0] || null;
}

// Cuántos grupos de productos activos repetidos hay en cada almacén.
async function contarRepetidos(db) {
  const { rows } = await db.query(
    `SELECT almacen_id, COUNT(*)::int AS grupos, SUM(n)::int AS productos
       FROM (SELECT almacen_id, nombre_clave, COUNT(*) AS n
               FROM productos WHERE activo GROUP BY 1, 2 HAVING COUNT(*) > 1) g
      GROUP BY almacen_id`
  );
  return new Map(rows.map((r) => [r.almacen_id, r]));
}

// Pone el candado de la base (dos activos con el mismo nombre no pueden existir) apenas ya
// no quedan repetidos. Si todavía hay, no pasa nada: se vuelve a intentar después.
async function asegurarCandado(db) {
  try {
    const { rows } = await db.query(
      `SELECT 1 FROM productos WHERE activo GROUP BY almacen_id, nombre_clave HAVING COUNT(*) > 1 LIMIT 1`
    );
    if (rows.length) return false;
    await db.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS productos_unico_por_almacen
         ON productos (almacen_id, nombre_clave) WHERE activo`
    );
    return true;
  } catch (err) {
    return false;
  }
}

module.exports = { limpiarNombre, claveNombre, claveSql, buscarPorNombre, contarRepetidos, asegurarCandado };
