const express = require('express');
const multer = require('multer');
const pool = require('../db/pool');
const { hoyISO } = require('../lib/fecha');
const { calcularTotales, MATERIALES_M2 } = require('../lib/calculos');
const {
  papelCss,
  fechaTexto,
  horaTexto,
  papelEfectivo,
  densidadFactura,
  NOMBRES_PAPEL,
  ALTO_MAXIMO,
} = require('../lib/impresion');
const { crearTraslado, anularTraslado, cargarTraslado, listarTraslados, recibirTraslado, porRecibir } = require('../lib/traslados');
const { movimientoDelDia, ultimosDias, movimientoExcel } = require('../lib/movimiento');
const kardex = require('../lib/kardex');
const anulaciones = require('../lib/anulaciones');
const bitacora = require('../lib/bitacora');
const devoluciones = require('../lib/devoluciones');
const clientes = require('../lib/clientes');
const entregas = require('../lib/entregas');
const colores = require('../lib/colores');
const { inventarioExcel } = require('../lib/importar');
const { revisarInventario, aplicarInventario, filasParaFormulario } = require('../lib/inventario');
const { limpiarNombre, buscarPorNombre } = require('../lib/productos');
const { catalogoActivo, MENSAJE_BLOQUEO } = require('../lib/catalogo');
const historialLib = require('../lib/historial');
const { almacenesCrean } = require('../lib/permisos');
const MENSAJE_SIN_CREAR = 'Los productos nuevos los crea la administración en el catálogo. Si falta uno, avísale.';
const {
  listarRapidos,
  rapidosParaVender,
  guardarRapido,
  borrarRapido,
  moverRapido,
  COLORES,
} = require('../lib/rapidos');
const {
  BILLETES,
  MONEDAS,
  efectivoDeLaCaja,
  leerArqueo,
  guardarArqueo,
  borrarArqueo,
} = require('../lib/arqueo');

const router = express.Router();

// El archivo de Excel se lee en memoria y se descarta; nunca se guarda en el servidor.
const subida = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

// Si esta caja tiene bodega enlazada, la barra de arriba muestra su pestaña.
router.use(async (req, res, next) => {
  try {
    res.locals.bodega = req.session.usuario.almacenId ? await bodegaDe(req.session.usuario.almacenId) : null;
  } catch (err) {
    res.locals.bodega = null;
  }
  try {
    res.locals.catalogoGeneral = await catalogoActivo(pool);
  } catch (err) {
    res.locals.catalogoGeneral = false;
  }
  try {
    res.locals.puedeCrear = await almacenesCrean(pool);
  } catch (err) {
    res.locals.puedeCrear = false;
  }
  next();
});

// Las pantallas de catálogo trabajan sin recargar: mandan la petición por detrás y
// esperan JSON. Si alguien entra sin JavaScript, se responde con la redirección de siempre.
function pideJson(req) {
  return req.get('X-Requested-With') === 'fetch';
}

function responder(req, res, { json, destino, ok, error }) {
  if (pideJson(req)) {
    if (error) return res.status(400).json({ ok: false, error });
    return res.json({ ok: true, ...json });
  }
  const sep = destino.includes('?') ? '&' : '?';
  res.redirect(destino + sep + (error ? 'error=' : 'ok=') + encodeURIComponent(error || ok));
}

// Un producto tal como lo necesita la tabla del catálogo. Los numeric de Postgres llegan
// como texto; aquí quedan como números para que el navegador pueda formatearlos.
function comoFila(p) {
  return {
    id: p.id,
    nombre: p.nombre,
    unidad: p.unidad,
    precio_venta: Number(p.precio_venta),
    existencias: Number(p.existencias),
    controla_stock: p.controla_stock,
    activo: p.activo,
    categoria: p.categoria || null,
    minimo: p.minimo === undefined || p.minimo === null ? null : Number(p.minimo),
    por_entregar: Number(p.por_entregar) || 0,
  };
}

async function leerProducto(id) {
  const { rows } = await pool.query(
    `SELECT p.*, g.nombre AS categoria FROM productos p
       LEFT JOIN catalogo c ON c.id = p.catalogo_id LEFT JOIN categorias g ON g.id = c.categoria_id
      WHERE p.id = $1`,
    [id]
  );
  return rows.length === 0 ? null : comoFila(rows[0]);
}

async function catalogoDe(almacenId) {
  const { rows } = await pool.query(
    `SELECT p.*, g.nombre AS categoria, ${kardex.MINIMO}::float8 AS minimo,
            COALESCE((SELECT SUM(i.pendiente) FROM documento_items i JOIN documentos d ON d.id = i.documento_id
                       WHERE i.producto_id = p.id AND i.pendiente > 0 AND d.tipo = 'factura' AND d.anulada = false), 0)::float8
              AS por_entregar
       FROM productos p
       LEFT JOIN catalogo c ON c.id = p.catalogo_id LEFT JOIN categorias g ON g.id = c.categoria_id
      WHERE p.almacen_id = $1 ORDER BY p.activo DESC, p.nombre`,
    [almacenId]
  );
  return rows.map(comoFila);
}

async function cargarAlmacen(almacenId) {
  const { rows } = await pool.query('SELECT * FROM almacenes WHERE id = $1', [almacenId]);
  return rows[0];
}

function verdadero(v) {
  return v !== undefined && v !== null && v !== false && v !== 'false' && v !== '0' && v !== '';
}

// Las operaciones del catálogo (agregar, editar, entrada, quitar y devolver) son las mismas en
// el almacén y en la bodega: solo cambian a qué almacén apuntan y si se maneja precio de venta.
// Todas contestan JSON cuando la pantalla las llama por detrás, para no recargar la página.
function montarCatalogo({ prefijo, destino, lugar, conPrecio, almacenDe, previos = [] }) {
  const pasos = [...previos, express.json()];

  // Con el catálogo general activo, crear, renombrar, cambiar precio, quitar o devolver se
  // hace desde la administración. Anotar lo que entró sí se puede.
  const bloqueo = async (req, res, next) => {
    if (await catalogoActivo(pool)) return responder(req, res, { destino, error: MENSAJE_BLOQUEO });
    next();
  };

  function fallo(req, res, err) {
    const error = err && err.code === '23505' ? 'Ya hay otro producto con ese nombre.' : err.message;
    responder(req, res, { destino, error });
  }

  // Agregar. Si en ESTE almacén ya existe uno con ese nombre —escrito como sea: «TUBO 1/2»,
  // «tubo 1/2»— no se crea otro: se actualiza ese, y sus existencias no se tocan (para eso
  // está «Entró»). Si estaba quitado del catálogo, vuelve.
  router.post(prefijo, pasos, async (req, res) => {
    try {
      // Los productos los crea la administración, salvo que haya encendido «Los almacenes pueden
      // crear productos». Con el catálogo general, lo que cree la caja queda solo en su almacén.
      if (!(await almacenesCrean(pool))) {
        return responder(req, res, { destino, error: (await catalogoActivo(pool)) ? MENSAJE_BLOQUEO : MENSAJE_SIN_CREAR });
      }
      const nombre = limpiarNombre(req.body.nombre);
      if (!nombre) return responder(req, res, { destino, error: 'El producto necesita un nombre.' });
      const almacenId = almacenDe(req);
      const unidad = String(req.body.unidad || 'unidad').trim() || 'unidad';
      const precio = conPrecio ? Number(req.body.precio_venta) || 0 : 0;
      const controla = verdadero(req.body.controla_stock);

      // El personal del almacén NO define el precio de costo; eso lo hacen admin/jefa.
      const actual = await buscarPorNombre(pool, almacenId, nombre);
      let id;
      let mensaje;
      if (actual) {
        await pool.query(
          `UPDATE productos
              SET unidad = $2,
                  precio_venta = CASE WHEN $3 THEN $4 ELSE precio_venta END,
                  controla_stock = $5, activo = true, actualizado_en = now()
            WHERE id = $1`,
          [actual.id, unidad, conPrecio, precio, controla]
        );
        id = actual.id;
        mensaje =
          actual.nombre === nombre
            ? `«${nombre}» actualizado.`
            : `Ya existía «${actual.nombre}» en ${lugar}: se actualizó ese en vez de crear otro igual.`;
      } else {
        const iniciales = Number(req.body.existencias) || 0;
        const { rows } = await pool.query(
          `INSERT INTO productos (almacen_id, nombre, unidad, precio_venta, existencias, controla_stock)
           VALUES ($1,$2,$3,$4,$5,$6)
           RETURNING id`,
          [almacenId, nombre, unidad, precio, iniciales, controla]
        );
        id = rows[0].id;
        if (iniciales) {
          await pool.query(
            `INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, nota, registrado_por)
             VALUES ($1,'entrada',$2,'Existencias iniciales al crear el producto',$3)`,
            [id, iniciales, req.session.usuario.id]
          );
        }
        mensaje = `«${nombre}» agregado.`;
      }

      responder(req, res, {
        destino,
        ok: mensaje,
        json: { producto: await leerProducto(id), mensaje, yaExistia: Boolean(actual) },
      });
    } catch (err) {
      fallo(req, res, err);
    }
  });

  // Editar sin tocar nada del pasado: las facturas ya hechas guardan su propia copia de la
  // descripción y del precio, así que cambiar el nombre o el precio aquí no las altera.
  router.post(`${prefijo}/:id/editar`, pasos, bloqueo, async (req, res) => {
    try {
      const nombre = limpiarNombre(req.body.nombre);
      if (!nombre) return responder(req, res, { destino, error: 'El producto necesita un nombre.' });

      // Renombrar no puede dejar dos productos con el mismo nombre en el mismo almacén.
      const otro = await buscarPorNombre(pool, almacenDe(req), nombre, { excepto: Number(req.params.id) });
      if (otro && otro.activo) {
        return responder(req, res, {
          destino,
          error: `Ya hay otro producto que se llama «${otro.nombre}» en ${lugar}.`,
        });
      }

      const { rows } = await pool.query(
        `UPDATE productos
            SET nombre = $1, unidad = $2,
                precio_venta = CASE WHEN $3 THEN $4 ELSE precio_venta END,
                controla_stock = $5, actualizado_en = now()
          WHERE id = $6 AND almacen_id = $7
          RETURNING id`,
        [
          nombre,
          String(req.body.unidad || 'unidad').trim(),
          conPrecio,
          conPrecio ? Number(req.body.precio_venta) || 0 : 0,
          verdadero(req.body.controla_stock),
          req.params.id,
          almacenDe(req),
        ]
      );
      if (rows.length === 0) return responder(req, res, { destino, error: 'Producto no encontrado.' });

      responder(req, res, {
        destino,
        ok: 'Producto actualizado.',
        json: { producto: await leerProducto(rows[0].id), mensaje: `«${nombre}» actualizado.` },
      });
    } catch (err) {
      fallo(req, res, err);
    }
  });

  router.post(`${prefijo}/:id/entrada`, pasos, async (req, res) => {
    try {
      // El almacén anota lo que entra producto por producto (solo sumar). Las entradas grandes,
      // las compras con proveedor y los ajustes los hace inventario o la administración.
      const cantidad = Number(req.body.cantidad);
      if (!cantidad) return responder(req, res, { destino, error: 'Indica la cantidad que entró.' });
      if (req.session.usuario.rol === 'almacen' && !(cantidad > 0)) {
        return responder(req, res, { destino, error: 'Aquí solo se anota lo que entra (cantidades mayores que cero). Para corregir, pide un ajuste a inventario.' });
      }

      const { rowCount } = await pool.query(
        'UPDATE productos SET existencias = existencias + $1, actualizado_en = now() WHERE id = $2 AND almacen_id = $3',
        [cantidad, req.params.id, almacenDe(req)]
      );
      if (rowCount === 0) return responder(req, res, { destino, error: 'Producto no encontrado.' });

      await pool.query(
        `INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, nota, registrado_por)
         VALUES ($1,$2,$3,$4,$5)`,
        [req.params.id, cantidad > 0 ? 'entrada' : 'ajuste', cantidad, req.body.nota || null, req.session.usuario.id]
      );

      const producto = await leerProducto(req.params.id);
      responder(req, res, {
        destino,
        ok: 'Inventario actualizado.',
        json: {
          producto,
          mensaje: `${producto.nombre}: ahora hay ${producto.existencias} ${producto.unidad}.`,
        },
      });
    } catch (err) {
      fallo(req, res, err);
    }
  });

  // «Quitar» NO borra el producto: lo desactiva. Así las facturas viejas conservan su
  // descripción, su cantidad y su total, y el producto se puede devolver cuando vuelva.
  router.post(`${prefijo}/:id/eliminar`, pasos, bloqueo, async (req, res) => {
    try {
      const { rows } = await pool.query(
        'UPDATE productos SET activo = false, actualizado_en = now() WHERE id = $1 AND almacen_id = $2 RETURNING id, nombre',
        [req.params.id, almacenDe(req)]
      );
      if (rows.length === 0) return responder(req, res, { destino, error: 'Producto no encontrado.' });

      responder(req, res, {
        destino,
        ok: 'Producto quitado.',
        json: {
          producto: await leerProducto(rows[0].id),
          mensaje: `«${rows[0].nombre}» quitado de ${lugar}. Sus ventas anteriores no se tocan.`,
        },
      });
    } catch (err) {
      fallo(req, res, err);
    }
  });

  router.post(`${prefijo}/:id/activar`, pasos, bloqueo, async (req, res) => {
    try {
      // Devolverlo no puede dejar dos activos con el mismo nombre (por ejemplo, un repetido
      // que se juntó con otro y quedó quitado).
      const { rows: este } = await pool.query('SELECT nombre FROM productos WHERE id = $1 AND almacen_id = $2', [
        req.params.id,
        almacenDe(req),
      ]);
      if (este.length) {
        const otro = await buscarPorNombre(pool, almacenDe(req), este[0].nombre, { excepto: Number(req.params.id) });
        if (otro && otro.activo) {
          return responder(req, res, {
            destino,
            error: `No se puede devolver: «${otro.nombre}» ya está en ${lugar} con ese mismo nombre.`,
          });
        }
      }
      const { rows } = await pool.query(
        'UPDATE productos SET activo = true, actualizado_en = now() WHERE id = $1 AND almacen_id = $2 RETURNING id, nombre',
        [req.params.id, almacenDe(req)]
      );
      if (rows.length === 0) return responder(req, res, { destino, error: 'Producto no encontrado.' });

      responder(req, res, {
        destino,
        ok: 'Producto devuelto.',
        json: { producto: await leerProducto(rows[0].id), mensaje: `«${rows[0].nombre}» vuelve a ${lugar}.` },
      });
    } catch (err) {
      fallo(req, res, err);
    }
  });
}

// ============================ FACTURAR ============================

// La pantalla de venta. `desdeCotizacion` llega cuando se abre para cobrar una cotización:
// entonces la venta nueva arranca con lo cotizado ya puesto.
async function pantallaFacturar(req, res, { desdeCotizacion = null } = {}) {
  const almacenId = req.session.usuario.almacenId;
  const [almacen, productos, ultima, rapidos] = await Promise.all([
    cargarAlmacen(almacenId),
    pool.query(
      `SELECT p.id, p.nombre, p.unidad, p.precio_venta, p.existencias, p.controla_stock,
              ${colores.SQL_USA_COLOR} AS usa_color, ${colores.SQL_COLORES} AS colores, c.codigo
       FROM productos p LEFT JOIN catalogo c ON c.id = p.catalogo_id
       WHERE p.almacen_id = $1 AND p.activo = true ORDER BY p.nombre`,
      [almacenId]
    ),
    pool.query(
      `SELECT id, numero FROM documentos
       WHERE almacen_id = $1 AND tipo = 'factura' ORDER BY id DESC LIMIT 1`,
      [almacenId]
    ),
    rapidosParaVender(pool, almacenId),
  ]);

  const proximo = await pool.query(
    `SELECT COALESCE(MAX(numero),0) + 1 AS n FROM documentos WHERE almacen_id = $1 AND tipo = 'factura'`,
    [almacenId]
  );

  // La vista previa debe verse en el papel de ESTA caja.
  almacen.papel = papelEfectivo(req.session.usuario, almacen);

  const alertas = await kardex.conteoBajoMinimo(pool, [almacenId]);
  res.render('almacen/facturar', {
    almacen,
    papelNombre: NOMBRES_PAPEL[almacen.papel] || almacen.papel,
    productos: productos.rows,
    rapidos,
    bajoMinimo: alertas.length ? alertas[0].cuantos : 0,
    editando: null,
    desdeCotizacion,
    proximoNumero: proximo.rows[0].n,
    ultima: ultima.rows[0] || null,
    activo: 'facturar',
    mensaje: req.query.ok || null,
    error: req.query.error || null,
  });
}

router.get('/', (req, res) => pantallaFacturar(req, res));

// Una línea lista para guardar. `productos` trae, de ESTE almacén, los productos de la venta.
// · El costo es el del producto en este momento (foto del costo para la ganancia).
// · El precio de lista es el del catálogo: así se sabe cuánto se rebajó una unidad.
// · `defecto` es el motivo cuando se vende una unidad con defecto («rayada», «golpeada»).
//   Se vende desde su producto de siempre: descuenta SU inventario y lleva SU costo real.
function lineaDocumento(i, productos) {
  const cantidad = Number(i.cantidad) || 0;
  const precio = Number(i.precio_unit) || 0;
  const pid = Number(i.producto_id) || null;
  const prod = pid ? productos.get(pid) : null;
  const defecto = String(i.defecto || '').trim().slice(0, 80);
  return {
    producto_id: prod ? pid : null,
    descripcion: String(i.descripcion || '').slice(0, 200) || 'Producto',
    detalle: i.detalle ? String(i.detalle).slice(0, 80) : null,
    cantidad,
    precio_unit: precio,
    costo_unit: prod ? Number(prod.precio_costo) : 0,
    total: cantidad * precio,
    defecto: defecto || null,
    precio_lista: prod ? Number(prod.precio_venta) : null,
    // Color (láminas, WPC…): no cambia precio ni inventario; le dice a bodega qué entregar.
    color: i.color ? String(i.color).slice(0, 60) : null,
    // Lo que el cliente se lleva después (solo productos con inventario).
    pendiente: prod && prod.controla_stock ? Math.min(Math.max(Number(i.pendiente) || 0, 0), cantidad) : 0,
  };
}

// Lo que la pantalla de facturar necesita saber de un cliente registrado.
function fichaCliente(c) {
  if (!c) return null;
  return {
    id: c.id,
    nombre: c.nombre,
    documento: c.documento,
    telefono: c.telefono,
    credito: c.credito,
    estado: c.estadoTexto,
    cupo: Number(c.cupo),
    saldo: c.saldo,
    disponible: c.disponible,
  };
}

// Cliente registrado de la venta y, si paga algo a crédito, que el crédito alcance.
// Bloquea al cliente mientras se guarda, para que dos ventas a la vez no pasen el cupo.
async function clienteDeLaVenta(client, { cuerpo, pagos, excluirDocumento }) {
  const clienteId = Number(cuerpo.cliente_id) > 0 ? Number(cuerpo.cliente_id) : null;
  const aCredito = pagos.filter((p) => clientes.esCredito(p.metodo)).reduce((t, p) => t + (Number(p.valor) || 0), 0);
  if (!clienteId) {
    if (aCredito > 0) throw new Error('Para vender a crédito, escoge un cliente registrado con crédito autorizado.');
    return null;
  }
  const { rows } = await client.query('SELECT id, nombre FROM clientes WHERE id = $1 AND activo FOR UPDATE', [clienteId]);
  if (!rows.length) throw new Error('El cliente escogido ya no existe.');
  if (aCredito > 0) await clientes.validarCredito(client, { clienteId, valor: aCredito, excluirDocumento });
  return rows[0];
}

// Crea una factura (o cotización) completa dentro de una transacción.
// Si el almacén no permite vender sin existencias, se frena la factura que dejaría algo en negativo.
async function revisarNegativos(client, almacenId, preparados, stock) {
  const { rows } = await client.query('SELECT permite_negativos FROM almacenes WHERE id = $1', [almacenId]);
  if (!rows.length || rows[0].permite_negativos) return;
  const pedido = new Map();
  for (const i of preparados) if (i.producto_id) pedido.set(i.producto_id, (pedido.get(i.producto_id) || 0) + Number(i.cantidad));
  const faltan = [];
  for (const [id, cant] of pedido) {
    const p = stock.get(id);
    if (p && p.controla_stock && Number(p.existencias) < cant) faltan.push(`«${p.nombre}»: hay ${Number(p.existencias)} y se venden ${cant}`);
  }
  if (faltan.length) {
    throw new Error(
      'Este almacén no vende sin existencias. ' + faltan.join('; ') +
        '. Si la mercancía sí está, primero registra la entrada o pide un conteo.'
    );
  }
}

async function crearDocumento({ almacenId, usuarioId, tipo, cuerpo }) {
  const items = Array.isArray(cuerpo.items) ? cuerpo.items : [];
  if (items.length === 0) throw new Error('No hay productos en el documento.');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Bloqueamos la fila del almacén para que dos ventas simultáneas no tomen el mismo número.
    await client.query('SELECT id FROM almacenes WHERE id = $1 FOR UPDATE', [almacenId]);
    const { rows: numRows } = await client.query(
      `SELECT COALESCE(MAX(numero),0) + 1 AS n FROM documentos WHERE almacen_id = $1 AND tipo = $2`,
      [almacenId, tipo]
    );
    const numero = numRows[0].n;

    // Costos actuales de los productos referenciados (foto del costo al facturar).
    const ids = items.map((i) => Number(i.producto_id)).filter((n) => Number.isInteger(n) && n > 0);
    const costos = new Map();
    const stock = new Map();
    if (ids.length > 0) {
      const { rows } = await client.query(
        `SELECT p.id, p.precio_costo, p.precio_venta, p.existencias, p.controla_stock, p.nombre,
                ${colores.SQL_USA_COLOR} AS usa_color, ${colores.SQL_COLORES} AS colores, c.codigo
           FROM productos p LEFT JOIN catalogo c ON c.id = p.catalogo_id
          WHERE p.almacen_id = $1 AND p.id = ANY($2::int[])`,
        [almacenId, ids]
      );
      for (const p of rows) {
        costos.set(p.id, Number(p.precio_costo));
        stock.set(p.id, p);
      }
    }

    const preparados = items.map((i) => lineaDocumento(i, stock));
    if (tipo === 'factura') await revisarNegativos(client, almacenId, preparados, stock);

    const tot = calcularTotales(preparados, cuerpo.descuento, cuerpo.iva);
    const costoTotal = preparados.reduce((acc, i) => acc + i.costo_unit * i.cantidad, 0);
    // La ganancia se mide contra lo realmente cobrado (sin IVA, ya descontado el descuento).
    const baseVenta = tot.subtotal - tot.descuento;
    const margen = baseVenta - costoTotal;

    const pagos = tipo === 'factura' && Array.isArray(cuerpo.pagos) ? cuerpo.pagos : [];
    const pagado = pagos.reduce((acc, p) => acc + (Number(p.valor) || 0), 0);
    const cambio = tipo === 'factura' ? Math.max(0, pagado - tot.total) : 0;
    const cliente = await clienteDeLaVenta(client, { cuerpo, pagos });
    if (tipo !== 'factura') preparados.forEach((i) => (i.pendiente = 0));
    if (tipo === 'factura') colores.revisarColores(preparados, stock);

    // Una factura que sale de una cotización la recuerda. Solo se acepta una cotización
    // de este mismo almacén: el número que mande el navegador no basta.
    let cotizacionId = null;
    if (tipo === 'factura' && Number(cuerpo.cotizacion_id) > 0) {
      const { rows: cot } = await client.query(
        "SELECT id FROM documentos WHERE id = $1 AND almacen_id = $2 AND tipo = 'cotizacion'",
        [Number(cuerpo.cotizacion_id), almacenId]
      );
      cotizacionId = cot.length ? cot[0].id : null;
    }

    const { rows: docRows } = await client.query(
      `INSERT INTO documentos
        (almacen_id, tipo, numero, fecha, cliente, m2, subtotal, descuento, iva, total, costo_total, margen, cambio,
         registrado_por, cotizacion_id, cliente_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       RETURNING id`,
      [
        almacenId,
        tipo,
        numero,
        cuerpo.fecha || hoyISO(), // fecha del negocio, no la del servidor (UTC)
        cliente ? cliente.nombre : String(cuerpo.cliente || '').slice(0, 160),
        cuerpo.m2 ? Number(cuerpo.m2) : null,
        tot.subtotal,
        tot.descuento,
        tot.iva,
        tot.total,
        costoTotal,
        margen,
        cambio,
        usuarioId,
        cotizacionId,
        cliente ? cliente.id : null,
      ]
    );
    const documentoId = docRows[0].id;

    for (const i of preparados) {
      await client.query(
        `INSERT INTO documento_items
           (documento_id, producto_id, descripcion, detalle, cantidad, precio_unit, costo_unit, total, defecto, precio_lista,
            pendiente, color)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          documentoId,
          i.producto_id,
          i.descripcion,
          i.detalle,
          i.cantidad,
          i.precio_unit,
          i.costo_unit,
          i.total,
          i.defecto,
          i.precio_lista,
          i.pendiente,
          i.color,
        ]
      );

      // Solo las facturas mueven inventario; las cotizaciones no.
      if (tipo === 'factura' && i.producto_id && stock.get(i.producto_id)?.controla_stock) {
        await client.query('UPDATE productos SET existencias = existencias - $1 WHERE id = $2', [
          i.cantidad,
          i.producto_id,
        ]);
        await client.query(
          `INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, documento_id, registrado_por)
           VALUES ($1,'venta',$2,$3,$4)`,
          [i.producto_id, -i.cantidad, documentoId, usuarioId]
        );
      }
    }

    for (const p of pagos) {
      const valor = Number(p.valor) || 0;
      if (valor <= 0) continue;
      await client.query('INSERT INTO documento_pagos (documento_id, metodo, valor) VALUES ($1,$2,$3)', [
        documentoId,
        String(p.metodo || 'Efectivo').slice(0, 40),
        valor,
      ]);
    }

    await client.query('COMMIT');
    return { id: documentoId, numero };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ============================ EDITAR UN DOCUMENTO ============================
// Una factura mal hecha se corrige en vez de anularla y volverla a hacer: conserva su
// número y su fecha. Por dentro es como deshacerla y rehacerla: se devuelve al inventario
// lo que tenía, se descuenta lo nuevo y se vuelven a calcular totales, costo y ganancia.
// Todo en una transacción, y queda registrado quién la editó y cuándo.

// El personal del almacén solo corrige lo del día; admin y jefa, cualquier fecha.
// Las cotizaciones no mueven inventario ni caja, así que se pueden corregir siempre.
function puedeEditar(doc, usuario) {
  if (doc.anulada) return 'Esa factura está anulada: ya no se puede editar.';
  if (doc.tipo === 'cotizacion') return null;
  if (usuario.rol !== 'almacen') return null;
  const dia = doc.fecha instanceof Date
    ? `${doc.fecha.getFullYear()}-${String(doc.fecha.getMonth() + 1).padStart(2, '0')}-${String(doc.fecha.getDate()).padStart(2, '0')}`
    : String(doc.fecha).slice(0, 10);
  if (dia !== hoyISO()) {
    return 'Solo se pueden editar las facturas del día. Para una de otro día, pídeselo a la administración.';
  }
  return null;
}

async function cargarDocumentoEditable(almacenId, documentoId, usuario) {
  const { rows } = await pool.query('SELECT * FROM documentos WHERE id = $1 AND almacen_id = $2', [
    documentoId,
    almacenId,
  ]);
  if (rows.length === 0) return { error: 'Documento no encontrado.' };

  const impedimento = puedeEditar(rows[0], usuario);
  if (impedimento) return { error: impedimento };

  const [items, pagos] = await Promise.all([
    pool.query('SELECT * FROM documento_items WHERE documento_id = $1 ORDER BY id', [documentoId]),
    pool.query('SELECT * FROM documento_pagos WHERE documento_id = $1 ORDER BY id', [documentoId]),
  ]);
  return { doc: rows[0], items: items.rows, pagos: pagos.rows };
}

async function actualizarDocumento({ documentoId, almacenId, usuario, cuerpo }) {
  const items = Array.isArray(cuerpo.items) ? cuerpo.items : [];
  if (items.length === 0) throw new Error('No hay productos en el documento.');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: docs } = await client.query(
      'SELECT * FROM documentos WHERE id = $1 AND almacen_id = $2 FOR UPDATE',
      [documentoId, almacenId]
    );
    if (docs.length === 0) throw new Error('Documento no encontrado.');
    const anterior = docs[0];

    const impedimento = puedeEditar(anterior, usuario);
    if (impedimento) throw new Error(impedimento);
    const { rows: hechas } = await client.query(
      'SELECT numero FROM entregas WHERE documento_id = $1 AND anulada = false ORDER BY numero',
      [documentoId]
    );
    if (hechas.length) {
      throw new Error(
        `La factura ${anterior.numero} ya tiene material entregado (entrega N° ${hechas.map((h) => h.numero).join(', ')}). ` +
          'Ya no se puede corregir; si hace falta, pide a la administración que anule esas entregas.'
      );
    }

    // 0. Guardar cómo estaba, para poder ver después qué se cambió.
    const { rows: itemsAntes } = await client.query(
      'SELECT descripcion, color, cantidad, precio_unit, total FROM documento_items WHERE documento_id = $1 ORDER BY id',
      [documentoId]
    );
    const { rows: pagosAntes } = await client.query(
      'SELECT metodo, valor FROM documento_pagos WHERE documento_id = $1 ORDER BY id',
      [documentoId]
    );
    await client.query(
      `INSERT INTO documento_versiones (documento_id, version, datos, editado_por)
       VALUES ($1, (SELECT COALESCE(MAX(version), 0) + 1 FROM documento_versiones WHERE documento_id = $1), $2, $3)`,
      [
        documentoId,
        JSON.stringify({
          cliente: anterior.cliente,
          total: Number(anterior.total),
          descuento: Number(anterior.descuento),
          items: itemsAntes.map((i) => ({ ...i, cantidad: Number(i.cantidad), precio_unit: Number(i.precio_unit), total: Number(i.total) })),
          pagos: pagosAntes.map((p) => ({ metodo: p.metodo, valor: Number(p.valor) })),
        }),
        usuario.id,
      ]
    );

    // 1. Deshacer: lo que la factura había descontado vuelve al inventario.
    if (anterior.tipo === 'factura') {
      const { rows: viejos } = await client.query(
        'SELECT producto_id, cantidad FROM documento_items WHERE documento_id = $1 AND producto_id IS NOT NULL',
        [documentoId]
      );
      for (const i of viejos) {
        const { rowCount } = await client.query(
          'UPDATE productos SET existencias = existencias + $1 WHERE id = $2 AND controla_stock = true',
          [i.cantidad, i.producto_id]
        );
        // Queda en el kardex: sin esto, corregir una factura movía el inventario sin dejar huella.
        if (rowCount) {
          await client.query(
            `INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, documento_id, nota, registrado_por)
             VALUES ($1,'anulacion',$2,$3,$4,$5)`,
            [i.producto_id, i.cantidad, documentoId, `Factura ${anterior.numero} corregida: vuelve lo que tenía`, usuario.id]
          );
        }
      }
    }
    await client.query('DELETE FROM documento_items WHERE documento_id = $1', [documentoId]);
    await client.query('DELETE FROM documento_pagos WHERE documento_id = $1', [documentoId]);

    // 2. Rehacer, igual que si se estuviera facturando de nuevo.
    const ids = items.map((i) => Number(i.producto_id)).filter((n) => Number.isInteger(n) && n > 0);
    const costos = new Map();
    const stock = new Map();
    if (ids.length > 0) {
      const { rows } = await client.query(
        `SELECT p.id, p.precio_costo, p.precio_venta, p.existencias, p.controla_stock, p.nombre,
                ${colores.SQL_USA_COLOR} AS usa_color, ${colores.SQL_COLORES} AS colores, c.codigo
           FROM productos p LEFT JOIN catalogo c ON c.id = p.catalogo_id
          WHERE p.almacen_id = $1 AND p.id = ANY($2::int[])`,
        [almacenId, ids]
      );
      for (const p of rows) {
        costos.set(p.id, Number(p.precio_costo));
        stock.set(p.id, p);
      }
    }

    const preparados = items.map((i) => lineaDocumento(i, stock));
    if (anterior.tipo === 'factura') await revisarNegativos(client, almacenId, preparados, stock);

    const tot = calcularTotales(preparados, cuerpo.descuento, cuerpo.iva);
    const costoTotal = preparados.reduce((acc, i) => acc + i.costo_unit * i.cantidad, 0);
    const margen = tot.subtotal - tot.descuento - costoTotal;

    const pagos = anterior.tipo === 'factura' && Array.isArray(cuerpo.pagos) ? cuerpo.pagos : [];
    const pagado = pagos.reduce((acc, p) => acc + (Number(p.valor) || 0), 0);
    const cambio = anterior.tipo === 'factura' ? Math.max(0, pagado - tot.total) : 0;
    const cliente = await clienteDeLaVenta(client, { cuerpo, pagos, excluirDocumento: documentoId });
    if (anterior.tipo !== 'factura') preparados.forEach((i) => (i.pendiente = 0));
    if (anterior.tipo === 'factura') colores.revisarColores(preparados, stock);

    await client.query(
      `UPDATE documentos SET cliente = $1, m2 = $2, subtotal = $3, descuento = $4, iva = $5, total = $6,
              costo_total = $7, margen = $8, cambio = $9,
              editado_en = now(), editado_por = $10, ediciones = ediciones + 1, cliente_id = $12
       WHERE id = $11`,
      [
        cliente ? cliente.nombre : String(cuerpo.cliente || '').slice(0, 160),
        cuerpo.m2 ? Number(cuerpo.m2) : null,
        tot.subtotal,
        tot.descuento,
        tot.iva,
        tot.total,
        costoTotal,
        margen,
        cambio,
        usuario.id,
        documentoId,
        cliente ? cliente.id : null,
      ]
    );

    for (const i of preparados) {
      await client.query(
        `INSERT INTO documento_items
           (documento_id, producto_id, descripcion, detalle, cantidad, precio_unit, costo_unit, total, defecto, precio_lista,
            pendiente, color)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          documentoId,
          i.producto_id,
          i.descripcion,
          i.detalle,
          i.cantidad,
          i.precio_unit,
          i.costo_unit,
          i.total,
          i.defecto,
          i.precio_lista,
          i.pendiente,
          i.color,
        ]
      );

      if (anterior.tipo === 'factura' && i.producto_id && stock.get(i.producto_id)?.controla_stock) {
        await client.query('UPDATE productos SET existencias = existencias - $1 WHERE id = $2', [
          i.cantidad,
          i.producto_id,
        ]);
        await client.query(
          `INSERT INTO movimientos_inventario (producto_id, tipo, cantidad, documento_id, nota, registrado_por)
           VALUES ($1,'venta',$2,$3,$4,$5)`,
          [i.producto_id, -i.cantidad, documentoId, `Factura ${anterior.numero} corregida`, usuario.id]
        );
      }
    }

    for (const p of pagos) {
      const valor = Number(p.valor) || 0;
      if (valor <= 0) continue;
      await client.query('INSERT INTO documento_pagos (documento_id, metodo, valor) VALUES ($1,$2,$3)', [
        documentoId,
        String(p.metodo || 'Efectivo').slice(0, 40),
        valor,
      ]);
    }

    const resumenLineas = (lista) => lista.map((i) => `${Number(i.cantidad)} ${i.descripcion}`).join(', ');
    await bitacora.anotar(client, {
      usuarioId: usuario.id,
      tipo: 'factura_corregida',
      tabla: 'documentos',
      registroId: documentoId,
      almacenId: anterior.almacen_id,
      etiqueta: `${anterior.tipo === 'factura' ? 'Factura' : 'Cotización'} ${anterior.numero}`,
      cambios: {
        texto:
          `Antes: $ ${Number(anterior.total).toLocaleString('es-CO')} (${resumenLineas(itemsAntes)}). ` +
          `Ahora: $ ${Number(tot.total).toLocaleString('es-CO')} (${resumenLineas(preparados)}).`,
      },
    });

    await client.query('COMMIT');
    return { id: documentoId, numero: anterior.numero };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

router.post('/facturar', express.json({ limit: '256kb' }), async (req, res) => {
  try {
    if (req.body.documento_id) {
      const doc = await actualizarDocumento({
        documentoId: req.body.documento_id,
        almacenId: req.session.usuario.almacenId,
        usuario: req.session.usuario,
        cuerpo: req.body,
      });
      return res.json({ ok: true, id: doc.id, numero: doc.numero, imprimir: `/almacen/imprimir/${doc.id}` });
    }

    const doc = await crearDocumento({
      almacenId: req.session.usuario.almacenId,
      usuarioId: req.session.usuario.id,
      tipo: 'factura',
      cuerpo: req.body,
    });
    res.json({ ok: true, id: doc.id, numero: doc.numero, imprimir: `/almacen/imprimir/${doc.id}` });
  } catch (err) {
    console.error('Error al facturar:', err);
    res.status(400).json({ ok: false, error: err.message });
  }
});

// ============================ COTIZAR ============================

router.get('/cotizar', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const [almacen, productos] = await Promise.all([
    cargarAlmacen(almacenId),
    pool.query(
      `SELECT p.id, p.nombre, p.unidad, p.precio_venta, p.existencias, p.controla_stock,
              ${colores.SQL_USA_COLOR} AS usa_color, ${colores.SQL_COLORES} AS colores, c.codigo
       FROM productos p LEFT JOIN catalogo c ON c.id = p.catalogo_id
       WHERE p.almacen_id = $1 AND p.activo = true ORDER BY p.nombre`,
      [almacenId]
    ),
  ]);

  almacen.papel = papelEfectivo(req.session.usuario, almacen);

  res.render('almacen/cotizar', {
    almacen,
    papelNombre: NOMBRES_PAPEL[almacen.papel] || almacen.papel,
    productos: productos.rows,
    editando: null,
    materialesM2: MATERIALES_M2,
    activo: 'cotizar',
  });
});

router.post('/cotizar', express.json({ limit: '256kb' }), async (req, res) => {
  try {
    if (req.body.documento_id) {
      const doc = await actualizarDocumento({
        documentoId: req.body.documento_id,
        almacenId: req.session.usuario.almacenId,
        usuario: req.session.usuario,
        cuerpo: req.body,
      });
      return res.json({ ok: true, id: doc.id, numero: doc.numero, imprimir: `/almacen/imprimir/${doc.id}` });
    }

    const doc = await crearDocumento({
      almacenId: req.session.usuario.almacenId,
      usuarioId: req.session.usuario.id,
      tipo: 'cotizacion',
      cuerpo: req.body,
    });
    res.json({ ok: true, id: doc.id, numero: doc.numero, imprimir: `/almacen/imprimir/${doc.id}` });
  } catch (err) {
    console.error('Error al cotizar:', err);
    res.status(400).json({ ok: false, error: err.message });
  }
});

// ============================ HISTORIAL ============================

// Filtrar el historial por cómo se pagó. Una factura mixta (parte efectivo, parte
// transferencia) sale en los dos filtros: no se parte, se muestra completa en ambos.
const FILTROS_PAGO = {
  efectivo: {
    nombre: 'Efectivo',
    patron: '%efectiv%',
    condicion: "EXISTS (SELECT 1 FROM documento_pagos p WHERE p.documento_id = d.id AND p.metodo ILIKE '%efectiv%')",
  },
  transferencia: {
    nombre: 'Transferencia',
    patron: '%transfer%',
    condicion: "EXISTS (SELECT 1 FROM documento_pagos p WHERE p.documento_id = d.id AND p.metodo ILIKE '%transfer%')",
  },
  mixto: {
    nombre: 'Mixtas',
    patron: null,
    condicion: '(SELECT COUNT(DISTINCT p.metodo) FROM documento_pagos p WHERE p.documento_id = d.id) > 1',
  },
  sin: {
    nombre: 'Sin forma de pago',
    patron: null,
    condicion: 'NOT EXISTS (SELECT 1 FROM documento_pagos p WHERE p.documento_id = d.id)',
  },
};

router.get('/documentos', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const fecha = req.query.fecha || hoyISO();
  const tipo = req.query.tipo === 'cotizacion' ? 'cotizacion' : 'factura';
  // Las cotizaciones no tienen forma de pago, así que ahí el filtro no aplica.
  const pago = tipo === 'factura' && FILTROS_PAGO[req.query.pago] ? req.query.pago : 'todos';
  const filtro = FILTROS_PAGO[pago];
  // Buscar por número o por cliente, en TODAS las fechas: el cliente que vuelve con su
  // cotización no siempre se acuerda de qué día fue.
  const q = String(req.query.q || '').trim().slice(0, 60);
  const condicionFecha = q
    ? `AND (d.numero::text = $2 OR d.cliente ILIKE '%' || $2 || '%')`
    : 'AND d.fecha = $2';

  const [almacen, docs, porMetodo] = await Promise.all([
    cargarAlmacen(almacenId),
    pool.query(
      `SELECT d.*, u.nombre AS vendedor,
              (SELECT string_agg(p.metodo || ': ' || to_char(p.valor,'FM999G999G999'), ', ')
                 FROM documento_pagos p WHERE p.documento_id = d.id) AS pagos,
              (SELECT COUNT(DISTINCT p.metodo) FROM documento_pagos p WHERE p.documento_id = d.id) AS formas,
              (SELECT COALESCE(SUM(i.pendiente),0) FROM documento_items i WHERE i.documento_id = d.id) AS pendiente,
              EXISTS (SELECT 1 FROM documento_pagos p WHERE p.documento_id = d.id AND p.metodo ~* 'cr[eé]dito') AS a_credito,
              -- En qué facturas terminó una cotización (las anuladas no cuentan)…
              (SELECT json_agg(json_build_object('id', f.id, 'numero', f.numero) ORDER BY f.id)
                 FROM documentos f
                WHERE f.cotizacion_id = d.id AND f.tipo = 'factura' AND f.anulada = false) AS facturas_hechas,
              -- …y de qué cotización salió una factura.
              (SELECT c.numero FROM documentos c WHERE c.id = d.cotizacion_id) AS cotizacion_numero,
              (SELECT s.motivo FROM solicitudes_anulacion s WHERE s.documento_id = d.id AND s.estado = 'pendiente') AS solicitud_anulacion
       FROM documentos d LEFT JOIN usuarios u ON u.id = d.registrado_por
       WHERE d.almacen_id = $1 AND d.tipo = $3 ${condicionFecha}
         ${filtro ? 'AND ' + filtro.condicion : ''}
       ORDER BY d.numero DESC
       LIMIT 300`,
      [almacenId, q || fecha, tipo]
    ),
    // De lo cobrado ese día, cuánto entró por cada forma de pago (aquí las mixtas sí se
    // reparten: la parte en efectivo suma en efectivo y la otra en transferencia).
    pool.query(
      `SELECT p.metodo, SUM(p.valor) AS valor
         FROM documento_pagos p JOIN documentos d ON d.id = p.documento_id
        WHERE d.almacen_id = $1 AND d.fecha = $2 AND d.tipo = 'factura' AND d.anulada = false
        GROUP BY p.metodo ORDER BY p.metodo`,
      [almacenId, fecha]
    ),
  ]);

  const total = docs.rows.filter((d) => !d.anulada).reduce((acc, d) => acc + Number(d.total), 0);

  // Cuánto de ese dinero corresponde a la forma de pago filtrada.
  const enEsteMetodo =
    !q && filtro && filtro.patron
      ? porMetodo.rows
          .filter((m) => new RegExp(filtro.patron.replace(/%/g, ''), 'i').test(m.metodo))
          .reduce((acc, m) => acc + Number(m.valor), 0)
      : null;

  res.render('almacen/documentos', {
    almacen,
    documentos: docs.rows.map((d) => ({ ...d, editable: !puedeEditar(d, req.session.usuario) })),
    metodos: (almacen.metodos_pago || 'Efectivo,Transferencia').split(',').map((m) => m.trim()).filter(Boolean),
    fecha,
    tipo,
    pago,
    q,
    filtroNombre: filtro ? filtro.nombre : null,
    enEsteMetodo,
    total,
    hoy: hoyISO(),
    activo: 'documentos',
    mensaje: req.query.ok || null,
    error: req.query.error || null,
  });
});

// ======================= DE COTIZACIÓN A FACTURA =======================
// El cliente que cotizó vuelve y dice «sí, lo llevo»: la cotización se abre en la pantalla
// de venta como una FACTURA NUEVA, con su propio número, ya cargada con lo cotizado. La
// cotización no se toca: queda como estaba y muestra en qué factura terminó.

router.get('/documentos/:id/facturar', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const { rows } = await pool.query(
    "SELECT * FROM documentos WHERE id = $1 AND almacen_id = $2 AND tipo = 'cotizacion'",
    [req.params.id, almacenId]
  );
  if (rows.length === 0) {
    return res.redirect(
      '/almacen/documentos?tipo=cotizacion&error=' + encodeURIComponent('Esa cotización no existe en este almacén.')
    );
  }
  const cot = rows[0];

  const [items, previas] = await Promise.all([
    // El producto se busca SOLO en este almacén: el precio, el inventario y el costo que
    // valen son los de esta sede.
    pool.query(
      `SELECT i.*, p.nombre AS producto_nombre, p.unidad, p.precio_venta AS precio_actual,
              p.existencias, p.controla_stock, p.activo AS producto_activo
         FROM documento_items i
         LEFT JOIN productos p ON p.id = i.producto_id AND p.almacen_id = $2
        WHERE i.documento_id = $1
        ORDER BY i.id`,
      [cot.id, almacenId]
    ),
    pool.query(
      `SELECT id, numero, fecha FROM documentos
        WHERE cotizacion_id = $1 AND tipo = 'factura' AND anulada = false ORDER BY id`,
      [cot.id]
    ),
  ]);

  const conProducto = (i) => Boolean(i.producto_id && i.producto_nombre);

  await pantallaFacturar(req, res, {
    desdeCotizacion: {
      id: cot.id,
      numero: cot.numero,
      fecha: fechaTexto(cot.fecha),
      cliente: cot.cliente || '',
      descuento: Number(cot.descuento) || 0,
      iva: Number(cot.iva) > 0,
      // Se cobra al precio que se le prometió al cliente en la cotización.
      items: items.rows.map((i) => ({
        producto_id: conProducto(i) ? i.producto_id : null,
        descripcion: i.descripcion,
        detalle: i.detalle || null,
        defecto: i.defecto || null,
        cantidad: Number(i.cantidad),
        precio: Number(i.precio_unit),
        unidad: i.unidad || 'unidad',
        existencias: Number(i.existencias) || 0,
        stock: conProducto(i) && Boolean(i.controla_stock),
      })),
      // Para avisar: lo que cambió de precio en el catálogo desde que se cotizó…
      cambiosPrecio: items.rows
        .filter((i) => conProducto(i) && Math.round(Number(i.precio_actual)) !== Math.round(Number(i.precio_unit)))
        .map((i) => ({
          descripcion: i.descripcion,
          cotizado: Number(i.precio_unit),
          actual: Number(i.precio_actual),
        })),
      // …lo que ya no está en el catálogo…
      fueraDeCatalogo: items.rows.filter((i) => conProducto(i) && !i.producto_activo).map((i) => i.descripcion),
      // …y si esta cotización ya se cobró antes.
      facturas: previas.rows.map((f) => ({ id: f.id, numero: f.numero })),
    },
  });
});

// Abrir una factura o cotización en la pantalla de venta, para corregirla.
router.get('/documentos/:id/editar', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const datos = await cargarDocumentoEditable(almacenId, req.params.id, req.session.usuario);
  if (datos.error) {
    return res.redirect('/almacen/documentos?error=' + encodeURIComponent(datos.error));
  }

  const { doc, items, pagos } = datos;
  const [almacen, productos] = await Promise.all([
    cargarAlmacen(almacenId),
    pool.query(
      `SELECT p.id, p.nombre, p.unidad, p.precio_venta, p.existencias, p.controla_stock,
              ${colores.SQL_USA_COLOR} AS usa_color, ${colores.SQL_COLORES} AS colores, c.codigo
       FROM productos p LEFT JOIN catalogo c ON c.id = p.catalogo_id
       WHERE p.almacen_id = $1 AND p.activo = true ORDER BY p.nombre`,
      [almacenId]
    ),
  ]);
  almacen.papel = papelEfectivo(req.session.usuario, almacen);

  const editando = {
    id: doc.id,
    numero: doc.numero,
    tipo: doc.tipo,
    cliente: doc.cliente,
    descuento: Number(doc.descuento) || 0,
    iva: Number(doc.iva) > 0,
    m2: doc.m2 ? Number(doc.m2) : null,
    items: items.map((i) => ({
      producto_id: i.producto_id,
      descripcion: i.descripcion,
      detalle: i.detalle,
      defecto: i.defecto || null,
      cantidad: Number(i.cantidad),
      precio: Number(i.precio_unit),
      lleva: Number(i.cantidad) - Number(i.pendiente || 0),
      color: i.color || '',
    })),
    pagos: pagos.map((p) => ({ metodo: p.metodo, valor: Number(p.valor) })),
    pendiente: items.some((i) => Number(i.pendiente) > 0),
    clienteSel: doc.cliente_id ? fichaCliente(await clientes.cargar(pool, doc.cliente_id)) : null,
  };

  const comunes = {
    almacen,
    papelNombre: NOMBRES_PAPEL[almacen.papel] || almacen.papel,
    productos: productos.rows,
    editando,
    desdeCotizacion: null,
    mensaje: null,
    error: null,
  };

  if (doc.tipo === 'cotizacion') {
    return res.render('almacen/cotizar', { ...comunes, materialesM2: MATERIALES_M2, activo: 'cotizar' });
  }
  res.render('almacen/facturar', {
    ...comunes,
    // Corrigiendo una factura también sirven los botones rápidos.
    rapidos: await rapidosParaVender(pool, almacenId),
    proximoNumero: doc.numero,
    ultima: { id: doc.id, numero: doc.numero },
    activo: 'facturar',
  });
});

// Cambiar solo la forma de pago: no toca inventario ni totales, solo cómo se pagó.
router.post('/documentos/:id/pagos', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const volver =
    `/almacen/documentos?fecha=${req.body.fecha || hoyISO()}` +
    (req.body.pago ? `&pago=${encodeURIComponent(req.body.pago)}` : '');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      "SELECT * FROM documentos WHERE id = $1 AND almacen_id = $2 AND tipo = 'factura' FOR UPDATE",
      [req.params.id, almacenId]
    );
    if (rows.length === 0) throw new Error('Factura no encontrada.');
    const doc = rows[0];
    const impedimento = puedeEditar(doc, req.session.usuario);
    if (impedimento) throw new Error(impedimento);

    // Llegan como metodo_1..n y valor_1..n; el valor vacío toma el total de la factura.
    const metodos = [];
    for (let i = 1; i <= 4; i++) {
      const metodo = String(req.body[`metodo_${i}`] || '').trim();
      const valor = Number(req.body[`valor_${i}`]);
      if (!metodo || !(valor > 0)) continue;
      metodos.push({ metodo: metodo.slice(0, 40), valor });
    }
    if (metodos.length === 0) throw new Error('Escribe al menos una forma de pago con su valor.');

    const aCredito = metodos.filter((p) => clientes.esCredito(p.metodo)).reduce((t, p) => t + p.valor, 0);
    if (aCredito > 0) {
      if (!doc.cliente_id) throw new Error('Para pasar una factura a crédito, la factura debe tener un cliente registrado.');
      await client.query('SELECT id FROM clientes WHERE id = $1 FOR UPDATE', [doc.cliente_id]);
      await clientes.validarCredito(client, { clienteId: doc.cliente_id, valor: aCredito, excluirDocumento: doc.id });
    }
    const pagado = metodos.reduce((a, p) => a + p.valor, 0);
    if (pagado + 0.01 < Number(doc.total)) {
      throw new Error(`Los pagos suman ${pagado.toLocaleString('es-CO')} y la factura es de ${Number(doc.total).toLocaleString('es-CO')}.`);
    }

    await client.query('DELETE FROM documento_pagos WHERE documento_id = $1', [doc.id]);
    for (const p of metodos) {
      await client.query('INSERT INTO documento_pagos (documento_id, metodo, valor) VALUES ($1,$2,$3)', [
        doc.id,
        p.metodo,
        p.valor,
      ]);
    }
    await client.query(
      'UPDATE documentos SET cambio = $1, editado_en = now(), editado_por = $2, ediciones = ediciones + 1 WHERE id = $3',
      [Math.max(0, pagado - Number(doc.total)), req.session.usuario.id, doc.id]
    );
    await client.query('COMMIT');
    res.redirect(volver + '&ok=' + encodeURIComponent(`Forma de pago de la factura ${doc.numero} actualizada.`));
  } catch (err) {
    await client.query('ROLLBACK');
    res.redirect(volver + '&error=' + encodeURIComponent(err.message));
  } finally {
    client.release();
  }
});

// Para volver a la misma lista (el día o la búsqueda que estaba viendo).
function volverA(req) {
  const q = {};
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(req.body.fecha || ''))) q.fecha = req.body.fecha;
  if (req.body.q) q.q = String(req.body.q).slice(0, 60);
  return q;
}

router.post('/documentos/:id/anular', async (req, res) => {
  try {
    const r = await anulaciones.anularOSolicitar(pool, {
      documentoId: Number(req.params.id),
      almacenId: req.session.usuario.almacenId,
      motivo: req.body.motivo,
      usuario: req.session.usuario,
    });
    const msg = r.anulada
      ? `Factura ${r.numero} anulada.`
      : `La factura ${r.numero} no es de hoy: se pidió la anulación y queda esperando que la jefa o el administrador la apruebe.`;
    res.redirect('/almacen/documentos?' + new URLSearchParams({ ...volverA(req), ok: msg }));
  } catch (err) {
    res.redirect('/almacen/documentos?' + new URLSearchParams({ ...volverA(req), error: err.message }));
  }
});

// ============================ DEVOLUCIONES DE VENTA ============================

router.get('/documentos/:id(\\d+)/devolucion', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const f = await devoluciones.cargarFactura(pool, { almacenId, documentoId: Number(req.params.id) });
  if (!f || f.doc.anulada) return res.status(404).render('404');
  const almacen = await cargarAlmacen(almacenId);
  res.render('almacen/devolucion', {
    almacen,
    ...f,
    metodos: devoluciones.METODOS.filter((m) => m !== 'Crédito' || (f.doc.a_credito && f.doc.cliente_id)),
    metodoTexto: devoluciones.METODO_TEXTO,
    error: req.query.error || null,
    activo: 'documentos',
  });
});

router.post('/documentos/:id(\\d+)/devolucion', async (req, res) => {
  const lineas = Object.keys(req.body)
    .filter((k) => /^cant_\d+$/.test(k))
    .map((k) => ({ item_id: Number(k.slice(5)), cantidad: req.body[k], a_inventario: req.body['danado_' + k.slice(5)] ? 'no' : 'si' }));
  try {
    const r = await devoluciones.registrar(pool, {
      almacenId: req.session.usuario.almacenId,
      documentoId: Number(req.params.id),
      lineas,
      metodo: req.body.metodo,
      motivo: req.body.motivo,
      usuarioId: req.session.usuario.id,
      fecha: hoyISO(),
    });
    res.redirect(`/almacen/devoluciones/${r.id}?nueva=1`);
  } catch (err) {
    res.redirect(`/almacen/documentos/${req.params.id}/devolucion?error=` + encodeURIComponent(err.message));
  }
});

router.get('/devoluciones/:id(\\d+)', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const d = await devoluciones.cargar(pool, { id: Number(req.params.id), almacenIds: [almacenId] });
  if (!d) return res.status(404).render('404');
  res.render('almacen/devolucion_ver', {
    almacen: await cargarAlmacen(almacenId),
    ...d,
    metodoTexto: devoluciones.METODO_TEXTO,
    nueva: req.query.nueva === '1',
    activo: 'documentos',
  });
});

// ============================ PRODUCTOS / INVENTARIO ============================

router.get('/productos', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const [almacen, productos] = await Promise.all([cargarAlmacen(almacenId), catalogoDe(almacenId)]);
  res.render('almacen/productos', {
    almacen,
    productos,
    activo: 'productos',
    mensaje: req.query.ok || null,
    error: req.query.error || null,
  });
});

montarCatalogo({
  prefijo: '/productos',
  destino: '/almacen/productos',
  lugar: 'el catálogo',
  conPrecio: true,
  almacenDe: (req) => req.session.usuario.almacenId,
});

// ======================= FACTURACIÓN RÁPIDA (BOTONES) =======================
// Cada almacén arma los suyos y solo con sus propios productos: todo va amarrado al
// almacén de la sesión, así que una sede nunca ve ni toca los botones de otra.

router.get('/rapidos', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const [almacen, botones, productos] = await Promise.all([
    cargarAlmacen(almacenId),
    listarRapidos(pool, almacenId),
    pool.query(
      `SELECT p.id, p.nombre, p.unidad, p.precio_venta, p.existencias, p.controla_stock,
              ${colores.SQL_USA_COLOR} AS usa_color, ${colores.SQL_COLORES} AS colores, c.codigo
       FROM productos p LEFT JOIN catalogo c ON c.id = p.catalogo_id
       WHERE p.almacen_id = $1 AND p.activo = true ORDER BY p.nombre`,
      [almacenId]
    ),
  ]);
  res.render('almacen/rapidos', {
    almacen,
    botones,
    colores: COLORES,
    productos: productos.rows.map((p) => ({
      id: p.id,
      nombre: p.nombre,
      unidad: p.unidad,
      precio: Number(p.precio_venta),
    })),
    activo: 'rapidos',
    mensaje: req.query.ok || null,
    error: req.query.error || null,
  });
});

router.post('/rapidos', express.json(), async (req, res) => {
  const destino = '/almacen/rapidos';
  try {
    await guardarRapido(pool, {
      almacenId: req.session.usuario.almacenId,
      id: req.body.id,
      etiqueta: req.body.etiqueta,
      color: req.body.color,
      items: req.body.items,
      activo: req.body.activo,
    });
    const botones = await listarRapidos(pool, req.session.usuario.almacenId);
    responder(req, res, {
      destino,
      ok: 'Botón guardado.',
      json: { botones, mensaje: req.body.id ? 'Botón actualizado.' : 'Botón creado.' },
    });
  } catch (err) {
    responder(req, res, { destino, error: err.message });
  }
});

router.post('/rapidos/:id/eliminar', express.json(), async (req, res) => {
  const destino = '/almacen/rapidos';
  try {
    await borrarRapido(pool, { almacenId: req.session.usuario.almacenId, id: req.params.id });
    const botones = await listarRapidos(pool, req.session.usuario.almacenId);
    responder(req, res, { destino, ok: 'Botón eliminado.', json: { botones, mensaje: 'Botón eliminado.' } });
  } catch (err) {
    responder(req, res, { destino, error: err.message });
  }
});

router.post('/rapidos/:id/mover', express.json(), async (req, res) => {
  const destino = '/almacen/rapidos';
  try {
    await moverRapido(pool, {
      almacenId: req.session.usuario.almacenId,
      id: req.params.id,
      direccion: req.body.direccion === 'arriba' ? 'arriba' : 'abajo',
    });
    const botones = await listarRapidos(pool, req.session.usuario.almacenId);
    responder(req, res, { destino, ok: 'Orden cambiado.', json: { botones, mensaje: '' } });
  } catch (err) {
    responder(req, res, { destino, error: err.message });
  }
});

// ============================ CAJA DEL DÍA ============================

async function resumenCaja(almacenId, fecha) {
  const [facturas, metodos, gastos] = await Promise.all([
    pool.query(
      `SELECT numero, total FROM documentos
       WHERE almacen_id = $1 AND fecha = $2 AND tipo = 'factura' AND anulada = false
       ORDER BY numero`,
      [almacenId, fecha]
    ),
    pool.query(
      `SELECT p.metodo, SUM(p.valor) AS valor
       FROM documento_pagos p JOIN documentos d ON d.id = p.documento_id
       WHERE d.almacen_id = $1 AND d.fecha = $2 AND d.tipo = 'factura' AND d.anulada = false
       GROUP BY p.metodo ORDER BY p.metodo`,
      [almacenId, fecha]
    ),
    pool.query('SELECT * FROM gastos WHERE almacen_id = $1 AND fecha = $2 ORDER BY creado_en', [almacenId, fecha]),
  ]);
  const abonos = await clientes.abonosDelDia(pool, { almacenId, fecha });

  const total = facturas.rows.reduce((acc, f) => acc + Number(f.total), 0);
  const totalGastos = gastos.rows.filter((g) => !g.anulado).reduce((acc, g) => acc + Number(g.valor), 0);
  // Lo vendido a crédito no entra a la caja; los abonos de clientes sí, por su forma de pago.
  const efectivoVentas = metodos.rows
    .filter((m) => /efectivo/i.test(m.metodo))
    .reduce((acc, m) => acc + Number(m.valor), 0);
  const efectivoAbonos = abonos.filter((a) => /efectivo/i.test(a.metodo)).reduce((t, a) => t + a.valor, 0);
  // Devoluciones a clientes: lo devuelto en efectivo sale del cajón.
  const devueltas = await devoluciones.delDia(pool, { almacenId, fecha });
  const devueltoEfectivo = devueltas.filter((d) => d.metodo === 'Efectivo').reduce((t, d) => t + d.valor, 0);
  const efectivo = efectivoVentas + efectivoAbonos - devueltoEfectivo;
  const credito = metodos.rows.filter((m) => clientes.esCredito(m.metodo)).reduce((t, m) => t + Number(m.valor), 0);

  return {
    devoluciones: devueltas,
    devueltoEfectivo,
    totalDevuelto: devueltas.reduce((t, d) => t + d.valor, 0),
    facturas: facturas.rows,
    metodos: metodos.rows.map((m) => ({ metodo: m.metodo, valor: Number(m.valor), credito: clientes.esCredito(m.metodo) })),
    gastos: gastos.rows,
    abonos,
    totalAbonos: abonos.reduce((t, a) => t + a.valor, 0),
    cantidad: facturas.rows.length,
    total,
    totalGastos,
    efectivo,
    efectivoAbonos,
    credito,
    entregar: efectivo - totalGastos,
  };
}

router.get('/caja', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const usuarioId = req.session.usuario.id;
  const fecha = req.query.fecha || hoyISO();
  const [almacen, resumen, arqueo, movido] = await Promise.all([
    cargarAlmacen(almacenId),
    resumenCaja(almacenId, fecha),
    leerArqueo(pool, { almacenId, fecha, usuarioId }),
    efectivoDeLaCaja(pool, { almacenId, fecha, usuarioId }),
  ]);
  res.render('almacen/caja', {
    almacen,
    resumen,
    arqueo,
    movido,
    denominaciones: { billetes: BILLETES, monedas: MONEDAS },
    fecha,
    hoy: hoyISO(),
    activo: 'caja',
    mensaje: req.query.ok || null,
  });
});

// Contar el cajón. Se guarda sin recargar la pantalla; volver a guardar reemplaza el conteo.
router.post('/caja/arqueo', express.json(), async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const usuarioId = req.session.usuario.id;
  const fecha = (req.body.fecha || hoyISO()).slice(0, 10);
  const destino = '/almacen/caja?fecha=' + fecha;
  try {
    const arqueo = await guardarArqueo(pool, {
      almacenId,
      fecha,
      usuarioId,
      detalle: req.body.detalle || {},
      base: req.body.base,
      nota: req.body.nota,
    });
    responder(req, res, {
      destino,
      ok: 'Conteo guardado.',
      json: { arqueo, mensaje: 'Conteo guardado.' },
    });
  } catch (err) {
    responder(req, res, { destino, error: 'No se pudo guardar el conteo: ' + err.message });
  }
});

router.post('/caja/arqueo/borrar', express.json(), async (req, res) => {
  const fecha = (req.body.fecha || hoyISO()).slice(0, 10);
  await borrarArqueo(pool, {
    almacenId: req.session.usuario.almacenId,
    fecha,
    usuarioId: req.session.usuario.id,
  });
  responder(req, res, {
    destino: '/almacen/caja?fecha=' + fecha,
    ok: 'Conteo borrado.',
    json: { mensaje: 'Conteo borrado.' },
  });
});

router.post('/gastos', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const { concepto, categoria, valor, fecha } = req.body;
  const val = Number(valor);
  if (!concepto || !concepto.trim() || !val || val <= 0) {
    return res.redirect(`/almacen/caja?fecha=${fecha || hoyISO()}`);
  }
  // La caja registra gastos solo del día: así nadie cambia el cierre de un día pasado.
  await pool.query(
    `INSERT INTO gastos (almacen_id, fecha, concepto, categoria, valor, registrado_por)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [almacenId, hoyISO(), concepto.trim().slice(0, 200), (categoria || '').trim().slice(0, 60) || null, val, req.session.usuario.id]
  );
  res.redirect(`/almacen/caja?fecha=${hoyISO()}&ok=` + encodeURIComponent('Gasto registrado.'));
});

// Los gastos no se borran: se anulan, con motivo, y solo los del día.
router.post('/gastos/:id/anular', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(req.body.fecha || '') ? req.body.fecha : hoyISO();
  const motivo = String(req.body.motivo || '').trim().slice(0, 200);
  if (motivo.length < 3) {
    return res.redirect(`/almacen/caja?fecha=${fecha}&error=` + encodeURIComponent('Escribe por qué se anula el gasto.'));
  }
  const { rowCount } = await pool.query(
    `UPDATE gastos SET anulado = true, anulado_por = $3, anulado_en = now(), anulado_motivo = $4
      WHERE id = $1 AND almacen_id = $2 AND anulado = false AND fecha = $5`,
    [req.params.id, almacenId, req.session.usuario.id, motivo, hoyISO()]
  );
  res.redirect(
    `/almacen/caja?fecha=${fecha}&` +
      (rowCount ? 'ok=' + encodeURIComponent('Gasto anulado.') : 'error=' + encodeURIComponent('Solo se anulan los gastos de hoy.'))
  );
});

// ============================ VENTAS EN ESPERA ============================
// Un cliente que no se decide no puede bloquear la caja. La venta a medio hacer se guarda
// «en espera» y el vendedor atiende al siguiente; después la retoma donde iba.
// Ojo: NO es una factura. No tiene número, no descuenta inventario y no aparece en reportes;
// la mercancía sigue disponible para quien la compre primero.

const MAX_ESPERA = 30;

function tipoBorrador(valor) {
  return valor === 'cotizacion' ? 'cotizacion' : 'factura';
}

router.get('/borradores', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT b.id, b.nombre, b.total, b.lineas, b.actualizado_en, u.nombre AS vendedor
     FROM borradores b LEFT JOIN usuarios u ON u.id = b.registrado_por
     WHERE b.almacen_id = $1 AND b.tipo = $2
     ORDER BY b.actualizado_en DESC LIMIT $3`,
    [req.session.usuario.almacenId, tipoBorrador(req.query.tipo), MAX_ESPERA]
  );
  res.json({ ok: true, borradores: rows });
});

router.post('/borradores', express.json({ limit: '256kb' }), async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const tipo = tipoBorrador(req.body.tipo);

  try {
    // Una venta en espera de hace un mes ya no la reclama nadie: se limpia sola.
    await pool.query(
      "DELETE FROM borradores WHERE almacen_id = $1 AND actualizado_en < now() - INTERVAL '30 days'",
      [almacenId]
    );

    const { rows: cuenta } = await pool.query(
      'SELECT COUNT(*)::int AS n FROM borradores WHERE almacen_id = $1 AND tipo = $2',
      [almacenId, tipo]
    );
    if (cuenta[0].n >= MAX_ESPERA) {
      throw new Error(`Ya hay ${MAX_ESPERA} en espera. Cierra o borra alguna antes de guardar otra.`);
    }

    const { rows } = await pool.query(
      `INSERT INTO borradores (almacen_id, tipo, nombre, datos, total, lineas, registrado_por)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [
        almacenId,
        tipo,
        String(req.body.nombre || '').slice(0, 120) || 'Sin nombre',
        req.body.datos || {},
        Number(req.body.total) || 0,
        Number(req.body.lineas) || 0,
        req.session.usuario.id,
      ]
    );
    res.json({ ok: true, id: rows[0].id });
  } catch (err) {
    console.error('Error guardando en espera:', err);
    res.status(400).json({ ok: false, error: err.message });
  }
});

// Retomar: devuelve el contenido y lo saca de la lista (pasa a ser la venta abierta).
router.post('/borradores/:id/abrir', async (req, res) => {
  const { rows } = await pool.query('DELETE FROM borradores WHERE id = $1 AND almacen_id = $2 RETURNING *', [
    req.params.id,
    req.session.usuario.almacenId,
  ]);
  if (rows.length === 0) return res.status(404).json({ ok: false, error: 'Esa venta en espera ya no está.' });
  res.json({ ok: true, borrador: rows[0] });
});

router.post('/borradores/:id/eliminar', async (req, res) => {
  await pool.query('DELETE FROM borradores WHERE id = $1 AND almacen_id = $2', [
    req.params.id,
    req.session.usuario.almacenId,
  ]);
  res.json({ ok: true });
});

// ============ INVENTARIO POR EXCEL (descargar, llenar y volver a subir) ============
// El personal del almacén nunca ve ni cambia el precio de costo: ni baja en el archivo
// ni se toca al subirlo, aunque alguien le agregue esa columna a mano.

router.get('/productos/excel', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const [almacen, productos] = await Promise.all([
    cargarAlmacen(almacenId),
    pool.query(
      `SELECT nombre, unidad, precio_venta, existencias, controla_stock, COALESCE((SELECT SUM(i.pendiente) FROM documento_items i JOIN documentos d ON d.id = i.documento_id
                  WHERE i.producto_id = productos.id AND i.pendiente > 0 AND d.tipo = 'factura' AND d.anulada = false), 0) AS por_entregar
       FROM productos WHERE almacen_id = $1 AND activo = true ORDER BY nombre`,
      [almacenId]
    ),
  ]);

  const archivo = `inventario_${almacen.nombre.replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase()}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${archivo}"`);
  res.send(inventarioExcel(productos.rows, { conCosto: false }));
});

// Los almacenes ya no cargan inventario por Excel: se anota producto por producto.
router.post(['/productos/importar', '/productos/importar/aplicar', '/bodega/importar', '/bodega/importar/aplicar'], (req, res) => {
  const volver = req.path.startsWith('/bodega') ? '/almacen/bodega' : '/almacen/productos';
  res.redirect(volver + '?error=' + encodeURIComponent('Las cargas grandes las hace inventario o la administración. Aquí se anota lo que entra producto por producto.'));
});

router.post('/productos/importar', subida.single('archivo'), async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  if (!req.file) {
    return res.redirect('/almacen/productos?error=' + encodeURIComponent('Elige el archivo de Excel.'));
  }

  let revision;
  try {
    revision = await revisarInventario(pool, almacenId, req.file.buffer, { soloExistentes: res.locals.catalogoGeneral });
  } catch (err) {
    return res.redirect(
      '/almacen/productos?error=' + encodeURIComponent('No pude leer el archivo. ¿Es un Excel (.xlsx) o un CSV?')
    );
  }
  if (revision.filas.length === 0) {
    return res.redirect(
      '/almacen/productos?error=' + encodeURIComponent(revision.errores[0] || 'El archivo no tiene productos.')
    );
  }

  const almacen = await cargarAlmacen(almacenId);
  res.render('almacen/importar', {
    almacen,
    previo: {
      ...revision,
      modoExistencias: req.body.modo_existencias === 'sumar' ? 'sumar' : 'reemplazar',
      nombreArchivo: req.file.originalname,
      filasFormulario: filasParaFormulario(revision.filas, false),
    },
    activo: 'productos',
  });
});

router.post('/productos/importar/aplicar', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  let filas;
  try {
    filas = JSON.parse(req.body.filas || '[]');
  } catch (err) {
    return res.redirect('/almacen/productos?error=' + encodeURIComponent('Se perdió la vista previa. Sube el archivo otra vez.'));
  }

  try {
    const { creados, actualizados, omitidos } = await aplicarInventario(pool, {
      soloExistentes: await catalogoActivo(pool),
      usuarioId: req.session.usuario.id,
      almacenId,
      filas,
      modo: req.body.modo_existencias,
      conCosto: false,
    });
    res.redirect(
      '/almacen/productos?ok=' +
        encodeURIComponent(`Listo: ${creados} producto(s) nuevo(s) y ${actualizados} actualizado(s).` + (omitidos ? ` ${omitidos} no están en el catálogo y se omitieron.` : ''))
    );
  } catch (err) {
    console.error('Error importando inventario del almacén:', err);
    res.redirect('/almacen/productos?error=' + encodeURIComponent('No se pudo guardar: ' + err.message));
  }
});

// ============================ BODEGA ============================
// Una bodega es un almacén que NO vende: solo guarda mercancía y la despacha a los demás.
// La maneja el almacén al que está enlazada (`bodega_de`), así que su gente entra desde
// su propia sesión, sin un usuario aparte. El costo y el valor de la mercancía NO se ven
// aquí: eso lo ve la administración en su panel, como con todo lo demás.

async function bodegaDe(almacenId) {
  const { rows } = await pool.query(
    'SELECT * FROM almacenes WHERE bodega_de = $1 AND es_bodega = true AND activo = true ORDER BY id LIMIT 1',
    [almacenId]
  );
  return rows[0] || null;
}

// Todas las rutas de /bodega necesitan lo mismo: que exista y que sea la de esta caja.
async function conBodega(req, res, next) {
  const bodega = await bodegaDe(req.session.usuario.almacenId);
  if (!bodega) {
    return res.redirect('/almacen?error=' + encodeURIComponent('Este almacén no tiene bodega enlazada.'));
  }
  req.bodega = bodega;
  next();
}

router.get('/bodega', conBodega, async (req, res) => {
  res.render('almacen/bodega', {
    almacen: await cargarAlmacen(req.session.usuario.almacenId),
    bodega: req.bodega,
    productos: await catalogoDe(req.bodega.id),
    activo: 'bodega',
    mensaje: req.query.ok || null,
    error: req.query.error || null,
  });
});

// La bodega usa el mismo catálogo que el almacén, pero sin precio de venta: no vende.
montarCatalogo({
  prefijo: '/bodega/productos',
  destino: '/almacen/bodega',
  lugar: 'la bodega',
  conPrecio: false,
  almacenDe: (req) => req.bodega.id,
  previos: [conBodega],
});

router.get('/bodega/excel', conBodega, async (req, res) => {
  const productos = await pool.query(
    `SELECT nombre, unidad, precio_venta, existencias, controla_stock, COALESCE((SELECT SUM(i.pendiente) FROM documento_items i JOIN documentos d ON d.id = i.documento_id
                  WHERE i.producto_id = productos.id AND i.pendiente > 0 AND d.tipo = 'factura' AND d.anulada = false), 0) AS por_entregar
     FROM productos WHERE almacen_id = $1 AND activo = true ORDER BY nombre`,
    [req.bodega.id]
  );
  const archivo = `inventario_${req.bodega.nombre.replace(/[^a-zA-Z0-9]+/g, '_').toLowerCase()}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${archivo}"`);
  res.send(inventarioExcel(productos.rows, { conCosto: false }));
});

router.post('/bodega/importar', conBodega, subida.single('archivo'), async (req, res) => {
  if (!req.file) return res.redirect('/almacen/bodega?error=' + encodeURIComponent('Elige el archivo de Excel.'));

  let revision;
  try {
    revision = await revisarInventario(pool, req.bodega.id, req.file.buffer, { soloExistentes: res.locals.catalogoGeneral });
  } catch (err) {
    return res.redirect('/almacen/bodega?error=' + encodeURIComponent('No pude leer el archivo.'));
  }
  if (revision.filas.length === 0) {
    return res.redirect(
      '/almacen/bodega?error=' + encodeURIComponent(revision.errores[0] || 'El archivo no tiene productos.')
    );
  }

  res.render('almacen/importar', {
    almacen: req.bodega,
    destino: 'bodega',
    previo: {
      ...revision,
      modoExistencias: req.body.modo_existencias === 'sumar' ? 'sumar' : 'reemplazar',
      nombreArchivo: req.file.originalname,
      filasFormulario: filasParaFormulario(revision.filas, false),
    },
    activo: 'bodega',
  });
});

router.post('/bodega/importar/aplicar', conBodega, async (req, res) => {
  let filas;
  try {
    filas = JSON.parse(req.body.filas || '[]');
  } catch (err) {
    return res.redirect('/almacen/bodega?error=' + encodeURIComponent('Se perdió la vista previa.'));
  }
  try {
    const { creados, actualizados, omitidos } = await aplicarInventario(pool, {
      soloExistentes: await catalogoActivo(pool),
      usuarioId: req.session.usuario.id,
      almacenId: req.bodega.id,
      filas,
      modo: req.body.modo_existencias,
      conCosto: false,
    });
    res.redirect(
      '/almacen/bodega?ok=' + encodeURIComponent(`Listo: ${creados} nuevo(s) y ${actualizados} actualizado(s).` + (omitidos ? ` ${omitidos} no están en el catálogo y se omitieron.` : ''))
    );
  } catch (err) {
    res.redirect('/almacen/bodega?error=' + encodeURIComponent('No se pudo guardar: ' + err.message));
  }
});

// Fechas y texto con que se buscan los traslados (por defecto, los últimos 30 días).
function filtroDe(req) {
  const f = historialLib.filtroTraslados(req.query, hoyISO());
  req.filtroT = f;
  return { desde: f.desde, hasta: f.hasta, buscar: f.buscar };
}

// Despachar desde la bodega: la misma hoja de traslado, pero el origen es la bodega.
router.get('/bodega/traslados', conBodega, async (req, res) => {
  const [almacen, destinos, productos, historial] = await Promise.all([
    cargarAlmacen(req.session.usuario.almacenId),
    pool.query('SELECT id, nombre FROM almacenes WHERE activo = true AND id <> $1 ORDER BY nombre', [req.bodega.id]),
    pool.query(
      `SELECT id, nombre, unidad, existencias, controla_stock
       FROM productos WHERE almacen_id = $1 AND activo = true ORDER BY nombre`,
      [req.bodega.id]
    ),
    listarTraslados(pool, { almacenId: req.bodega.id, ...filtroDe(req) }),
  ]);
  const llegandoBodega = await porRecibir(pool, [req.bodega.id]);

  res.render('almacen/bodega_traslados', {
    filtroT: req.filtroT,
    porRecibir: llegandoBodega,
    almacen,
    bodega: req.bodega,
    destinos: destinos.rows,
    productos: productos.rows,
    historial,
    hoy: hoyISO(),
    activo: 'bodega',
    mensaje: req.query.ok || null,
    error: req.query.error || null,
  });
});

router.post('/bodega/traslados', conBodega, express.json({ limit: '256kb' }), async (req, res) => {
  try {
    const t = await crearTraslado(pool, {
      origenId: req.bodega.id,
      destinoId: req.body.destino_id,
      usuarioId: req.session.usuario.id,
      cuerpo: req.body,
    });
    res.json({ ok: true, id: t.id, numero: t.numero, imprimir: `/almacen/traslados/imprimir/${t.id}` });
  } catch (err) {
    console.error('Error al despachar de la bodega:', err);
    res.status(400).json({ ok: false, error: err.message });
  }
});

router.post('/bodega/traslados/:id/anular', conBodega, async (req, res) => {
  try {
    await anularTraslado(pool, {
      trasladoId: req.params.id,
      almacenId: req.bodega.id,
      usuarioId: req.session.usuario.id,
    });
    res.redirect('/almacen/bodega/traslados?ok=' + encodeURIComponent('Traslado anulado; la mercancía volvió a la bodega.'));
  } catch (err) {
    res.redirect('/almacen/bodega/traslados?error=' + encodeURIComponent(err.message));
  }
});

// ============================ MOVIMIENTO DEL DÍA ============================
// Qué material salió hoy: vendido, trasladado a otro almacén y lo que entró.

router.get('/movimiento', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const fecha = req.query.fecha || hoyISO();
  const [almacen, movimiento, dias] = await Promise.all([
    cargarAlmacen(almacenId),
    movimientoDelDia(pool, almacenId, fecha),
    ultimosDias(pool, almacenId, 15),
  ]);
  res.render('almacen/movimiento', { almacen, movimiento, dias, fecha, hoy: hoyISO(), activo: 'movimiento' });
});

router.get('/movimiento/excel', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const fecha = req.query.fecha || hoyISO();
  const [almacen, movimiento] = await Promise.all([
    cargarAlmacen(almacenId),
    movimientoDelDia(pool, almacenId, fecha),
  ]);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="material_vendido_${fecha}.xlsx"`);
  res.send(movimientoExcel(movimiento, { almacenNombre: almacen.nombre, fecha }));
});

router.get('/movimiento/imprimir', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const fecha = req.query.fecha || hoyISO();
  const [almacen, movimiento] = await Promise.all([
    cargarAlmacen(almacenId),
    movimientoDelDia(pool, almacenId, fecha),
  ]);
  res.render('imprimir_movimiento', {
    almacen,
    movimiento,
    fecha,
    papelCss: papelCss(papelEfectivo(req.session.usuario, almacen)),
    hora: horaTexto(),
    fechaTexto: fechaTexto(fecha),
    auto: req.query.auto !== '0',
  });
});

// ============================ TRASLADOS ============================
// Mandar mercancía a otro almacén. No es una venta: no lleva precio.

router.get('/traslados', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const fecha = req.query.fecha || hoyISO();

  const [almacen, destinos, productos, historial] = await Promise.all([
    cargarAlmacen(almacenId),
    pool.query('SELECT id, nombre FROM almacenes WHERE activo = true AND id <> $1 ORDER BY nombre', [almacenId]),
    pool.query(
      `SELECT id, nombre, unidad, existencias, controla_stock
       FROM productos WHERE almacen_id = $1 AND activo = true ORDER BY nombre`,
      [almacenId]
    ),
    listarTraslados(pool, { almacenId, ...filtroDe(req) }),
  ]);
  const llegando = await porRecibir(pool, [almacenId]);

  const proximo = await pool.query('SELECT COALESCE(MAX(numero),0) + 1 AS n FROM traslados WHERE origen_id = $1', [
    almacenId,
  ]);

  res.render('almacen/traslados', {
    filtroT: req.filtroT,
    porRecibir: llegando,
    almacen,
    destinos: destinos.rows,
    productos: productos.rows,
    historial,
    proximoNumero: proximo.rows[0].n,
    fecha,
    hoy: hoyISO(),
    activo: 'traslados',
    mensaje: req.query.ok || null,
    error: req.query.error || null,
  });
});

router.post('/traslados', express.json({ limit: '256kb' }), async (req, res) => {
  try {
    const t = await crearTraslado(pool, {
      origenId: req.session.usuario.almacenId,
      destinoId: req.body.destino_id,
      usuarioId: req.session.usuario.id,
      cuerpo: req.body,
    });
    res.json({ ok: true, id: t.id, numero: t.numero, imprimir: `/almacen/traslados/imprimir/${t.id}` });
  } catch (err) {
    console.error('Error al trasladar:', err);
    res.status(400).json({ ok: false, error: err.message });
  }
});

// Recibir un traslado: el almacén (o su bodega) cuenta lo que llegó y lo confirma.
async function idsPropios(req) {
  const b = await bodegaDe(req.session.usuario.almacenId);
  return [req.session.usuario.almacenId].concat(b ? [b.id] : []);
}

router.get('/traslados/:id(\\d+)/recibir', async (req, res) => {
  const ids = await idsPropios(req);
  const datos = await cargarTraslado(pool, Number(req.params.id), ids);
  if (!datos || !ids.includes(datos.traslado.destino_id)) return res.status(404).render('404');
  res.render('traslado_recibir', {
    ...datos,
    accion: `/almacen/traslados/${req.params.id}/recibir`,
    volver: datos.traslado.destino_id === req.session.usuario.almacenId ? '/almacen/traslados' : '/almacen/bodega/traslados',
    error: req.query.error || null,
    activo: 'traslados',
  });
});

router.post('/traslados/:id(\\d+)/recibir', async (req, res) => {
  const ids = await idsPropios(req);
  const recibidos = {};
  for (const [k, v] of Object.entries(req.body)) if (/^recibido_\d+$/.test(k)) recibidos[k.slice(9)] = v;
  try {
    const r = await recibirTraslado(pool, { trasladoId: Number(req.params.id), almacenIds: ids, recibidos, nota: req.body.nota, usuarioId: req.session.usuario.id });
    const volver = req.body.volver === '/almacen/bodega/traslados' ? '/almacen/bodega/traslados' : '/almacen/traslados';
    res.redirect(volver + '?ok=' + encodeURIComponent(r.faltas.length ? `Traslado ${r.numero} recibido con diferencias: ${r.faltas.join('; ')}.` : `Traslado ${r.numero} recibido completo.`));
  } catch (err) {
    res.redirect(`/almacen/traslados/${req.params.id}/recibir?error=` + encodeURIComponent(err.message));
  }
});

router.post('/traslados/:id/anular', async (req, res) => {
  try {
    await anularTraslado(pool, {
      trasladoId: req.params.id,
      almacenId: req.session.usuario.almacenId,
      usuarioId: req.session.usuario.id,
    });
    res.redirect('/almacen/traslados?ok=' + encodeURIComponent('Traslado anulado; la mercancía volvió a su almacén.'));
  } catch (err) {
    res.redirect('/almacen/traslados?error=' + encodeURIComponent(err.message));
  }
});

router.get('/traslados/imprimir/:id', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const bodega = await bodegaDe(almacenId);
  const datos = await cargarTraslado(pool, req.params.id, bodega ? [almacenId, bodega.id] : almacenId);
  if (!datos) return res.status(404).render('404');

  const almacen = await cargarAlmacen(almacenId);
  res.render('imprimir_traslado', {
    almacen,
    traslado: datos.traslado,
    items: datos.items,
    papelCss: papelCss(papelEfectivo(req.session.usuario, almacen)),
    hora: horaTexto(datos.traslado.creado_en),
    fechaTexto: fechaTexto(datos.traslado.fecha),
    volver: '/almacen/traslados',
    auto: req.query.auto !== '0',
  });
});

// ============================ COLORES ============================
// Cada almacén arma la lista de colores de sus láminas, WPC, UV… según lo que tiene.

router.get('/colores', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const [almacen, lista] = await Promise.all([cargarAlmacen(almacenId), colores.productosConColor(pool, almacenId)]);
  res.render('almacen/colores', {
    almacen,
    lista,
    activo: 'productos',
    mensaje: req.query.ok || null,
    error: req.query.error || null,
  });
});

router.post('/colores/:id(\\d+)', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  try {
    const datos = { almacenId, productoId: Number(req.params.id), color: req.body.color };
    const r = req.body.accion === 'quitar' ? await colores.quitarColor(pool, datos) : await colores.agregarColor(pool, datos);
    if (pideJson(req)) return res.json({ ok: true, colores: r.colores, color: r.color || null });
    res.redirect(`/almacen/colores?ok=` + encodeURIComponent(`Colores de ${r.producto.nombre}: ${r.colores.join(', ') || 'ninguno'}.`) + `#p${req.params.id}`);
  } catch (err) {
    if (pideJson(req)) return res.status(400).json({ ok: false, error: err.message });
    res.redirect('/almacen/colores?error=' + encodeURIComponent(err.message));
  }
});

// ============================ ENTREGAS DE MATERIAL PENDIENTE ============================
// Facturas que quedaron con material por entregar. Cada entrega (total o parcial) queda
// numerada con quién recibió. Solo la administración anula una entrega.

function metodosDelAlmacen(almacen) {
  return (almacen.metodos_pago || 'Efectivo,Transferencia')
    .split(',')
    .map((m) => m.trim())
    .filter((m) => m && !clientes.esCredito(m));
}

router.get('/entregas', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const ver = req.query.ver === 'hechas' ? 'hechas' : 'pendientes';
  const q = String(req.query.q || '').trim().slice(0, 60);
  const [almacen, pendientes, hechas] = await Promise.all([
    cargarAlmacen(almacenId),
    ver === 'pendientes' ? entregas.facturasPendientes(pool, { almacenId, buscar: q }) : [],
    ver === 'hechas' ? entregas.listarEntregas(pool, { almacenIds: [almacenId], limite: 500 }) : [],
  ]);
  res.render('almacen/entregas', {
    almacen,
    ver,
    q,
    pendientes,
    hechas,
    activo: 'entregas',
    mensaje: req.query.ok || null,
    error: req.query.error || null,
  });
});

router.get('/entregas/factura/:id(\\d+)', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const datos = await entregas.cargarFactura(pool, { almacenId, documentoId: req.params.id });
  if (!datos) return res.status(404).render('404');
  res.render('almacen/entrega_factura', {
    almacen: await cargarAlmacen(almacenId),
    ...datos,
    activo: 'entregas',
    error: req.query.error || null,
  });
});

router.post('/entregas/factura/:id(\\d+)', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  try {
    const lineas = Object.keys(req.body)
      .filter((k) => /^item_\d+$/.test(k))
      .map((k) => ({ item_id: Number(k.slice(5)), cantidad: Number(String(req.body[k]).replace(',', '.')) || 0 }));
    const r = await entregas.registrarEntrega(pool, {
      almacenId,
      documentoId: Number(req.params.id),
      lineas,
      recibe: req.body.recibe,
      nota: req.body.nota,
      usuarioId: req.session.usuario.id,
    });
    res.redirect(`/almacen/entregas/${r.id}?nueva=1`);
  } catch (err) {
    res.redirect(`/almacen/entregas/factura/${req.params.id}?error=` + encodeURIComponent(err.message));
  }
});

router.get('/entregas/:id(\\d+)', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const datos = await entregas.cargarEntrega(pool, { entregaId: req.params.id, almacenIds: [almacenId] });
  if (!datos) return res.status(404).render('404');
  res.render('almacen/entrega', {
    almacen: await cargarAlmacen(almacenId),
    ...datos,
    hora: horaTexto(datos.entrega.creado_en),
    fecha: fechaTexto(kardex.iso(datos.entrega.creado_en)),
    nueva: req.query.nueva === '1',
    activo: 'entregas',
  });
});

// ============================ CLIENTES Y CRÉDITO ============================
// El almacén crea clientes, pide crédito y recibe abonos. Solo un administrador autoriza
// el crédito (desde Clientes en administración).

router.get('/clientes/buscar', async (req, res) => {
  const lista = await clientes.buscar(pool, { q: req.query.q, limite: 10 });
  res.json(lista.map(fichaCliente));
});

router.get('/clientes', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const q = String(req.query.q || '').trim().slice(0, 60);
  const filtro = ['deben', 'credito'].includes(req.query.filtro) ? req.query.filtro : '';
  const [almacen, lista] = await Promise.all([
    cargarAlmacen(almacenId),
    q || filtro ? clientes.listar(pool, { q, filtro }) : clientes.listar(pool, { filtro: 'deben' }),
  ]);
  res.render('almacen/clientes', {
    almacen,
    lista: lista.slice(0, 300),
    q,
    filtro: q || filtro ? filtro : 'deben',
    activo: 'clientes',
    mensaje: req.query.ok || null,
    error: req.query.error || null,
  });
});

router.post('/clientes', async (req, res) => {
  try {
    const id = await clientes.crear(pool, {
      ...req.body,
      almacenId: req.session.usuario.almacenId,
      usuarioId: req.session.usuario.id,
    });
    if (pideJson(req)) return res.json({ ok: true, cliente: fichaCliente(await clientes.cargar(pool, id)) });
    res.redirect(`/almacen/clientes/${id}?ok=` + encodeURIComponent('Cliente creado.'));
  } catch (err) {
    if (pideJson(req)) return res.status(400).json({ ok: false, error: err.message });
    res.redirect('/almacen/clientes?error=' + encodeURIComponent(err.message));
  }
});

router.get('/clientes/:id(\\d+)', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const [almacen, cuenta] = await Promise.all([cargarAlmacen(almacenId), clientes.estadoDeCuenta(pool, req.params.id)]);
  if (!cuenta) return res.status(404).render('404');
  res.render('almacen/cliente', {
    almacen,
    ...cuenta,
    metodos: metodosDelAlmacen(almacen),
    hoy: hoyISO(),
    activo: 'clientes',
    mensaje: req.query.ok || null,
    error: req.query.error || null,
  });
});

router.post('/clientes/:id(\\d+)/editar', async (req, res) => {
  const volver = `/almacen/clientes/${req.params.id}`;
  try {
    await clientes.editar(pool, Number(req.params.id), req.body);
    res.redirect(volver + '?ok=' + encodeURIComponent('Datos del cliente guardados.'));
  } catch (err) {
    res.redirect(volver + '?error=' + encodeURIComponent(err.message));
  }
});

router.post('/clientes/:id(\\d+)/solicitar', async (req, res) => {
  const volver = `/almacen/clientes/${req.params.id}`;
  try {
    await clientes.solicitarCredito(pool, {
      clienteId: Number(req.params.id),
      cupo: req.body.cupo,
      nota: req.body.nota,
      usuarioId: req.session.usuario.id,
    });
    res.redirect(volver + '?ok=' + encodeURIComponent('Solicitud enviada. Un administrador debe autorizar el crédito antes de venderle a crédito.'));
  } catch (err) {
    res.redirect(volver + '?error=' + encodeURIComponent(err.message));
  }
});

router.post('/clientes/:id(\\d+)/abonos', async (req, res) => {
  const volver = `/almacen/clientes/${req.params.id}`;
  try {
    const almacen = await cargarAlmacen(req.session.usuario.almacenId);
    if (!metodosDelAlmacen(almacen).includes(String(req.body.metodo || ''))) throw new Error('Escoge cómo pagó el abono.');
    const r = await clientes.registrarAbono(pool, {
      clienteId: Number(req.params.id),
      almacenId: almacen.id,
      valor: req.body.valor,
      metodo: req.body.metodo,
      nota: req.body.nota,
      fecha: hoyISO(),
      usuarioId: req.session.usuario.id,
    });
    res.redirect(`/almacen/abonos/${r.id}?nuevo=1`);
  } catch (err) {
    res.redirect(volver + '?error=' + encodeURIComponent(err.message));
  }
});

router.get('/abonos/:id(\\d+)', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const abono = await clientes.cargarAbono(pool, { abonoId: req.params.id, almacenIds: [almacenId] });
  if (!abono) return res.status(404).render('404');
  const c = await clientes.cargar(pool, abono.cliente_id);
  res.render('almacen/abono', {
    almacen: await cargarAlmacen(almacenId),
    abono,
    saldo: c.saldo,
    hora: horaTexto(abono.creado_en),
    fecha: fechaTexto(abono.fecha),
    nuevo: req.query.nuevo === '1',
    activo: 'clientes',
  });
});

// ============================ SALIDAS (ENTREGA DE FACTURAS) ============================
// Mercancía de una factura que se cobró antes y hoy se entrega. La factura de referencia
// (número y fecha) se escribe a mano y es obligatoria. El almacén no puede anular: si se
// equivocó, lo anula la jefa, el administrador o inventario.

router.get('/salidas', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const hoy = hoyISO();
  const desde = new Date(Date.parse(hoy + 'T12:00:00Z') - 90 * 86400000).toISOString().slice(0, 10);
  const [almacen, productos, historial] = await Promise.all([
    cargarAlmacen(almacenId),
    pool.query(
      `SELECT id, nombre, unidad, existencias::float8 AS existencias
         FROM productos WHERE almacen_id = $1 AND activo = true AND controla_stock = true ORDER BY nombre`,
      [almacenId]
    ),
    kardex.listarDocumentos(pool, { almacenIds: [almacenId], desde, hasta: hoy, tipo: 'salida' }),
  ]);
  res.render('almacen/salidas', {
    almacen,
    productos: productos.rows,
    historial,
    hoy,
    textoFactura: kardex.textoFactura,
    activo: 'salidas',
    mensaje: req.query.ok || null,
    error: req.query.error || null,
  });
});

router.post('/salidas', express.json({ limit: '256kb' }), async (req, res) => {
  try {
    const r = await kardex.registrarMovimiento(pool, {
      almacenId: req.session.usuario.almacenId,
      tipo: 'salida',
      motivo: kardex.MOTIVO_ENTREGA,
      nota: req.body.nota,
      lineas: req.body.lineas,
      usuarioId: req.session.usuario.id,
      factura: req.body.factura,
      confirmado: req.body.confirmado === true,
    });
    res.json({ ok: true, id: r.id, numero: r.numero, ver: `/almacen/salidas/${r.id}?nueva=1` });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message, aviso: Boolean(err.aviso) });
  }
});

router.get('/salidas/:id(\\d+)', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const datos = await kardex.cargarDocumento(pool, { docId: req.params.id, almacenIds: [almacenId] });
  if (!datos || datos.doc.tipo !== 'salida') return res.status(404).render('404');
  const almacen = await cargarAlmacen(almacenId);
  res.render('almacen/salida', {
    almacen,
    ...datos,
    textoFactura: kardex.textoFactura,
    hora: horaTexto(datos.doc.creado_en),
    fecha: fechaTexto(kardex.iso(datos.doc.creado_en)),
    nueva: req.query.nueva === '1',
    activo: 'salidas',
  });
});

// ============================ DATOS DEL ALMACÉN ============================

router.get('/datos', async (req, res) => {
  const almacen = await cargarAlmacen(req.session.usuario.almacenId);
  res.render('almacen/datos', { almacen, activo: 'datos', mensaje: req.query.ok || null });
});

router.post('/datos', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const { encabezado, direccion, nit, telefono, nota, metodos_pago, iva_por_defecto } = req.body;
  await pool.query(
    `UPDATE almacenes SET encabezado = $1, direccion = $2, nit = $3, telefono = $4, nota = $5,
            metodos_pago = $6, iva_por_defecto = $7
     WHERE id = $8`,
    [
      (encabezado || '').trim(),
      (direccion || '').trim(),
      (nit || '').trim(),
      (telefono || '').trim(),
      (nota || '').trim(),
      (metodos_pago || 'Efectivo,Transferencia').trim(),
      iva_por_defecto !== undefined,
      almacenId,
    ]
  );
  res.redirect('/almacen/datos?ok=' + encodeURIComponent('Datos guardados.'));
});

// ============================ IMPRESIÓN ============================

router.get('/imprimir/:id', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const datos = await cargarImpresion(almacenId, req.params.id);
  if (!datos) return res.status(404).render('404');

  const { doc, items, pagos } = datos;
  const almacen = {
    nombre: doc.almacen_nombre,
    encabezado: doc.encabezado,
    direccion: doc.direccion,
    nit: doc.nit,
    telefono: doc.telefono,
    nota: doc.nota,
    papel: doc.papel,
  };
  // Cada caja puede tener su propia impresora y su propio papel.
  const papel = papelEfectivo(req.session.usuario, almacen);

  res.render('imprimir', {
    almacen,
    doc,
    items,
    pagos,
    papel,
    papelNombre: NOMBRES_PAPEL[papel] || papel,
    densidad: densidadFactura(items.length),
    altoMaximo: ALTO_MAXIMO[papel] || ALTO_MAXIMO.carta,
    papelCss: papelCss(papel),
    hora: horaTexto(doc.creado_en),
    fechaTexto: fechaTexto(doc.fecha),
    volver: doc.tipo === 'factura' ? '/almacen' : '/almacen/cotizar',
    auto: req.query.auto !== '0',
  });
});

router.get('/caja/imprimir', async (req, res) => {
  const almacenId = req.session.usuario.almacenId;
  const fecha = req.query.fecha || hoyISO();
  const [almacen, resumen, arqueo] = await Promise.all([
    cargarAlmacen(almacenId),
    resumenCaja(almacenId, fecha),
    leerArqueo(pool, { almacenId, fecha, usuarioId: req.session.usuario.id }),
  ]);
  const papel = papelEfectivo(req.session.usuario, almacen);
  res.render('imprimir_cierre', {
    almacen,
    resumen,
    arqueo,
    fecha,
    papel,
    // En media carta y carta el cierre también tiene que caber en UNA hoja.
    altoMaximo: ALTO_MAXIMO[papel] || 0,
    papelCss: papelCss(papel),
    hora: horaTexto(),
    fechaTexto: fechaTexto(fecha),
    auto: req.query.auto !== '0',
  });
});

async function cargarImpresion(almacenId, documentoId) {
  const { rows } = await pool.query(
    `SELECT d.*, a.nombre AS almacen_nombre, a.encabezado, a.direccion, a.nit, a.telefono, a.nota, a.papel,
            u.nombre AS vendedor, cl.documento AS cliente_documento, cl.telefono AS cliente_telefono
     FROM documentos d
     JOIN almacenes a ON a.id = d.almacen_id
     LEFT JOIN usuarios u ON u.id = d.registrado_por
     LEFT JOIN clientes cl ON cl.id = d.cliente_id
     WHERE d.id = $1 AND d.almacen_id = $2`,
    [documentoId, almacenId]
  );
  if (rows.length === 0) return null;

  const [items, pagos] = await Promise.all([
    pool.query('SELECT * FROM documento_items WHERE documento_id = $1 ORDER BY id', [documentoId]),
    pool.query('SELECT * FROM documento_pagos WHERE documento_id = $1 ORDER BY id', [documentoId]),
  ]);

  return { doc: rows[0], items: items.rows, pagos: pagos.rows };
}

module.exports = router;
module.exports.cargarImpresion = cargarImpresion;
