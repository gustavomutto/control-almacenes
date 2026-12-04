// Cargar inventario desde un archivo de Excel, en dos pasos: revisar y aplicar.
//
// Lo usan dos pantallas distintas:
//   - el personal del almacén, desde «Productos» (sin costos: ni los ve ni los puede cambiar)
//   - admin/jefa, desde «Subir Excel» (con costos, para cualquier almacén)
//
// La diferencia entre las dos es una sola bandera, `conCosto`. Todo lo demás es igual.

const { leerInventario } = require('./importar');
const { pendientePorProducto } = require('./entregas');
const { limpiarNombre, claveNombre, buscarPorNombre } = require('./productos');

// Paso 1: leer el archivo y decir qué se crearía y qué se actualizaría. No toca la base.
async function revisarInventario(pool, almacenId, buffer, { soloExistentes = false } = {}) {
  const lectura = leerInventario(buffer);
  if (lectura.filas.length === 0) return { ...lectura, filas: [] };

  // Se compara por el nombre sin mayúsculas, tildes ni espacios de sobra: «TUBO 1/2» en el
  // archivo es el mismo «Tubo 1/2» que ya existe. Antes la revisión decía «se actualiza» pero
  // al guardar se creaba otro producto; ahora la revisión y el guardado usan la misma regla.
  const { rows: existentes } = await pool.query(
    `SELECT id, nombre, nombre_clave, unidad, precio_venta, precio_costo, existencias, activo
       FROM productos WHERE almacen_id = $1 ORDER BY activo DESC, id`,
    [almacenId]
  );
  const porClave = new Map();
  for (const p of existentes) if (!porClave.has(p.nombre_clave)) porClave.set(p.nombre_clave, p);

  const vistas = new Set();
  const filas = lectura.filas.map((f) => {
    const nombre = limpiarNombre(f.nombre);
    const clave = claveNombre(nombre);
    const actual = porClave.get(clave) || null;
    // El mismo producto dos veces en el archivo: la segunda fila actualiza a la primera.
    const repetidaEnArchivo = vistas.has(clave);
    vistas.add(clave);
    return {
      ...f,
      nombre,
      // Con el catálogo general los almacenes no crean productos: lo que no está, se omite.
      accion: actual && actual.activo ? 'actualizar' : soloExistentes ? 'omitir' : actual || repetidaEnArchivo ? 'actualizar' : 'crear',
      actual,
      repetidaEnArchivo,
    };
  });

  return {
    filas,
    errores: lectura.errores,
    columnas: lectura.columnasDetectadas,
    nuevos: filas.filter((f) => f.accion === 'crear').length,
    omitidos: filas.filter((f) => f.accion === 'omitir').length,
    actualizados: filas.filter((f) => f.accion === 'actualizar').length,
    invertidas: filas.filter(
      (f) => Number(f.precio_costo) > Number(f.precio_venta) && Number(f.precio_venta) > 0
    ).length,
  };
}

// Paso 2: guardar. Todo dentro de una transacción: o entra el archivo completo, o no entra nada.
async function aplicarInventario(
  pool,
  { almacenId, filas, modo = 'reemplazar', invertir = false, conCosto = false, usuarioId = null, soloExistentes = false }
) {
  if (!almacenId) throw new Error('Falta el almacén.');
  if (!Array.isArray(filas) || filas.length === 0) throw new Error('No hay nada que importar.');

  const client = await pool.connect();
  let creados = 0;
  let actualizados = 0;
  let omitidos = 0;
  try {
    await client.query('BEGIN');
    for (const f of filas) {
      const nombre = limpiarNombre(f.nombre);
      if (!nombre) continue;

      // Si el archivo traía las columnas de precio cambiadas, se enderezan antes de guardar.
      const venta = Number(invertir ? f.precio_costo : f.precio_venta) || 0;
      const costo = conCosto ? Number(invertir ? f.precio_venta : f.precio_costo) || 0 : 0;
      const unidad = String(f.unidad || 'unidad').slice(0, 30);
      let existencias = Number(f.existencias) || 0;
      const controla = f.controla_stock !== false;

      // ¿Ya existe en ESTE almacén, escrito como sea? Entonces se actualiza ese, no se crea otro.
      const actual = await buscarPorNombre(client, almacenId, nombre, { bloquear: true });
      if (soloExistentes && !(actual && actual.activo)) {
        omitidos++;
        continue;
      }
      if (actual) {
        const { rows: antes } = await client.query('SELECT existencias FROM productos WHERE id = $1', [actual.id]);
        // Reemplazar = lo contado. Lo contado incluye lo vendido por entregar, que no está disponible.
        if (modo !== 'sumar') {
          const pend = (await pendientePorProducto(client, [actual.id])).get(actual.id) || 0;
          if (pend) existencias -= pend;
        }
        await client.query(
          `UPDATE productos SET
             unidad = CASE WHEN $9 THEN unidad ELSE $2 END,
             precio_venta = CASE WHEN $9 THEN precio_venta ELSE $3 END,
             -- El costo solo lo toca quien puede verlo; si no, se deja el que ya estaba.
             precio_costo = CASE WHEN $7 AND NOT $9 THEN $4 ELSE precio_costo END,
             existencias = CASE WHEN $6 = 'sumar' THEN existencias + $5 ELSE $5 END,
             controla_stock = CASE WHEN $9 THEN controla_stock ELSE $8 END,
             activo = true,
             actualizado_en = now()
           WHERE id = $1`,
          // Con el catálogo general, el Excel de un almacén solo cambia existencias: nombre,
          // unidad y precios salen del catálogo.
          [actual.id, unidad, venta, costo, existencias, modo === 'sumar' ? 'sumar' : 'reemplazar', conCosto, controla, soloExistentes]
        );
        // El cambio de existencias queda en el kardex, como cualquier otro movimiento.
        const diferencia = modo === 'sumar' ? existencias : existencias - Number(antes[0].existencias);
        if (diferencia) {
          await client.query(
            `INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, nota, registrado_por)
             VALUES ($1,$2,$3,$4,$5)`,
            [
              actual.id,
              modo === 'sumar' && diferencia > 0 ? 'entrada' : 'ajuste',
              diferencia,
              modo === 'sumar' ? 'Carga de Excel (se sumó)' : 'Carga de Excel (existencias reemplazadas)',
              usuarioId,
            ]
          );
        }
        actualizados++;
      } else {
        const { rows: nuevo } = await client.query(
          `INSERT INTO productos (almacen_id, nombre, unidad, precio_venta, precio_costo, existencias, controla_stock)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
          [almacenId, nombre, unidad, venta, costo, existencias, controla]
        );
        if (existencias) {
          await client.query(
            `INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, nota, registrado_por)
             VALUES ($1,'entrada',$2,'Existencias iniciales (carga de Excel)',$3)`,
            [nuevo[0].id, existencias, usuarioId]
          );
        }
        creados++;
      }
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }

  return { creados, actualizados, omitidos };
}

// Lo que viaja en el formulario entre el paso 1 y el paso 2 (sin el costo si no corresponde).
function filasParaFormulario(filas, conCosto) {
  return filas.map((f) => ({
    nombre: f.nombre,
    unidad: f.unidad,
    precio_venta: f.precio_venta,
    precio_costo: conCosto ? f.precio_costo : 0,
    existencias: f.existencias,
    controla_stock: f.controla_stock,
  }));
}

module.exports = { revisarInventario, aplicarInventario, filasParaFormulario };
