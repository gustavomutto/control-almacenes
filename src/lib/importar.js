// Lectura de inventario desde Excel (.xlsx, .xls) o CSV.
const XLSX = require('xlsx');
const { claveNombre, limpiarNombre } = require('./productos');

// Nombres de columna aceptados (sin tildes ni mayúsculas) para cada campo.
const COLUMNAS = {
  nombre: ['nombre', 'producto', 'descripcion', 'articulo', 'item'],
  unidad: ['unidad', 'medida', 'und'],
  precio_venta: ['precio venta', 'precio de venta', 'precio', 'venta', 'pvp'],
  precio_costo: ['precio costo', 'precio de costo', 'costo', 'compra', 'precio compra'],
  existencias: ['existencias', 'cantidad', 'stock', 'inventario', 'saldo'],
  controla_stock: ['controla stock', 'maneja stock', 'descuenta inventario'],
};

function normalizar(texto) {
  return String(texto || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // quita tildes
    .replace(/[_\-.]+/g, ' ') // "precio_venta" y "precio-venta" cuentan como "precio venta"
    .replace(/\s+/g, ' ')
    .trim();
}

// Convierte a número lo que venga: 27000, "27.000", "$ 27.000", "27,5", "1.234,56".
function aNumero(valor) {
  if (valor === null || valor === undefined || valor === '') return 0;
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : 0;

  let s = String(valor).replace(/[^\d.,-]/g, '').trim();
  if (!s) return 0;

  const tienePunto = s.includes('.');
  const tieneComa = s.includes(',');

  if (tienePunto && tieneComa) {
    // El separador decimal es el que aparece de último: "1.234,56" o "1,234.56"
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
    else s = s.replace(/,/g, '');
  } else if (tieneComa) {
    // "27,5" es decimal; "1,234" con 3 dígitos después es separador de miles.
    const partes = s.split(',');
    s = partes.length === 2 && partes[1].length === 3 ? s.replace(/,/g, '') : s.replace(',', '.');
  } else if (tienePunto) {
    // "27.000" son miles; "27.5" es decimal.
    const partes = s.split('.');
    if (partes.length > 2) s = s.replace(/\./g, '');
    else if (partes[1] && partes[1].length === 3) s = s.replace(/\./g, '');
  }

  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function aBooleano(valor, porDefecto = true) {
  if (valor === null || valor === undefined || valor === '') return porDefecto;
  const s = normalizar(valor);
  if (['no', 'n', 'false', '0', 'nel'].includes(s)) return false;
  if (['si', 's', 'sí', 'true', '1', 'x'].includes(s)) return true;
  return porDefecto;
}

// Devuelve {campo: nombreDeColumnaEnElArchivo} mirando los encabezados.
function mapearColumnas(encabezados) {
  const mapa = {};
  for (const [campo, alias] of Object.entries(COLUMNAS)) {
    const encontrado = encabezados.find((h) => alias.includes(normalizar(h)));
    if (encontrado) mapa[campo] = encontrado;
  }
  return mapa;
}

/**
 * Lee el archivo y devuelve { filas, errores, columnasDetectadas }.
 * Cada fila: { nombre, unidad, precio_venta, precio_costo, existencias, controla_stock }
 */
function leerInventario(buffer) {
  const libro = XLSX.read(buffer, { type: 'buffer', cellDates: false });
  const hoja = libro.Sheets[libro.SheetNames[0]];
  if (!hoja) return { filas: [], errores: ['El archivo no tiene ninguna hoja con datos.'], columnasDetectadas: {} };

  const crudas = XLSX.utils.sheet_to_json(hoja, { defval: '', raw: true });
  if (crudas.length === 0) {
    return { filas: [], errores: ['El archivo está vacío o no tiene encabezados en la primera fila.'], columnasDetectadas: {} };
  }

  const encabezados = Object.keys(crudas[0]);
  const mapa = mapearColumnas(encabezados);

  if (!mapa.nombre) {
    return {
      filas: [],
      errores: [
        `No encontré la columna del nombre del producto. Los encabezados del archivo son: ${encabezados.join(', ')}. ` +
          'Debe haber una columna llamada "nombre" o "producto".',
      ],
      columnasDetectadas: mapa,
    };
  }

  const filas = [];
  const errores = [];
  const vistos = new Set();

  crudas.forEach((fila, i) => {
    const numeroFila = i + 2; // +1 por el encabezado, +1 porque Excel empieza en 1
    const nombre = String(fila[mapa.nombre] ?? '').trim();
    if (!nombre) return; // fila en blanco: se ignora en silencio

    // «TUBO 1/2» y «tubo  1/2» son el mismo producto (sin mayúsculas, tildes ni espacios de sobra).
    const clave = claveNombre(nombre);
    if (vistos.has(clave)) {
      errores.push(`Fila ${numeroFila}: "${nombre}" está repetido en el archivo; se toma el último.`);
    }
    vistos.add(clave);

    const precioVenta = mapa.precio_venta ? aNumero(fila[mapa.precio_venta]) : 0;
    const precioCosto = mapa.precio_costo ? aNumero(fila[mapa.precio_costo]) : 0;

    if (precioVenta < 0 || precioCosto < 0) {
      errores.push(`Fila ${numeroFila}: "${nombre}" tiene un precio negativo; se deja en 0.`);
    }

    filas.push({
      fila: numeroFila,
      nombre: limpiarNombre(nombre),
      unidad: mapa.unidad ? String(fila[mapa.unidad] || '').trim().slice(0, 30) || 'unidad' : 'unidad',
      precio_venta: Math.max(0, precioVenta),
      precio_costo: Math.max(0, precioCosto),
      existencias: mapa.existencias ? aNumero(fila[mapa.existencias]) : 0,
      controla_stock: mapa.controla_stock ? aBooleano(fila[mapa.controla_stock]) : true,
    });
  });

  // Si el nombre se repite, gana la última aparición.
  const porNombre = new Map();
  for (const f of filas) porNombre.set(claveNombre(f.nombre), f);

  return { filas: [...porNombre.values()], errores, columnasDetectadas: mapa };
}

// Archivo de ejemplo para que el usuario sepa qué columnas poner.
function plantillaExcel() {
  const datos = [
    { nombre: 'LAMINA PVC IMP', unidad: 'unidad', precio_venta: 27000, precio_costo: 18000, existencias: 50 },
    { nombre: 'CORNISA', unidad: 'unidad', precio_venta: 8000, precio_costo: 5000, existencias: 30 },
    { nombre: 'TORNILLO LAMINA', unidad: 'unidad', precio_venta: 150, precio_costo: 90, existencias: 1000 },
  ];
  const hoja = XLSX.utils.json_to_sheet(datos);
  hoja['!cols'] = [{ wch: 30 }, { wch: 12 }, { wch: 14 }, { wch: 14 }, { wch: 13 }];
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja, 'Inventario');
  return XLSX.write(libro, { type: 'buffer', bookType: 'xlsx' });
}

// Exporta el inventario que ya existe, con los mismos encabezados que luego se vuelven a leer:
// se descarga, se llena en Excel y se sube otra vez. Para el personal del almacén NO va el costo.
function inventarioExcel(productos, { conCosto = false } = {}) {
  const datos = productos.map((p) => {
    const fila = {
      nombre: p.nombre,
      unidad: p.unidad,
      precio_venta: Number(p.precio_venta),
    };
    if (conCosto) fila.precio_costo = Number(p.precio_costo);
    // Lo vendido por entregar sigue en el almacén: el Excel trae lo FÍSICO, que es lo que se cuenta.
    fila.existencias = Number(p.existencias) + Number(p.por_entregar || 0);
    fila.controla_stock = p.controla_stock ? 'si' : 'no';
    return fila;
  });

  // Si el almacén todavía no tiene nada, se baja una fila de ejemplo para que se vea el formato.
  if (datos.length === 0) {
    const ejemplo = { nombre: 'LAMINA PVC IMP', unidad: 'unidad', precio_venta: 27000 };
    if (conCosto) ejemplo.precio_costo = 18000;
    ejemplo.existencias = 50;
    ejemplo.controla_stock = 'si';
    datos.push(ejemplo);
  }

  const hoja = XLSX.utils.json_to_sheet(datos);
  hoja['!cols'] = [{ wch: 36 }, { wch: 12 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 14 }];
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja, 'Inventario');
  return XLSX.write(libro, { type: 'buffer', bookType: 'xlsx' });
}

// Cuánto vale la mercancía de una bodega, para guardarlo o mandarlo por correo.
function valorizacionExcel(valor, { nombre, porcentaje }) {
  const datos = valor.lineas.map((l) => ({
    producto: l.nombre,
    unidad: l.unidad,
    existencias: l.existencias,
    precio_costo: l.precio_costo,
    valor_a_costo: Math.round(l.valor_costo),
    [`valor_mas_${porcentaje}`]: Math.round(l.valor_con_margen),
  }));

  datos.push({});
  datos.push({
    producto: `TOTAL ${nombre}`,
    unidad: '',
    existencias: valor.totales.unidades,
    precio_costo: '',
    valor_a_costo: Math.round(valor.totales.costo),
    [`valor_mas_${porcentaje}`]: Math.round(valor.totales.conMargen),
  });

  const hoja = XLSX.utils.json_to_sheet(datos);
  hoja['!cols'] = [{ wch: 36 }, { wch: 10 }, { wch: 13 }, { wch: 14 }, { wch: 16 }, { wch: 18 }];
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja, 'Valorización');
  return XLSX.write(libro, { type: 'buffer', bookType: 'xlsx' });
}

// Las cajas de todos los almacenes, como las ve administración, para guardarlas o imprimirlas.
function cajasExcel(resumen, { desde, hasta }) {
  const titulo = desde === hasta ? desde : `${desde} a ${hasta}`;
  const linea = (quien, c, esTotal) => ({
    almacen: quien.almacen,
    caja: quien.caja,
    facturas: c.facturas,
    venta: Math.round(c.venta),
    efectivo: Math.round(c.efectivo),
    transferencia: Math.round(c.transferencia),
    otros: Math.round(c.otros),
    gastos: Math.round(c.gastos),
    efectivo_a_entregar: Math.round(c.entregar),
    contado: c.arqueos ? Math.round(c.contado) : '',
    diferencia: c.arqueos ? Math.round(c.diferencia) : '',
    _total: esTotal || false,
  });

  const datos = [];
  // Cada región por aparte, con su total: lo de Santa Marta con Santa Marta, lo de Valledupar con Valledupar.
  const regiones = resumen.regiones || [{ nombre: '', filas: resumen.filas, total: resumen.totales }];
  for (const r of regiones) {
    if (!r.filas.some((f) => f.cajas.length > 0)) continue;
    if (r.nombre) datos.push({ almacen: `REGIÓN ${r.nombre.toUpperCase()}` });
    for (const f of r.filas) {
      if (f.cajas.length === 0) continue; // los almacenes que no movieron caja no ensucian la hoja
      datos.push(linea({ almacen: f.almacen.nombre, caja: 'TODO EL ALMACÉN' }, f.total, true));
      for (const c of f.cajas) {
        const quien = c.nombre + (c.usuario ? ` (${c.usuario})` : '') + (c.ajena ? ' — administración' : '');
        datos.push(linea({ almacen: '', caja: quien }, c));
      }
    }
    if (r.nombre && regiones.length > 1) datos.push(linea({ almacen: `TOTAL ${r.nombre.toUpperCase()}`, caja: '' }, r.total, true));
    datos.push({});
  }
  datos.push(linea({ almacen: `TOTAL ${regiones.length === 1 && regiones[0].nombre ? regiones[0].nombre.toUpperCase() + ' ' : ''}${titulo}`, caja: '' }, resumen.totales, true));

  const hoja = XLSX.utils.json_to_sheet(datos.map(({ _total, ...resto }) => resto));
  hoja['!cols'] = [
    { wch: 24 },
    { wch: 26 },
    { wch: 10 },
    { wch: 14 },
    { wch: 14 },
    { wch: 15 },
    { wch: 12 },
    { wch: 12 },
    { wch: 20 },
    { wch: 14 },
    { wch: 12 },
  ];
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, hoja, 'Cajas');
  return XLSX.write(libro, { type: 'buffer', bookType: 'xlsx' });
}

module.exports = {
  leerInventario,
  plantillaExcel,
  inventarioExcel,
  valorizacionExcel,
  cajasExcel,
  aNumero,
  aBooleano,
};
