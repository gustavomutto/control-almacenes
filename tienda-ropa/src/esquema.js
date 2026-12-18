'use strict';
// Tablas de la base. Cada versión nueva agrega su paso al final de MIGRACIONES;
// nunca se cambia un paso que ya salió, para no dañar las bases que ya existen.

const MIGRACIONES = [
  // 1: versión inicial
  `
  CREATE TABLE config (
    clave TEXT PRIMARY KEY,
    valor TEXT
  );

  CREATE TABLE usuarios (
    id INTEGER PRIMARY KEY,
    nombre TEXT NOT NULL,
    usuario TEXT NOT NULL UNIQUE COLLATE NOCASE,
    pin_hash TEXT NOT NULL,
    rol TEXT NOT NULL CHECK (rol IN ('admin','vendedor')),
    activo INTEGER NOT NULL DEFAULT 1,
    creado TEXT NOT NULL
  );

  CREATE TABLE categorias (
    id INTEGER PRIMARY KEY,
    nombre TEXT NOT NULL UNIQUE COLLATE NOCASE,
    orden INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE productos (
    id INTEGER PRIMARY KEY,
    referencia TEXT,
    nombre TEXT NOT NULL,
    categoria_id INTEGER REFERENCES categorias(id) ON DELETE SET NULL,
    marca TEXT NOT NULL DEFAULT '',
    descripcion TEXT NOT NULL DEFAULT '',
    precio REAL NOT NULL DEFAULT 0,
    costo REAL NOT NULL DEFAULT 0,
    imagen TEXT,
    stock_minimo INTEGER NOT NULL DEFAULT 0,
    activo INTEGER NOT NULL DEFAULT 1,
    creado TEXT NOT NULL,
    actualizado TEXT NOT NULL
  );
  CREATE UNIQUE INDEX productos_referencia ON productos(referencia COLLATE NOCASE)
    WHERE referencia IS NOT NULL AND referencia <> '';

  -- Cada producto tiene al menos una variante (talla y color). Las existencias viven aquí.
  CREATE TABLE variantes (
    id INTEGER PRIMARY KEY,
    producto_id INTEGER NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
    talla TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '',
    codigo TEXT,
    stock INTEGER NOT NULL DEFAULT 0,
    precio REAL,
    imagen TEXT,
    activo INTEGER NOT NULL DEFAULT 1
  );
  CREATE UNIQUE INDEX variantes_codigo ON variantes(codigo) WHERE codigo IS NOT NULL AND codigo <> '';
  CREATE UNIQUE INDEX variantes_combinacion ON variantes(producto_id, talla COLLATE NOCASE, color COLLATE NOCASE);

  CREATE TABLE clientes (
    id INTEGER PRIMARY KEY,
    documento TEXT NOT NULL DEFAULT '',
    nombre TEXT NOT NULL,
    telefono TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    direccion TEXT NOT NULL DEFAULT '',
    nota TEXT NOT NULL DEFAULT '',
    creado TEXT NOT NULL
  );

  CREATE TABLE cajas (
    id INTEGER PRIMARY KEY,
    apertura TEXT NOT NULL,
    base REAL NOT NULL DEFAULT 0,
    usuario_apertura INTEGER REFERENCES usuarios(id),
    cierre TEXT,
    usuario_cierre INTEGER REFERENCES usuarios(id),
    efectivo_esperado REAL,
    efectivo_contado REAL,
    diferencia REAL,
    conteo TEXT,
    nota TEXT NOT NULL DEFAULT '',
    estado TEXT NOT NULL DEFAULT 'abierta' CHECK (estado IN ('abierta','cerrada'))
  );

  CREATE TABLE caja_movimientos (
    id INTEGER PRIMARY KEY,
    caja_id INTEGER NOT NULL REFERENCES cajas(id),
    fecha TEXT NOT NULL,
    tipo TEXT NOT NULL CHECK (tipo IN ('gasto','ingreso','retiro')),
    concepto TEXT NOT NULL,
    valor REAL NOT NULL,
    usuario_id INTEGER REFERENCES usuarios(id)
  );

  CREATE TABLE ventas (
    id INTEGER PRIMARY KEY,
    numero INTEGER NOT NULL UNIQUE,
    prefijo TEXT NOT NULL DEFAULT '',
    fecha TEXT NOT NULL,
    caja_id INTEGER REFERENCES cajas(id),
    usuario_id INTEGER REFERENCES usuarios(id),
    cliente_id INTEGER REFERENCES clientes(id) ON DELETE SET NULL,
    cliente_nombre TEXT NOT NULL DEFAULT '',
    cliente_documento TEXT NOT NULL DEFAULT '',
    cliente_telefono TEXT NOT NULL DEFAULT '',
    subtotal REAL NOT NULL,
    descuento REAL NOT NULL DEFAULT 0,
    base_iva REAL NOT NULL DEFAULT 0,
    iva REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL,
    costo_total REAL NOT NULL DEFAULT 0,
    recibido REAL NOT NULL DEFAULT 0,
    cambio REAL NOT NULL DEFAULT 0,
    nota TEXT NOT NULL DEFAULT '',
    estado TEXT NOT NULL DEFAULT 'activa' CHECK (estado IN ('activa','anulada')),
    anulada_fecha TEXT,
    anulada_motivo TEXT,
    anulada_por INTEGER REFERENCES usuarios(id)
  );
  CREATE INDEX ventas_fecha ON ventas(fecha);

  -- Cada línea guarda su propia copia de nombre, talla, precio, costo y foto:
  -- lo que se cambie después en el catálogo no altera una factura ya hecha.
  CREATE TABLE venta_items (
    id INTEGER PRIMARY KEY,
    venta_id INTEGER NOT NULL REFERENCES ventas(id) ON DELETE CASCADE,
    variante_id INTEGER REFERENCES variantes(id) ON DELETE SET NULL,
    producto_id INTEGER REFERENCES productos(id) ON DELETE SET NULL,
    descripcion TEXT NOT NULL,
    referencia TEXT NOT NULL DEFAULT '',
    talla TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '',
    imagen TEXT,
    cantidad INTEGER NOT NULL,
    precio REAL NOT NULL,
    descuento REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL,
    costo REAL NOT NULL DEFAULT 0,
    devuelto INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE venta_pagos (
    id INTEGER PRIMARY KEY,
    venta_id INTEGER NOT NULL REFERENCES ventas(id) ON DELETE CASCADE,
    forma TEXT NOT NULL,
    valor REAL NOT NULL
  );

  CREATE TABLE devoluciones (
    id INTEGER PRIMARY KEY,
    venta_id INTEGER NOT NULL REFERENCES ventas(id),
    fecha TEXT NOT NULL,
    caja_id INTEGER REFERENCES cajas(id),
    usuario_id INTEGER REFERENCES usuarios(id),
    forma TEXT NOT NULL,
    valor REAL NOT NULL,
    costo REAL NOT NULL DEFAULT 0,
    motivo TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE devolucion_items (
    id INTEGER PRIMARY KEY,
    devolucion_id INTEGER NOT NULL REFERENCES devoluciones(id) ON DELETE CASCADE,
    venta_item_id INTEGER NOT NULL REFERENCES venta_items(id),
    cantidad INTEGER NOT NULL,
    valor REAL NOT NULL
  );

  -- Kardex: todo cambio de existencias deja su movimiento con el saldo resultante.
  CREATE TABLE movimientos (
    id INTEGER PRIMARY KEY,
    fecha TEXT NOT NULL,
    variante_id INTEGER NOT NULL REFERENCES variantes(id) ON DELETE CASCADE,
    tipo TEXT NOT NULL,
    cantidad INTEGER NOT NULL,
    saldo INTEGER NOT NULL,
    costo REAL,
    referencia TEXT NOT NULL DEFAULT '',
    nota TEXT NOT NULL DEFAULT '',
    usuario_id INTEGER REFERENCES usuarios(id)
  );
  CREATE INDEX movimientos_fecha ON movimientos(fecha);
  CREATE INDEX movimientos_variante ON movimientos(variante_id);
  `,
];

const CONFIG_INICIAL = {
  tienda_nombre: 'Mi Tienda de Ropa',
  tienda_nit: '',
  tienda_direccion: '',
  tienda_ciudad: '',
  tienda_telefono: '',
  tienda_email: '',
  tienda_logo: '',
  factura_prefijo: 'FV',
  factura_consecutivo: '1',
  factura_pie: '¡Gracias por su compra! Cambios dentro de los 30 días siguientes, con la factura y la prenda sin usar.',
  factura_formato: 'ticket',
  factura_fotos: '1',
  iva_porcentaje: '19',
  iva_incluido: '1',
  formas_pago: JSON.stringify(['Efectivo', 'Tarjeta débito', 'Tarjeta crédito', 'Transferencia', 'Nequi', 'Daviplata']),
  tallas: JSON.stringify(['XS', 'S', 'M', 'L', 'XL', 'XXL', '6', '8', '10', '12', '14', '16', '28', '30', '32', '34', '36', '38', 'Única']),
  colores: JSON.stringify(['Negro', 'Blanco', 'Azul', 'Rojo', 'Verde', 'Gris', 'Beige', 'Rosado', 'Café', 'Amarillo']),
  vendedor_cambia_precio: '1',
  vendedor_descuento: '1',
  vender_sin_stock: '0',
  letra: '1',
};

const CATEGORIAS_INICIALES = ['Camisas', 'Camisetas', 'Blusas', 'Pantalones', 'Jeans', 'Vestidos', 'Faldas',
  'Chaquetas', 'Ropa interior', 'Calzado', 'Bolsos', 'Accesorios', 'Bisutería', 'Gorras'];

function migrar(base) {
  const version = base.valor('PRAGMA user_version') || 0;
  for (let v = version; v < MIGRACIONES.length; v++) {
    base.transaccion(() => {
      base.db.exec(MIGRACIONES[v]);
      base.db.exec(`PRAGMA user_version = ${v + 1}`);
      if (v === 0) {
        for (const [clave, valor] of Object.entries(CONFIG_INICIAL)) {
          base.run('INSERT INTO config (clave, valor) VALUES (?, ?)', [clave, valor]);
        }
        CATEGORIAS_INICIALES.forEach((nombre, i) => {
          base.run('INSERT INTO categorias (nombre, orden) VALUES (?, ?)', [nombre, i]);
        });
      }
    });
  }
  // Claves de configuración agregadas en versiones posteriores.
  base.transaccion(() => {
    for (const [clave, valor] of Object.entries(CONFIG_INICIAL)) {
      base.run('INSERT OR IGNORE INTO config (clave, valor) VALUES (?, ?)', [clave, valor]);
    }
  });
}

module.exports = { migrar, CONFIG_INICIAL };
