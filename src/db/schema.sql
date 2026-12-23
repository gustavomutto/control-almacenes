-- Esquema: control de materiales, ventas, gastos y rentabilidad por almacén

-- Región: agrupa varios almacenes (ej: Valledupar). Un almacén pertenece a una región (opcional).
CREATE TABLE IF NOT EXISTS regiones (
  id SERIAL PRIMARY KEY,
  nombre TEXT NOT NULL UNIQUE,
  activo BOOLEAN NOT NULL DEFAULT true,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS almacenes (
  id SERIAL PRIMARY KEY,
  nombre TEXT NOT NULL UNIQUE,
  activo BOOLEAN NOT NULL DEFAULT true,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Si la tabla almacenes ya existía de antes (instalaciones previas), le agregamos la columna.
ALTER TABLE almacenes ADD COLUMN IF NOT EXISTS region_id INTEGER REFERENCES regiones(id);

-- Datos que salen impresos en facturas/cotizaciones de cada almacén, y formato de papel.
-- papel: 'carta' (hoja carta), '80mm' o '58mm' (ticket POS térmico).
ALTER TABLE almacenes ADD COLUMN IF NOT EXISTS encabezado TEXT NOT NULL DEFAULT '';
ALTER TABLE almacenes ADD COLUMN IF NOT EXISTS direccion TEXT NOT NULL DEFAULT '';
ALTER TABLE almacenes ADD COLUMN IF NOT EXISTS nit TEXT NOT NULL DEFAULT '';
ALTER TABLE almacenes ADD COLUMN IF NOT EXISTS telefono TEXT NOT NULL DEFAULT '';
ALTER TABLE almacenes ADD COLUMN IF NOT EXISTS nota TEXT NOT NULL DEFAULT '';
ALTER TABLE almacenes ADD COLUMN IF NOT EXISTS papel TEXT NOT NULL DEFAULT 'carta';
ALTER TABLE almacenes ADD COLUMN IF NOT EXISTS metodos_pago TEXT NOT NULL DEFAULT 'Efectivo,Transferencia';
ALTER TABLE almacenes ADD COLUMN IF NOT EXISTS iva_por_defecto BOOLEAN NOT NULL DEFAULT false;

-- Una bodega es un almacén que NO vende: solo guarda mercancía y la despacha a los demás.
-- `bodega_de` la enlaza con el almacén que la maneja (PVElectricos, por ejemplo): el usuario
-- de ese almacén entra a su bodega desde su propia sesión.
-- `margen_valoracion` es el porcentaje con el que se valora la mercancía además del costo.
ALTER TABLE almacenes ADD COLUMN IF NOT EXISTS es_bodega BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE almacenes ADD COLUMN IF NOT EXISTS bodega_de INTEGER REFERENCES almacenes(id) ON DELETE SET NULL;
ALTER TABLE almacenes ADD COLUMN IF NOT EXISTS margen_valoracion NUMERIC(6,2) NOT NULL DEFAULT 10;
CREATE INDEX IF NOT EXISTS idx_almacenes_bodega_de ON almacenes (bodega_de);

-- rol: 'almacen' (personal de un almacén, solo ve/edita el suyo)
--      'jefa'    (ve el consolidado de todos los almacenes, solo lectura)
--      'admin'   (como jefa, y además puede crear almacenes/usuarios)
CREATE TABLE IF NOT EXISTS usuarios (
  id SERIAL PRIMARY KEY,
  almacen_id INTEGER REFERENCES almacenes(id) ON DELETE CASCADE,
  usuario TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  nombre TEXT NOT NULL,
  rol TEXT NOT NULL CHECK (rol IN ('almacen','jefa','admin')),
  activo BOOLEAN NOT NULL DEFAULT true,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT rol_almacen_coherente CHECK (
    (rol = 'almacen' AND almacen_id IS NOT NULL) OR
    (rol IN ('jefa','admin') AND almacen_id IS NULL)
  )
);

-- Cada caja puede imprimir en un papel distinto al del almacén (por ejemplo, la caja 2
-- imprime en una Ricoh en media carta). Vacío = usa el papel del almacén.
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS papel TEXT;

-- Gastos del almacén (arriendo, nómina, servicios, transporte, etc.)
-- Se muestran aparte de la ganancia bruta, sin restarse automáticamente.
CREATE TABLE IF NOT EXISTS gastos (
  id SERIAL PRIMARY KEY,
  almacen_id INTEGER NOT NULL REFERENCES almacenes(id) ON DELETE CASCADE,
  fecha DATE NOT NULL DEFAULT CURRENT_DATE,
  concepto TEXT NOT NULL,
  categoria TEXT,
  valor NUMERIC(14,2) NOT NULL,
  registrado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- Facturación por almacén
-- ============================================================

-- Catálogo/inventario de cada almacén.
--   precio_venta  = precio sugerido (el vendedor puede cambiarlo al facturar)
--   precio_costo  = lo que costó la mercancía. SOLO lo ven y lo editan admin/jefa.
--   existencias   = cantidad disponible; baja sola al facturar.
CREATE TABLE IF NOT EXISTS productos (
  id SERIAL PRIMARY KEY,
  almacen_id INTEGER NOT NULL REFERENCES almacenes(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  unidad TEXT NOT NULL DEFAULT 'unidad',
  precio_venta NUMERIC(14,2) NOT NULL DEFAULT 0,
  precio_costo NUMERIC(14,2) NOT NULL DEFAULT 0,
  existencias NUMERIC(14,3) NOT NULL DEFAULT 0,
  controla_stock BOOLEAN NOT NULL DEFAULT true,
  activo BOOLEAN NOT NULL DEFAULT true,
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (almacen_id, nombre)
);

-- Facturas y cotizaciones. El consecutivo es propio de cada almacén.
CREATE TABLE IF NOT EXISTS documentos (
  id SERIAL PRIMARY KEY,
  almacen_id INTEGER NOT NULL REFERENCES almacenes(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK (tipo IN ('factura','cotizacion')),
  numero INTEGER NOT NULL,
  fecha DATE NOT NULL DEFAULT CURRENT_DATE,
  cliente TEXT NOT NULL DEFAULT '',
  m2 NUMERIC(14,3),
  subtotal NUMERIC(14,2) NOT NULL DEFAULT 0,
  descuento NUMERIC(14,2) NOT NULL DEFAULT 0,
  iva NUMERIC(14,2) NOT NULL DEFAULT 0,
  total NUMERIC(14,2) NOT NULL DEFAULT 0,
  -- Costo y margen: se guardan como "foto" al momento de facturar.
  -- Solo se muestran a admin/jefa; el personal del almacén nunca los ve.
  costo_total NUMERIC(14,2) NOT NULL DEFAULT 0,
  margen NUMERIC(14,2) NOT NULL DEFAULT 0,
  cambio NUMERIC(14,2) NOT NULL DEFAULT 0,
  anulada BOOLEAN NOT NULL DEFAULT false,
  registrado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (almacen_id, tipo, numero)
);

-- Rastro de las correcciones: una factura se puede editar, pero queda constancia.
ALTER TABLE documentos ADD COLUMN IF NOT EXISTS editado_en TIMESTAMPTZ;
ALTER TABLE documentos ADD COLUMN IF NOT EXISTS editado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;
ALTER TABLE documentos ADD COLUMN IF NOT EXISTS ediciones INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS documento_items (
  id SERIAL PRIMARY KEY,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  producto_id INTEGER REFERENCES productos(id) ON DELETE SET NULL,
  descripcion TEXT NOT NULL,
  detalle TEXT,
  cantidad NUMERIC(14,3) NOT NULL,
  precio_unit NUMERIC(14,2) NOT NULL,
  costo_unit NUMERIC(14,2) NOT NULL DEFAULT 0,
  total NUMERIC(14,2) NOT NULL
);

CREATE TABLE IF NOT EXISTS documento_pagos (
  id SERIAL PRIMARY KEY,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  metodo TEXT NOT NULL,
  valor NUMERIC(14,2) NOT NULL
);

-- Entradas de mercancía, salidas por venta y ajustes manuales.
CREATE TABLE IF NOT EXISTS movimientos_inventario (
  id SERIAL PRIMARY KEY,
  producto_id INTEGER NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK (tipo IN ('entrada','venta','ajuste','anulacion')),
  cantidad NUMERIC(14,3) NOT NULL,
  documento_id INTEGER REFERENCES documentos(id) ON DELETE SET NULL,
  nota TEXT,
  registrado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Ventas y cotizaciones a medio hacer («en espera»). El cliente que no se decide no
-- bloquea la caja: se guarda lo que va y se atiende al siguiente. No es un documento:
-- no tiene número, no mueve inventario y no aparece en ningún reporte.
CREATE TABLE IF NOT EXISTS borradores (
  id SERIAL PRIMARY KEY,
  almacen_id INTEGER NOT NULL REFERENCES almacenes(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK (tipo IN ('factura','cotizacion')),
  nombre TEXT NOT NULL DEFAULT '',
  datos JSONB NOT NULL,
  total NUMERIC(14,2) NOT NULL DEFAULT 0,
  lineas INTEGER NOT NULL DEFAULT 0,
  registrado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_borradores_almacen ON borradores (almacen_id, tipo, actualizado_en DESC);

-- ============================================================
-- Traslados de mercancía entre almacenes
-- ============================================================
-- No son ventas: no llevan precio ni ganancia. Facturar a cero pesos sería peor,
-- porque el almacén que envía se comería el costo de la mercancía como pérdida.
-- Al guardar, la mercancía sale del inventario de origen y entra al de destino.
-- El costo viaja con el producto, para que la ganancia del que recibe salga bien.
CREATE TABLE IF NOT EXISTS traslados (
  id SERIAL PRIMARY KEY,
  numero INTEGER NOT NULL,
  origen_id INTEGER NOT NULL REFERENCES almacenes(id) ON DELETE CASCADE,
  destino_id INTEGER NOT NULL REFERENCES almacenes(id) ON DELETE CASCADE,
  fecha DATE NOT NULL DEFAULT CURRENT_DATE,
  responsable TEXT NOT NULL DEFAULT '',
  nota TEXT NOT NULL DEFAULT '',
  anulado BOOLEAN NOT NULL DEFAULT false,
  registrado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT traslado_entre_almacenes_distintos CHECK (origen_id <> destino_id),
  UNIQUE (origen_id, numero)
);

CREATE TABLE IF NOT EXISTS traslado_items (
  id SERIAL PRIMARY KEY,
  traslado_id INTEGER NOT NULL REFERENCES traslados(id) ON DELETE CASCADE,
  producto_id INTEGER REFERENCES productos(id) ON DELETE SET NULL,
  destino_producto_id INTEGER REFERENCES productos(id) ON DELETE SET NULL,
  descripcion TEXT NOT NULL,
  unidad TEXT NOT NULL DEFAULT 'unidad',
  cantidad NUMERIC(14,3) NOT NULL,
  -- Solo para que el costo llegue al almacén de destino. Nunca se le muestra al personal.
  costo_unit NUMERIC(14,2) NOT NULL DEFAULT 0
);

-- Un movimiento de inventario ahora también puede venir de un traslado.
ALTER TABLE movimientos_inventario DROP CONSTRAINT IF EXISTS movimientos_inventario_tipo_check;
ALTER TABLE movimientos_inventario ADD CONSTRAINT movimientos_inventario_tipo_check
  CHECK (tipo IN ('entrada','venta','ajuste','anulacion','traslado','salida','devolucion'));
ALTER TABLE movimientos_inventario ADD COLUMN IF NOT EXISTS traslado_id INTEGER
  REFERENCES traslados(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_traslados_origen_fecha ON traslados (origen_id, fecha);
CREATE INDEX IF NOT EXISTS idx_traslados_destino_fecha ON traslados (destino_id, fecha);
CREATE INDEX IF NOT EXISTS idx_traslado_items_traslado ON traslado_items (traslado_id);
CREATE INDEX IF NOT EXISTS idx_movimientos_producto_fecha ON movimientos_inventario (producto_id, creado_en);

CREATE INDEX IF NOT EXISTS idx_gastos_almacen_fecha ON gastos (almacen_id, fecha);
CREATE INDEX IF NOT EXISTS idx_almacenes_region ON almacenes (region_id);
CREATE INDEX IF NOT EXISTS idx_productos_almacen ON productos (almacen_id);
CREATE INDEX IF NOT EXISTS idx_documentos_almacen_fecha ON documentos (almacen_id, fecha);
CREATE INDEX IF NOT EXISTS idx_documentos_tipo ON documentos (almacen_id, tipo, numero);
CREATE INDEX IF NOT EXISTS idx_items_documento ON documento_items (documento_id);
CREATE INDEX IF NOT EXISTS idx_pagos_documento ON documento_pagos (documento_id);

-- ===================== ARQUEO DE CAJA =====================
-- El conteo físico de billetes y monedas al cerrar el día. Uno por almacén, día y caja
-- (cada usuario que factura cuenta su propio cajón). Guardar de nuevo reemplaza el anterior.
CREATE TABLE IF NOT EXISTS arqueos (
  id SERIAL PRIMARY KEY,
  almacen_id INTEGER NOT NULL REFERENCES almacenes(id) ON DELETE CASCADE,
  fecha DATE NOT NULL,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  -- Con qué dinero amaneció la caja (el fondo fijo). No es venta.
  base NUMERIC(14,2) NOT NULL DEFAULT 0,
  -- {"100000": 3, "50000": 2, ...}: cuántos billetes/monedas de cada denominación.
  detalle JSONB NOT NULL DEFAULT '{}'::jsonb,
  contado NUMERIC(14,2) NOT NULL DEFAULT 0,
  esperado NUMERIC(14,2) NOT NULL DEFAULT 0,
  diferencia NUMERIC(14,2) NOT NULL DEFAULT 0,
  nota TEXT,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE arqueos DROP CONSTRAINT IF EXISTS arqueos_unico;
ALTER TABLE arqueos ADD CONSTRAINT arqueos_unico UNIQUE (almacen_id, fecha, usuario_id);
CREATE INDEX IF NOT EXISTS idx_arqueos_almacen_fecha ON arqueos (almacen_id, fecha);

-- ===================== FACTURACIÓN RÁPIDA =====================
-- Botones que cargan de una vez los productos que más se venden. Son de cada almacén:
-- cada sede arma los suyos con sus propios productos y sus propios precios.
CREATE TABLE IF NOT EXISTS botones_rapidos (
  id SERIAL PRIMARY KEY,
  almacen_id INTEGER NOT NULL REFERENCES almacenes(id) ON DELETE CASCADE,
  etiqueta TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT 'azul',
  orden INTEGER NOT NULL DEFAULT 0,
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Un botón puede traer un solo producto o un combo de varios.
CREATE TABLE IF NOT EXISTS boton_rapido_items (
  id SERIAL PRIMARY KEY,
  boton_id INTEGER NOT NULL REFERENCES botones_rapidos(id) ON DELETE CASCADE,
  producto_id INTEGER NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
  cantidad NUMERIC(14,3) NOT NULL DEFAULT 1,
  orden INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_rapidos_almacen ON botones_rapidos (almacen_id, orden);
CREATE INDEX IF NOT EXISTS idx_rapido_items_boton ON boton_rapido_items (boton_id);

-- ===================== DE COTIZACIÓN A FACTURA =====================
-- La factura recuerda de qué cotización salió. Así la cotización muestra «facturada en la
-- N° X» y nadie la cobra dos veces sin darse cuenta. Si la cotización se borrara, la
-- factura sigue intacta: solo pierde el enlace.
ALTER TABLE documentos ADD COLUMN IF NOT EXISTS cotizacion_id INTEGER
  REFERENCES documentos(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_documentos_cotizacion ON documentos (cotizacion_id);

-- ===================== VENTAS CON DEFECTO =====================
-- Una unidad con defecto se vende desde SU producto (descuenta su inventario y guarda su
-- costo real), marcada con el motivo. Así no hace falta crear productos repetidos.
ALTER TABLE documento_items ADD COLUMN IF NOT EXISTS defecto TEXT;
-- Precio del catálogo en el momento de vender: para saber cuánto se rebajó.
ALTER TABLE documento_items ADD COLUMN IF NOT EXISTS precio_lista NUMERIC(14,2);
CREATE INDEX IF NOT EXISTS idx_items_defecto ON documento_items (documento_id) WHERE defecto IS NOT NULL;

-- ===================== PRODUCTOS REPETIDOS UNIFICADOS =====================
-- Registro de cada unificación: qué repetido se juntó con qué producto y qué se movió.
CREATE TABLE IF NOT EXISTS unificaciones (
  id SERIAL PRIMARY KEY,
  almacen_id INTEGER NOT NULL REFERENCES almacenes(id) ON DELETE CASCADE,
  producto_id INTEGER REFERENCES productos(id) ON DELETE SET NULL,
  repetido_id INTEGER REFERENCES productos(id) ON DELETE SET NULL,
  repetido_nombre TEXT NOT NULL,
  lineas_movidas INTEGER NOT NULL DEFAULT 0,
  unidades_vendidas NUMERIC(14,3) NOT NULL DEFAULT 0,
  unidades_descontadas NUMERIC(14,3) NOT NULL DEFAULT 0,
  costo_recalculado BOOLEAN NOT NULL DEFAULT false,
  registrado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ===================== UN PRODUCTO, UNA SOLA VEZ POR ALMACÉN =====================
-- «Tubo 1/2», «TUBO 1/2» y «tubo  1/2 » son el mismo producto. La regla vieja solo comparaba
-- el nombre exacto, y por eso el Excel, los traslados y el catálogo creaban repetidos cuando el
-- nombre venía escrito distinto. `nombre_clave` es el nombre sin mayúsculas, sin tildes y sin
-- espacios de sobra: con eso se reconoce el producto. Cada almacén sigue teniendo los suyos.
ALTER TABLE productos ADD COLUMN IF NOT EXISTS nombre_clave TEXT
  GENERATED ALWAYS AS (
    lower(translate(regexp_replace(btrim(nombre), '\s+', ' ', 'g'), 'ÁÉÍÓÚÜáéíóúü', 'AEIOUUaeiouu'))
  ) STORED;
CREATE INDEX IF NOT EXISTS idx_productos_clave ON productos (almacen_id, nombre_clave);

-- Candado en la base: dos productos ACTIVOS con el mismo nombre en el mismo almacén no
-- pueden existir. Si hoy ya hay repetidos, el candado se pone solo en el primer despliegue
-- después de juntarlos (Reparar → Productos repetidos); mientras tanto el sistema igual
-- evita crear más, porque busca por nombre_clave antes de crear.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM productos WHERE activo GROUP BY almacen_id, nombre_clave HAVING COUNT(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS productos_unico_por_almacen
      ON productos (almacen_id, nombre_clave) WHERE activo;
  END IF;
END $$;


-- ===================== ROL INVENTARIO =====================
-- Quien maneja el inventario ve productos, existencias y movimientos, y registra entradas,
-- salidas, conteos y traslados. No ve nada de dinero. Puede tener un almacén asignado (solo
-- ve ese) o ninguno (ve todos).
ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_rol_check;
ALTER TABLE usuarios ADD CONSTRAINT usuarios_rol_check
  CHECK (rol IN ('almacen','jefa','admin','inventario'));
ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS rol_almacen_coherente;
ALTER TABLE usuarios ADD CONSTRAINT rol_almacen_coherente CHECK (
  (rol = 'almacen' AND almacen_id IS NOT NULL)
  OR (rol IN ('jefa','admin') AND almacen_id IS NULL)
  OR rol = 'inventario'
);

-- ===================== DOCUMENTOS DE INVENTARIO =====================
-- Cada entrada de mercancía, salida (daño, consumo, pérdida…) y conteo físico queda como un
-- documento numerado por almacén, con sus líneas. Sus movimientos van al kardex.
CREATE TABLE IF NOT EXISTS inventario_docs (
  id SERIAL PRIMARY KEY,
  almacen_id INTEGER NOT NULL REFERENCES almacenes(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL CHECK (tipo IN ('entrada','salida','conteo')),
  numero INTEGER NOT NULL,
  motivo TEXT NOT NULL,
  nota TEXT,
  registrado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  anulado BOOLEAN NOT NULL DEFAULT false,
  anulado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  anulado_en TIMESTAMPTZ,
  UNIQUE (almacen_id, tipo, numero)
);

CREATE TABLE IF NOT EXISTS inventario_doc_lineas (
  id SERIAL PRIMARY KEY,
  doc_id INTEGER NOT NULL REFERENCES inventario_docs(id) ON DELETE CASCADE,
  producto_id INTEGER REFERENCES productos(id) ON DELETE SET NULL,
  descripcion TEXT NOT NULL,
  unidad TEXT NOT NULL DEFAULT 'unidad',
  -- Lo que se movió (con signo: + entra, − sale). En un conteo, la diferencia.
  cantidad NUMERIC(14,3) NOT NULL,
  -- Solo en los conteos: lo que decía el sistema y lo que se contó.
  sistema NUMERIC(14,3),
  contado NUMERIC(14,3)
);

ALTER TABLE movimientos_inventario ADD COLUMN IF NOT EXISTS inventario_doc_id INTEGER
  REFERENCES inventario_docs(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_inv_docs_almacen ON inventario_docs (almacen_id, creado_en);
CREATE INDEX IF NOT EXISTS idx_inv_lineas_doc ON inventario_doc_lineas (doc_id);
CREATE INDEX IF NOT EXISTS idx_movimientos_doc_inv ON movimientos_inventario (inventario_doc_id);
CREATE INDEX IF NOT EXISTS idx_movimientos_creado ON movimientos_inventario (creado_en);

-- ===================== CATÁLOGO GENERAL =====================
-- Un solo catálogo de productos para todos los almacenes. Cada almacén sigue teniendo su fila
-- en `productos` (con SUS existencias), enlazada al producto del catálogo con `catalogo_id`.
-- El nombre, la unidad y el precio de venta salen del catálogo; un almacén puede tener su
-- propio precio en un producto (catalogo_precios). Mientras no se active, el catálogo se
-- prepara sin tocar lo que usan los almacenes.
CREATE TABLE IF NOT EXISTS catalogo (
  id SERIAL PRIMARY KEY,
  nombre TEXT NOT NULL,
  nombre_clave TEXT GENERATED ALWAYS AS (
    lower(translate(regexp_replace(btrim(nombre), '\s+', ' ', 'g'), 'ÁÉÍÓÚÜáéíóúü', 'AEIOUUaeiouu'))
  ) STORED,
  unidad TEXT NOT NULL DEFAULT 'unidad',
  precio_venta NUMERIC(14,2) NOT NULL DEFAULT 0,
  precio_costo NUMERIC(14,2) NOT NULL DEFAULT 0,
  controla_stock BOOLEAN NOT NULL DEFAULT true,
  activo BOOLEAN NOT NULL DEFAULT true,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS catalogo_nombre_unico ON catalogo (nombre_clave) WHERE activo;

-- Otros nombres con los que los almacenes tienen ese producto («TOR LAMINA» → «TORNILLO LAMINA»).
CREATE TABLE IF NOT EXISTS catalogo_alias (
  nombre_clave TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  catalogo_id INTEGER NOT NULL REFERENCES catalogo(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_catalogo_alias_item ON catalogo_alias (catalogo_id);

-- Nombres que se quitan de los almacenes al activar (recortes, pruebas, cosas que ya no se venden).
CREATE TABLE IF NOT EXISTS catalogo_quitar (
  nombre_clave TEXT PRIMARY KEY,
  nombre TEXT NOT NULL
);

-- Productos del catálogo que la administración quitó solo de algunos almacenes.
-- Mientras esté aquí, la sincronización no lo vuelve a poner en ese almacén.
CREATE TABLE IF NOT EXISTS catalogo_excluidos (
  catalogo_id INTEGER NOT NULL REFERENCES catalogo(id) ON DELETE CASCADE,
  almacen_id INTEGER NOT NULL REFERENCES almacenes(id) ON DELETE CASCADE,
  creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (catalogo_id, almacen_id)
);

-- Precio propio de un almacén para un producto. Si no hay fila, vale el precio general.
CREATE TABLE IF NOT EXISTS catalogo_precios (
  catalogo_id INTEGER NOT NULL REFERENCES catalogo(id) ON DELETE CASCADE,
  almacen_id INTEGER NOT NULL REFERENCES almacenes(id) ON DELETE CASCADE,
  precio NUMERIC(14,2) NOT NULL,
  PRIMARY KEY (catalogo_id, almacen_id)
);

ALTER TABLE productos ADD COLUMN IF NOT EXISTS catalogo_id INTEGER REFERENCES catalogo(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX IF NOT EXISTS productos_catalogo_unico ON productos (almacen_id, catalogo_id)
  WHERE catalogo_id IS NOT NULL;

-- Ajustes generales del sistema (por ahora: si el catálogo general está activo).
CREATE TABLE IF NOT EXISTS ajustes (
  clave TEXT PRIMARY KEY,
  valor TEXT,
  actualizado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ===================== CATEGORÍAS Y VARIANTES =====================
-- Categorías para ordenar el catálogo y ver reportes («Iluminación», «Láminas», «WPC»…).
CREATE TABLE IF NOT EXISTS categorias (
  id SERIAL PRIMARY KEY,
  nombre TEXT NOT NULL,
  nombre_clave TEXT GENERATED ALWAYS AS (
    lower(translate(regexp_replace(btrim(nombre), '\s+', ' ', 'g'), 'ÁÉÍÓÚÜáéíóúü', 'AEIOUUaeiouu'))
  ) STORED,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS categorias_nombre_unico ON categorias (nombre_clave);

ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS categoria_id INTEGER REFERENCES categorias(id) ON DELETE SET NULL;
-- Variantes: un producto base («LAMINA NACIONAL», «LED 12W RED/INC») con variantes («BLANCO»,
-- «MÁRMOL PLATA»; «MERCURY», «KERNEL», «TITANIO»). Cada variante es un producto del catálogo
-- con su propio inventario, costo y precio; su nombre es «base + variante».
ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS base TEXT;
ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS variante TEXT;
CREATE INDEX IF NOT EXISTS idx_catalogo_categoria ON catalogo (categoria_id);

-- ===================== SALIDAS POR ENTREGA DE FACTURA =====================
-- El almacén saca mercancía de una factura que se cobró antes y se entrega hoy. La factura
-- de referencia (número y fecha) se escribe a mano y es obligatoria. Si ese número es una
-- factura del sistema de ese almacén, queda enlazada.
ALTER TABLE inventario_docs ADD COLUMN IF NOT EXISTS factura_numero TEXT;
ALTER TABLE inventario_docs ADD COLUMN IF NOT EXISTS factura_fecha DATE;
ALTER TABLE inventario_docs ADD COLUMN IF NOT EXISTS factura_doc_id INTEGER
  REFERENCES documentos(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_inv_docs_factura ON inventario_docs (almacen_id, factura_numero)
  WHERE factura_numero IS NOT NULL;

-- ===================== MATERIAL PENDIENTE POR ENTREGAR =====================
-- Una factura puede quedar con material por entregar (todo o una parte de cada línea).
-- La venta descuenta del inventario disponible al facturar, como siempre; lo que falta por
-- entregar sigue físicamente en el almacén. Por eso:
--   disponible = productos.existencias
--   por entregar = suma de documento_items.pendiente de facturas vigentes
--   físico = disponible + por entregar   (contra eso se compara un conteo físico)
ALTER TABLE documento_items ADD COLUMN IF NOT EXISTS pendiente NUMERIC(14,3) NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_items_pendiente ON documento_items (producto_id) WHERE pendiente > 0;

-- Cada entrega (total o parcial) queda numerada por almacén, con lo que se entregó.
CREATE TABLE IF NOT EXISTS entregas (
  id SERIAL PRIMARY KEY,
  almacen_id INTEGER NOT NULL REFERENCES almacenes(id) ON DELETE CASCADE,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  numero INTEGER NOT NULL,
  recibe TEXT,
  nota TEXT,
  registrado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  anulada BOOLEAN NOT NULL DEFAULT false,
  anulada_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  anulada_en TIMESTAMPTZ,
  UNIQUE (almacen_id, numero)
);
CREATE TABLE IF NOT EXISTS entrega_lineas (
  id SERIAL PRIMARY KEY,
  entrega_id INTEGER NOT NULL REFERENCES entregas(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES documento_items(id) ON DELETE SET NULL,
  producto_id INTEGER REFERENCES productos(id) ON DELETE SET NULL,
  descripcion TEXT NOT NULL,
  unidad TEXT NOT NULL DEFAULT 'unidad',
  cantidad NUMERIC(14,3) NOT NULL CHECK (cantidad > 0)
);
CREATE INDEX IF NOT EXISTS idx_entregas_doc ON entregas (documento_id);
CREATE INDEX IF NOT EXISTS idx_entrega_lineas_entrega ON entrega_lineas (entrega_id);

-- ===================== CLIENTES Y CRÉDITO =====================
-- Los clientes son de toda la empresa (el mismo cliente puede comprar en cualquier almacén).
-- El almacén crea el cliente y puede pedir crédito; solo un administrador lo autoriza,
-- con un cupo. Una venta a crédito es una forma de pago «Crédito»; los abonos la bajan.
CREATE TABLE IF NOT EXISTS clientes (
  id SERIAL PRIMARY KEY,
  nombre TEXT NOT NULL,
  documento TEXT,
  telefono TEXT,
  direccion TEXT,
  nota TEXT,
  credito TEXT NOT NULL DEFAULT 'no' CHECK (credito IN ('no','solicitado','autorizado','suspendido')),
  cupo NUMERIC(14,2) NOT NULL DEFAULT 0,
  plazo_dias INTEGER NOT NULL DEFAULT 30,
  cupo_solicitado NUMERIC(14,2),
  solicitud_nota TEXT,
  solicitado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  solicitado_en TIMESTAMPTZ,
  autorizado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  autorizado_en TIMESTAMPTZ,
  almacen_id INTEGER REFERENCES almacenes(id) ON DELETE SET NULL,
  creado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  activo BOOLEAN NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_clientes_documento ON clientes (lower(documento))
  WHERE documento IS NOT NULL AND documento <> '';
CREATE INDEX IF NOT EXISTS idx_clientes_nombre ON clientes (lower(nombre));
ALTER TABLE documentos ADD COLUMN IF NOT EXISTS cliente_id INTEGER REFERENCES clientes(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_documentos_cliente ON documentos (cliente_id) WHERE cliente_id IS NOT NULL;

-- Abonos a la deuda de un cliente. Entran a la caja del día por su forma de pago.
CREATE TABLE IF NOT EXISTS abonos (
  id SERIAL PRIMARY KEY,
  cliente_id INTEGER NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  almacen_id INTEGER NOT NULL REFERENCES almacenes(id) ON DELETE CASCADE,
  numero INTEGER NOT NULL,
  fecha DATE NOT NULL DEFAULT CURRENT_DATE,
  valor NUMERIC(14,2) NOT NULL CHECK (valor > 0),
  metodo TEXT NOT NULL,
  nota TEXT,
  registrado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  anulado BOOLEAN NOT NULL DEFAULT false,
  anulado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  anulado_en TIMESTAMPTZ,
  UNIQUE (almacen_id, numero)
);
CREATE INDEX IF NOT EXISTS idx_abonos_cliente ON abonos (cliente_id);
CREATE INDEX IF NOT EXISTS idx_abonos_fecha ON abonos (almacen_id, fecha);

-- ===================== STOCK MÍNIMO =====================
-- Mínimo general en el catálogo (vale para todos los almacenes) y, si hace falta, uno propio
-- por almacén en el producto. Mínimo efectivo = el del almacén, o si no tiene, el general.
ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS stock_minimo NUMERIC(14,3);
ALTER TABLE productos ADD COLUMN IF NOT EXISTS stock_minimo NUMERIC(14,3);

-- ===================== COLORES =====================
-- Láminas, WPC, UV, perfilería, rollos: un solo producto con un solo precio e inventario. El
-- color no es otro producto: se escoge al facturar para que en bodega sepan qué entregar.
-- `catalogo.colores` es la lista con la que arranca cada almacén; cuando un almacén la cambia
-- (según lo que tiene), queda la suya en `productos.colores`.
ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS usa_color BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE catalogo ADD COLUMN IF NOT EXISTS colores TEXT[];
ALTER TABLE productos ADD COLUMN IF NOT EXISTS colores TEXT[];
ALTER TABLE documento_items ADD COLUMN IF NOT EXISTS color TEXT;

-- Recuperar clave o usuario. Quien olvidó su clave hace la solicitud desde el login; al
-- administrador le llega un correo para aprobarla y, al aprobar, recibe el link para poner
-- la clave nueva (se lo pasa a la persona). De los dos enlaces solo se guarda el hash:
-- quien lea la base no puede usarlos.
CREATE TABLE IF NOT EXISTS recuperaciones (
  id SERIAL PRIMARY KEY,
  usuario_id INTEGER REFERENCES usuarios(id) ON DELETE CASCADE,
  escrito TEXT NOT NULL,            -- lo que la persona escribió: su usuario o su almacén
  contacto TEXT,                    -- nombre y celular, para saber a quién pasarle el link
  estado TEXT NOT NULL DEFAULT 'pendiente'
    CHECK (estado IN ('pendiente','aprobada','rechazada','usada')),
  aprobar_hash TEXT NOT NULL UNIQUE,
  clave_hash TEXT UNIQUE,
  correo_enviado BOOLEAN NOT NULL DEFAULT false,
  ip TEXT,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  decidido_en TIMESTAMPTZ,
  decidido_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  link_vence TIMESTAMPTZ,
  usado_en TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS recuperaciones_estado ON recuperaciones (estado, creado_en DESC);

-- ===================== CONTROL INTERNO =====================
-- Anular una factura pide motivo. La caja anula solo las del día; para una de otro día
-- pide la anulación y la jefa o el administrador la aprueba.
ALTER TABLE documentos ADD COLUMN IF NOT EXISTS anulada_motivo TEXT;
ALTER TABLE documentos ADD COLUMN IF NOT EXISTS anulada_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;
ALTER TABLE documentos ADD COLUMN IF NOT EXISTS anulada_en TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS solicitudes_anulacion (
  id SERIAL PRIMARY KEY,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  motivo TEXT NOT NULL,
  estado TEXT NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente','aprobada','rechazada')),
  solicitado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  decidido_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  decidido_en TIMESTAMPTZ,
  respuesta TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS solicitud_anulacion_una ON solicitudes_anulacion (documento_id) WHERE estado = 'pendiente';

-- Los gastos ya no se borran: se anulan y queda quién y por qué.
ALTER TABLE gastos ADD COLUMN IF NOT EXISTS anulado BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE gastos ADD COLUMN IF NOT EXISTS anulado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;
ALTER TABLE gastos ADD COLUMN IF NOT EXISTS anulado_en TIMESTAMPTZ;
ALTER TABLE gastos ADD COLUMN IF NOT EXISTS anulado_motivo TEXT;

-- Cómo estaba una factura antes de cada corrección.
CREATE TABLE IF NOT EXISTS documento_versiones (
  id SERIAL PRIMARY KEY,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  datos JSONB NOT NULL,
  editado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (documento_id, version)
);

-- Bitácora: cada cambio sensible, con el valor de antes y el de después. La llenan los
-- disparadores de abajo (así ningún camino del programa se la salta) y el programa
-- para lo que no es un cambio de columna (anulaciones, correcciones, ingresos).
-- Quién lo hizo sale de app.usuario_id, que el programa pone en cada conexión.
CREATE TABLE IF NOT EXISTS bitacora (
  id BIGSERIAL PRIMARY KEY,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  usuario_id INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  tipo TEXT NOT NULL,          -- precio, costo, usuario, gasto, almacen, factura, anulacion, ingreso…
  tabla TEXT,
  registro_id INTEGER,
  almacen_id INTEGER REFERENCES almacenes(id) ON DELETE SET NULL,
  etiqueta TEXT,               -- de qué se trata («LAMINA NACIONAL», «Factura 120»)
  cambios JSONB                -- {"campo": [antes, después]} o el detalle del evento
);
CREATE INDEX IF NOT EXISTS bitacora_fecha ON bitacora (creado_en DESC);
CREATE INDEX IF NOT EXISTS bitacora_tipo ON bitacora (tipo, creado_en DESC);

CREATE OR REPLACE FUNCTION bitacora_usuario() RETURNS INTEGER AS $$
  SELECT NULLIF(current_setting('app.usuario_id', true), '')::int
$$ LANGUAGE sql STABLE;

-- Disparador genérico: anota las columnas vigiladas que cambiaron.
-- TG_ARGV[0] = tipo, TG_ARGV[1] = columnas vigiladas separadas por coma,
-- TG_ARGV[2] = columna con el nombre, TG_ARGV[3] = columna del almacén (o '').
CREATE OR REPLACE FUNCTION bitacora_cambios() RETURNS trigger AS $$
DECLARE
  col TEXT;
  antes JSONB;
  despues JSONB;
  cambios JSONB := '{}'::jsonb;
  fila JSONB;
  vieja JSONB;
BEGIN
  fila := to_jsonb(NEW);
  IF TG_OP = 'UPDATE' THEN vieja := to_jsonb(OLD); ELSE vieja := '{}'::jsonb; END IF;
  FOREACH col IN ARRAY string_to_array(TG_ARGV[1], ',') LOOP
    antes := vieja -> col;
    despues := fila -> col;
    IF TG_OP = 'INSERT' OR antes IS DISTINCT FROM despues THEN
      IF col = 'password_hash' THEN
        IF TG_OP = 'UPDATE' THEN cambios := cambios || jsonb_build_object('clave', jsonb_build_array('…', 'cambiada')); END IF;
      ELSE
        cambios := cambios || jsonb_build_object(col, jsonb_build_array(antes, despues));
      END IF;
    END IF;
  END LOOP;
  IF cambios <> '{}'::jsonb THEN
    INSERT INTO bitacora (usuario_id, tipo, tabla, registro_id, almacen_id, etiqueta, cambios)
    VALUES (
      bitacora_usuario(), CASE WHEN TG_OP = 'INSERT' THEN TG_ARGV[0] || '_nuevo' ELSE TG_ARGV[0] END,
      TG_TABLE_NAME, (fila ->> 'id')::int,
      CASE WHEN TG_ARGV[3] <> '' THEN (fila ->> TG_ARGV[3])::int END,
      fila ->> TG_ARGV[2], cambios
    );
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS bitacora_productos ON productos;
CREATE TRIGGER bitacora_productos AFTER UPDATE ON productos
  FOR EACH ROW EXECUTE FUNCTION bitacora_cambios('producto', 'precio_venta,precio_costo,stock_minimo,activo,nombre', 'nombre', 'almacen_id');
DROP TRIGGER IF EXISTS bitacora_catalogo ON catalogo;
CREATE TRIGGER bitacora_catalogo AFTER UPDATE ON catalogo
  FOR EACH ROW EXECUTE FUNCTION bitacora_cambios('catalogo', 'precio_venta,precio_costo,stock_minimo,activo,nombre', 'nombre', '');
DROP TRIGGER IF EXISTS bitacora_usuarios ON usuarios;
CREATE TRIGGER bitacora_usuarios AFTER INSERT OR UPDATE ON usuarios
  FOR EACH ROW EXECUTE FUNCTION bitacora_cambios('usuario', 'usuario,nombre,rol,almacen_id,activo,password_hash', 'usuario', 'almacen_id');
DROP TRIGGER IF EXISTS bitacora_gastos ON gastos;
CREATE TRIGGER bitacora_gastos AFTER INSERT OR UPDATE ON gastos
  FOR EACH ROW EXECUTE FUNCTION bitacora_cambios('gasto', 'valor,concepto,fecha,anulado', 'concepto', 'almacen_id');
DROP TRIGGER IF EXISTS bitacora_almacenes ON almacenes;
CREATE TRIGGER bitacora_almacenes AFTER UPDATE ON almacenes
  FOR EACH ROW EXECUTE FUNCTION bitacora_cambios('almacen', 'nombre,region_id,activo,metodos_pago,permite_negativos', 'nombre', 'id');

-- Intentos de entrada: después de 5 fallidos seguidos, ese usuario espera 15 minutos.
CREATE TABLE IF NOT EXISTS intentos_ingreso (
  id BIGSERIAL PRIMARY KEY,
  usuario TEXT NOT NULL,
  ip TEXT,
  ok BOOLEAN NOT NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS intentos_usuario ON intentos_ingreso (usuario, creado_en DESC);
CREATE INDEX IF NOT EXISTS intentos_ip ON intentos_ingreso (ip, creado_en DESC);

-- Precio propio de un almacén para un producto del catálogo.
CREATE OR REPLACE FUNCTION bitacora_precio_almacen() RETURNS trigger AS $$
DECLARE
  antes NUMERIC; despues NUMERIC; cat INTEGER; alm INTEGER;
BEGIN
  IF TG_OP = 'DELETE' THEN antes := OLD.precio; cat := OLD.catalogo_id; alm := OLD.almacen_id;
  ELSE despues := NEW.precio; cat := NEW.catalogo_id; alm := NEW.almacen_id;
    IF TG_OP = 'UPDATE' THEN antes := OLD.precio; END IF;
  END IF;
  IF antes IS DISTINCT FROM despues THEN
    INSERT INTO bitacora (usuario_id, tipo, tabla, registro_id, almacen_id, etiqueta, cambios)
    SELECT bitacora_usuario(), 'precio_almacen', 'catalogo_precios', cat, alm, c.nombre,
           jsonb_build_object('precio_venta', jsonb_build_array(antes, despues))
      FROM catalogo c WHERE c.id = cat;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS bitacora_catalogo_precios ON catalogo_precios;
CREATE TRIGGER bitacora_catalogo_precios AFTER INSERT OR UPDATE OR DELETE ON catalogo_precios
  FOR EACH ROW EXECUTE FUNCTION bitacora_precio_almacen();

-- ===================== COMPRAS Y COSTO =====================
-- Proveedores de toda la empresa.
CREATE TABLE IF NOT EXISTS proveedores (
  id SERIAL PRIMARY KEY,
  nombre TEXT NOT NULL,
  nit TEXT,
  telefono TEXT,
  contacto TEXT,
  nota TEXT,
  activo BOOLEAN NOT NULL DEFAULT true,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS proveedores_nombre ON proveedores (lower(btrim(nombre)));

-- Una compra es una entrada de inventario con su proveedor, la factura del proveedor y el
-- costo de cada línea. Quien recibe la mercancía (bodega, caja o inventario) pone las
-- cantidades; los costos los pone la administración (o los pone de una vez si recibe ella).
ALTER TABLE inventario_docs ADD COLUMN IF NOT EXISTS proveedor_id INTEGER REFERENCES proveedores(id) ON DELETE SET NULL;
ALTER TABLE inventario_docs ADD COLUMN IF NOT EXISTS factura_proveedor TEXT;
ALTER TABLE inventario_docs ADD COLUMN IF NOT EXISTS fecha_factura DATE;
ALTER TABLE inventario_docs ADD COLUMN IF NOT EXISTS costo_total NUMERIC(14,2);
ALTER TABLE inventario_docs ADD COLUMN IF NOT EXISTS costos_completos BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE inventario_docs ADD COLUMN IF NOT EXISTS costos_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;
ALTER TABLE inventario_docs ADD COLUMN IF NOT EXISTS costos_en TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_inv_docs_proveedor ON inventario_docs (proveedor_id) WHERE proveedor_id IS NOT NULL;
ALTER TABLE inventario_doc_lineas ADD COLUMN IF NOT EXISTS costo_unit NUMERIC(14,2);

-- Kardex en pesos: cada movimiento guarda el costo unitario con el que se movió. Si el
-- programa no lo dice (ventas, traslados, ajustes…), se toma el costo del producto en ese
-- momento; así todos los caminos quedan valorizados sin tocarlos uno por uno.
ALTER TABLE movimientos_inventario ADD COLUMN IF NOT EXISTS costo_unit NUMERIC(14,2);
CREATE OR REPLACE FUNCTION movimiento_con_costo() RETURNS trigger AS $$
BEGIN
  IF NEW.costo_unit IS NULL THEN
    SELECT precio_costo INTO NEW.costo_unit FROM productos WHERE id = NEW.producto_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS movimiento_con_costo ON movimientos_inventario;
CREATE TRIGGER movimiento_con_costo BEFORE INSERT ON movimientos_inventario
  FOR EACH ROW EXECUTE FUNCTION movimiento_con_costo();

-- ===================== TRASLADOS EN DOS PASOS =====================
-- El que envía despacha (sale de su inventario y queda «en camino»); el que recibe cuenta y
-- confirma lo que llegó. Si llega menos, la diferencia queda anotada. Los traslados de antes
-- quedan como recibidos.
ALTER TABLE traslados ADD COLUMN IF NOT EXISTS estado TEXT NOT NULL DEFAULT 'recibido';
ALTER TABLE traslados ADD COLUMN IF NOT EXISTS recibido_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL;
ALTER TABLE traslados ADD COLUMN IF NOT EXISTS recibido_en TIMESTAMPTZ;
ALTER TABLE traslados ADD COLUMN IF NOT EXISTS nota_recibo TEXT;
ALTER TABLE traslado_items ADD COLUMN IF NOT EXISTS recibido NUMERIC(14,3);
CREATE INDEX IF NOT EXISTS idx_traslados_en_camino ON traslados (destino_id) WHERE estado = 'en_camino' AND anulado = false;

-- Vender sin existencias: cada almacén decide. Por defecto se permite (como siempre) y queda en negativo.
ALTER TABLE almacenes ADD COLUMN IF NOT EXISTS permite_negativos BOOLEAN NOT NULL DEFAULT true;

-- ===================== DEVOLUCIONES DE VENTA =====================
-- Una devolución sale de una factura: qué productos y cuántos vuelven, cuánto se le devuelve
-- al cliente y cómo (efectivo, transferencia, o se descuenta de su deuda si compró a crédito).
-- Lo que vuelve en buen estado regresa al inventario; lo dañado no.
CREATE TABLE IF NOT EXISTS devoluciones (
  id SERIAL PRIMARY KEY,
  almacen_id INTEGER NOT NULL REFERENCES almacenes(id) ON DELETE CASCADE,
  numero INTEGER NOT NULL,
  documento_id INTEGER NOT NULL REFERENCES documentos(id) ON DELETE CASCADE,
  fecha DATE NOT NULL DEFAULT CURRENT_DATE,
  motivo TEXT NOT NULL,
  total NUMERIC(14,2) NOT NULL,
  metodo TEXT NOT NULL,
  registrado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  anulada BOOLEAN NOT NULL DEFAULT false,
  anulada_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  anulada_en TIMESTAMPTZ,
  UNIQUE (almacen_id, numero)
);
CREATE TABLE IF NOT EXISTS devolucion_lineas (
  id SERIAL PRIMARY KEY,
  devolucion_id INTEGER NOT NULL REFERENCES devoluciones(id) ON DELETE CASCADE,
  item_id INTEGER REFERENCES documento_items(id) ON DELETE SET NULL,
  producto_id INTEGER REFERENCES productos(id) ON DELETE SET NULL,
  descripcion TEXT NOT NULL,
  cantidad NUMERIC(14,3) NOT NULL CHECK (cantidad > 0),
  valor NUMERIC(14,2) NOT NULL,
  costo_unit NUMERIC(14,2) NOT NULL DEFAULT 0,
  a_inventario BOOLEAN NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS idx_devoluciones_doc ON devoluciones (documento_id);
CREATE INDEX IF NOT EXISTS idx_devoluciones_fecha ON devoluciones (almacen_id, fecha);
CREATE INDEX IF NOT EXISTS idx_dev_lineas_item ON devolucion_lineas (item_id);
ALTER TABLE movimientos_inventario DROP CONSTRAINT IF EXISTS movimientos_inventario_tipo_check;
ALTER TABLE movimientos_inventario ADD CONSTRAINT movimientos_inventario_tipo_check
  CHECK (tipo IN ('entrada','venta','ajuste','anulacion','traslado','salida','devolucion'));
ALTER TABLE movimientos_inventario ADD COLUMN IF NOT EXISTS devolucion_id INTEGER REFERENCES devoluciones(id) ON DELETE SET NULL;

-- ===================== CUENTAS POR PAGAR =====================
-- Cómo se paga cada compra. NULL = compra de antes de esta versión: no se cuenta como deuda
-- hasta que la administración la marque a crédito. «pendiente» = la recibió alguien que no ve
-- dinero y la administración todavía no dice si fue de contado o a crédito.
-- La deuda es `total_factura` (lo que hay que pagarle al proveedor, con su IVA), no
-- `costo_total`, que puede estar sin IVA porque sale de los costos de los productos.
ALTER TABLE inventario_docs ADD COLUMN IF NOT EXISTS forma_compra TEXT;
ALTER TABLE inventario_docs DROP CONSTRAINT IF EXISTS inventario_docs_forma_compra_check;
ALTER TABLE inventario_docs ADD CONSTRAINT inventario_docs_forma_compra_check
  CHECK (forma_compra IN ('pendiente','contado','credito'));
ALTER TABLE inventario_docs ADD COLUMN IF NOT EXISTS vence DATE;
ALTER TABLE inventario_docs ADD COLUMN IF NOT EXISTS total_factura NUMERIC(14,2);
CREATE INDEX IF NOT EXISTS idx_inv_docs_credito ON inventario_docs (proveedor_id, vence)
  WHERE forma_compra = 'credito' AND anulado = false;

-- Pagos a proveedores. Los registra la administración y no tocan la caja de los almacenes.
-- Un pago puede cubrir varias facturas: `pagos_proveedor_facturas` dice cuánto fue a cada una.
CREATE TABLE IF NOT EXISTS pagos_proveedor (
  id SERIAL PRIMARY KEY,
  numero INTEGER NOT NULL UNIQUE,
  proveedor_id INTEGER NOT NULL REFERENCES proveedores(id),
  fecha DATE NOT NULL,
  valor NUMERIC(14,2) NOT NULL CHECK (valor > 0),
  metodo TEXT NOT NULL,
  referencia TEXT,
  nota TEXT,
  registrado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  creado_en TIMESTAMPTZ NOT NULL DEFAULT now(),
  anulado BOOLEAN NOT NULL DEFAULT false,
  anulado_por INTEGER REFERENCES usuarios(id) ON DELETE SET NULL,
  anulado_en TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS pagos_proveedor_facturas (
  id SERIAL PRIMARY KEY,
  pago_id INTEGER NOT NULL REFERENCES pagos_proveedor(id) ON DELETE CASCADE,
  doc_id INTEGER NOT NULL REFERENCES inventario_docs(id) ON DELETE CASCADE,
  valor NUMERIC(14,2) NOT NULL CHECK (valor > 0),
  UNIQUE (pago_id, doc_id)
);
CREATE INDEX IF NOT EXISTS idx_pagos_proveedor ON pagos_proveedor (proveedor_id, fecha);
CREATE INDEX IF NOT EXISTS idx_pagos_prov_doc ON pagos_proveedor_facturas (doc_id);

-- El costo del producto antes y después de cada compra, para devolverlo si la compra se anula.
ALTER TABLE inventario_doc_lineas ADD COLUMN IF NOT EXISTS costo_antes NUMERIC(14,2);
ALTER TABLE inventario_doc_lineas ADD COLUMN IF NOT EXISTS costo_despues NUMERIC(14,2);
