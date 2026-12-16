CREATE TYPE "public"."estado_cotizacion" AS ENUM('PENDIENTE', 'FACTURADA', 'ANULADA');--> statement-breakpoint
CREATE TYPE "public"."estado_factura" AS ENUM('EMITIDA', 'ANULADA');--> statement-breakpoint
CREATE TYPE "public"."metodo_pago" AS ENUM('EFECTIVO', 'TARJETA', 'TRANSFERENCIA');--> statement-breakpoint
CREATE TYPE "public"."rol" AS ENUM('ADMIN', 'CONTADOR', 'CAJERO');--> statement-breakpoint
CREATE TYPE "public"."tipo_consecutivo" AS ENUM('FACTURA', 'COTIZACION', 'ENTRADA');--> statement-breakpoint
CREATE TYPE "public"."tipo_movimiento" AS ENUM('ENTRADA', 'VENTA', 'ANULACION_VENTA', 'AJUSTE');--> statement-breakpoint
CREATE TABLE "almacenes" (
	"id" serial PRIMARY KEY NOT NULL,
	"region_id" integer NOT NULL,
	"nombre" text NOT NULL,
	"nit" text DEFAULT '' NOT NULL,
	"direccion" text DEFAULT '' NOT NULL,
	"telefono" text DEFAULT '' NOT NULL,
	"prefijo_factura" text DEFAULT 'FV' NOT NULL,
	"pie_pagina" text DEFAULT '' NOT NULL,
	"permite_negativos" boolean DEFAULT false NOT NULL,
	"dias_validez_cotizacion" integer DEFAULT 15 NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "almacenes_nombre_unique" UNIQUE("nombre")
);
--> statement-breakpoint
CREATE TABLE "cajas" (
	"id" serial PRIMARY KEY NOT NULL,
	"almacen_id" integer NOT NULL,
	"nombre" text NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clientes" (
	"id" serial PRIMARY KEY NOT NULL,
	"tipo_documento" text DEFAULT 'CC' NOT NULL,
	"documento" text NOT NULL,
	"nombre" text NOT NULL,
	"telefono" text DEFAULT '' NOT NULL,
	"email" text DEFAULT '' NOT NULL,
	"direccion" text DEFAULT '' NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clientes_documento_unique" UNIQUE("documento")
);
--> statement-breakpoint
CREATE TABLE "consecutivos" (
	"almacen_id" integer NOT NULL,
	"tipo" "tipo_consecutivo" NOT NULL,
	"siguiente" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "consecutivos_almacen_id_tipo_pk" PRIMARY KEY("almacen_id","tipo")
);
--> statement-breakpoint
CREATE TABLE "cotizacion_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"cotizacion_id" integer NOT NULL,
	"producto_id" integer NOT NULL,
	"descripcion" text NOT NULL,
	"cantidad" numeric(14, 3) NOT NULL,
	"precio_unit" numeric(14, 2) NOT NULL,
	"descuento_pct" numeric(5, 2) DEFAULT 0 NOT NULL,
	"iva_pct" numeric(5, 2) DEFAULT 0 NOT NULL,
	"subtotal" numeric(14, 2) NOT NULL,
	"descuento" numeric(14, 2) NOT NULL,
	"iva" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cotizaciones" (
	"id" serial PRIMARY KEY NOT NULL,
	"almacen_id" integer NOT NULL,
	"numero" integer NOT NULL,
	"cliente_id" integer NOT NULL,
	"usuario_id" integer NOT NULL,
	"valida_hasta" date NOT NULL,
	"estado" "estado_cotizacion" DEFAULT 'PENDIENTE' NOT NULL,
	"subtotal" numeric(14, 2) DEFAULT 0 NOT NULL,
	"descuento" numeric(14, 2) DEFAULT 0 NOT NULL,
	"iva" numeric(14, 2) DEFAULT 0 NOT NULL,
	"total" numeric(14, 2) DEFAULT 0 NOT NULL,
	"notas" text DEFAULT '' NOT NULL,
	"anulada_en" timestamp with time zone,
	"motivo_anulacion" text DEFAULT '' NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entrada_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"entrada_id" integer NOT NULL,
	"producto_id" integer NOT NULL,
	"cantidad" numeric(14, 3) NOT NULL,
	"costo_unit" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "entradas" (
	"id" serial PRIMARY KEY NOT NULL,
	"almacen_id" integer NOT NULL,
	"numero" integer NOT NULL,
	"proveedor" text DEFAULT '' NOT NULL,
	"documento_proveedor" text DEFAULT '' NOT NULL,
	"nota" text DEFAULT '' NOT NULL,
	"total" numeric(14, 2) DEFAULT 0 NOT NULL,
	"usuario_id" integer,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "existencias" (
	"id" serial PRIMARY KEY NOT NULL,
	"almacen_id" integer NOT NULL,
	"producto_id" integer NOT NULL,
	"cantidad" numeric(14, 3) DEFAULT 0 NOT NULL,
	"costo_promedio" numeric(14, 2) DEFAULT 0 NOT NULL,
	"precio_venta" numeric(14, 2),
	"stock_minimo" numeric(14, 3) DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "factura_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"factura_id" integer NOT NULL,
	"producto_id" integer NOT NULL,
	"descripcion" text NOT NULL,
	"cantidad" numeric(14, 3) NOT NULL,
	"precio_unit" numeric(14, 2) NOT NULL,
	"descuento_pct" numeric(5, 2) DEFAULT 0 NOT NULL,
	"iva_pct" numeric(5, 2) DEFAULT 0 NOT NULL,
	"subtotal" numeric(14, 2) NOT NULL,
	"descuento" numeric(14, 2) NOT NULL,
	"iva" numeric(14, 2) NOT NULL,
	"total" numeric(14, 2) NOT NULL,
	"costo_unit" numeric(14, 2) DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "factura_pagos" (
	"id" serial PRIMARY KEY NOT NULL,
	"factura_id" integer NOT NULL,
	"metodo" "metodo_pago" NOT NULL,
	"valor" numeric(14, 2) NOT NULL,
	"referencia" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "facturas" (
	"id" serial PRIMARY KEY NOT NULL,
	"almacen_id" integer NOT NULL,
	"caja_id" integer NOT NULL,
	"turno_id" integer NOT NULL,
	"prefijo" text NOT NULL,
	"numero" integer NOT NULL,
	"cliente_id" integer NOT NULL,
	"usuario_id" integer NOT NULL,
	"cotizacion_id" integer,
	"estado" "estado_factura" DEFAULT 'EMITIDA' NOT NULL,
	"subtotal" numeric(14, 2) DEFAULT 0 NOT NULL,
	"descuento" numeric(14, 2) DEFAULT 0 NOT NULL,
	"iva" numeric(14, 2) DEFAULT 0 NOT NULL,
	"total" numeric(14, 2) DEFAULT 0 NOT NULL,
	"costo_total" numeric(14, 2) DEFAULT 0 NOT NULL,
	"recibido" numeric(14, 2) DEFAULT 0 NOT NULL,
	"cambio" numeric(14, 2) DEFAULT 0 NOT NULL,
	"notas" text DEFAULT '' NOT NULL,
	"anulada_por" integer,
	"anulada_en" timestamp with time zone,
	"motivo_anulacion" text DEFAULT '' NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "movimientos" (
	"id" serial PRIMARY KEY NOT NULL,
	"almacen_id" integer NOT NULL,
	"producto_id" integer NOT NULL,
	"tipo" "tipo_movimiento" NOT NULL,
	"cantidad" numeric(14, 3) NOT NULL,
	"costo_unit" numeric(14, 2) DEFAULT 0 NOT NULL,
	"saldo" numeric(14, 3) NOT NULL,
	"factura_id" integer,
	"entrada_id" integer,
	"nota" text DEFAULT '' NOT NULL,
	"usuario_id" integer,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "productos" (
	"id" serial PRIMARY KEY NOT NULL,
	"codigo" text NOT NULL,
	"nombre" text NOT NULL,
	"unidad" text DEFAULT 'UND' NOT NULL,
	"categoria" text DEFAULT '' NOT NULL,
	"precio_venta" numeric(14, 2) DEFAULT 0 NOT NULL,
	"iva_pct" numeric(5, 2) DEFAULT 0 NOT NULL,
	"controla_stock" boolean DEFAULT true NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "productos_codigo_unique" UNIQUE("codigo")
);
--> statement-breakpoint
CREATE TABLE "regiones" (
	"id" serial PRIMARY KEY NOT NULL,
	"nombre" text NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "regiones_nombre_unique" UNIQUE("nombre")
);
--> statement-breakpoint
CREATE TABLE "turnos_caja" (
	"id" serial PRIMARY KEY NOT NULL,
	"caja_id" integer NOT NULL,
	"usuario_id" integer NOT NULL,
	"base_inicial" numeric(14, 2) DEFAULT 0 NOT NULL,
	"abierto_en" timestamp with time zone DEFAULT now() NOT NULL,
	"cerrado_en" timestamp with time zone,
	"efectivo_esperado" numeric(14, 2),
	"efectivo_contado" numeric(14, 2),
	"diferencia" numeric(14, 2),
	"notas" text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "usuarios" (
	"id" serial PRIMARY KEY NOT NULL,
	"nombre" text NOT NULL,
	"usuario" text NOT NULL,
	"clave_hash" text NOT NULL,
	"rol" "rol" NOT NULL,
	"region_id" integer,
	"almacen_id" integer,
	"activo" boolean DEFAULT true NOT NULL,
	"ultimo_ingreso" timestamp with time zone,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usuarios_usuario_unique" UNIQUE("usuario")
);
--> statement-breakpoint
ALTER TABLE "almacenes" ADD CONSTRAINT "almacenes_region_id_regiones_id_fk" FOREIGN KEY ("region_id") REFERENCES "public"."regiones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cajas" ADD CONSTRAINT "cajas_almacen_id_almacenes_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "public"."almacenes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consecutivos" ADD CONSTRAINT "consecutivos_almacen_id_almacenes_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "public"."almacenes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cotizacion_items" ADD CONSTRAINT "cotizacion_items_cotizacion_id_cotizaciones_id_fk" FOREIGN KEY ("cotizacion_id") REFERENCES "public"."cotizaciones"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cotizacion_items" ADD CONSTRAINT "cotizacion_items_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cotizaciones" ADD CONSTRAINT "cotizaciones_almacen_id_almacenes_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "public"."almacenes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cotizaciones" ADD CONSTRAINT "cotizaciones_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cotizaciones" ADD CONSTRAINT "cotizaciones_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entrada_items" ADD CONSTRAINT "entrada_items_entrada_id_entradas_id_fk" FOREIGN KEY ("entrada_id") REFERENCES "public"."entradas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entrada_items" ADD CONSTRAINT "entrada_items_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entradas" ADD CONSTRAINT "entradas_almacen_id_almacenes_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "public"."almacenes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "entradas" ADD CONSTRAINT "entradas_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "existencias" ADD CONSTRAINT "existencias_almacen_id_almacenes_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "public"."almacenes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "existencias" ADD CONSTRAINT "existencias_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "factura_items" ADD CONSTRAINT "factura_items_factura_id_facturas_id_fk" FOREIGN KEY ("factura_id") REFERENCES "public"."facturas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "factura_items" ADD CONSTRAINT "factura_items_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "factura_pagos" ADD CONSTRAINT "factura_pagos_factura_id_facturas_id_fk" FOREIGN KEY ("factura_id") REFERENCES "public"."facturas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facturas" ADD CONSTRAINT "facturas_almacen_id_almacenes_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "public"."almacenes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facturas" ADD CONSTRAINT "facturas_caja_id_cajas_id_fk" FOREIGN KEY ("caja_id") REFERENCES "public"."cajas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facturas" ADD CONSTRAINT "facturas_turno_id_turnos_caja_id_fk" FOREIGN KEY ("turno_id") REFERENCES "public"."turnos_caja"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facturas" ADD CONSTRAINT "facturas_cliente_id_clientes_id_fk" FOREIGN KEY ("cliente_id") REFERENCES "public"."clientes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facturas" ADD CONSTRAINT "facturas_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facturas" ADD CONSTRAINT "facturas_cotizacion_id_cotizaciones_id_fk" FOREIGN KEY ("cotizacion_id") REFERENCES "public"."cotizaciones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "facturas" ADD CONSTRAINT "facturas_anulada_por_usuarios_id_fk" FOREIGN KEY ("anulada_por") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos" ADD CONSTRAINT "movimientos_almacen_id_almacenes_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "public"."almacenes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos" ADD CONSTRAINT "movimientos_producto_id_productos_id_fk" FOREIGN KEY ("producto_id") REFERENCES "public"."productos"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movimientos" ADD CONSTRAINT "movimientos_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "turnos_caja" ADD CONSTRAINT "turnos_caja_caja_id_cajas_id_fk" FOREIGN KEY ("caja_id") REFERENCES "public"."cajas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "turnos_caja" ADD CONSTRAINT "turnos_caja_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuarios" ADD CONSTRAINT "usuarios_region_id_regiones_id_fk" FOREIGN KEY ("region_id") REFERENCES "public"."regiones"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usuarios" ADD CONSTRAINT "usuarios_almacen_id_almacenes_id_fk" FOREIGN KEY ("almacen_id") REFERENCES "public"."almacenes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_almacenes_region" ON "almacenes" USING btree ("region_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_cajas_almacen_nombre" ON "cajas" USING btree ("almacen_id","nombre");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_cotizaciones_numero" ON "cotizaciones" USING btree ("almacen_id","numero");--> statement-breakpoint
CREATE INDEX "idx_cotizaciones_estado" ON "cotizaciones" USING btree ("almacen_id","estado");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_existencias" ON "existencias" USING btree ("almacen_id","producto_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_facturas_numero" ON "facturas" USING btree ("almacen_id","numero");--> statement-breakpoint
CREATE INDEX "idx_facturas_fecha" ON "facturas" USING btree ("almacen_id","creado_en");--> statement-breakpoint
CREATE INDEX "idx_facturas_turno" ON "facturas" USING btree ("turno_id");--> statement-breakpoint
CREATE INDEX "idx_facturas_cotizacion" ON "facturas" USING btree ("cotizacion_id");--> statement-breakpoint
CREATE INDEX "idx_mov_almacen_producto" ON "movimientos" USING btree ("almacen_id","producto_id","creado_en");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_turno_abierto_caja" ON "turnos_caja" USING btree ("caja_id") WHERE cerrado_en IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_turno_abierto_usuario" ON "turnos_caja" USING btree ("usuario_id") WHERE cerrado_en IS NULL;--> statement-breakpoint
CREATE INDEX "idx_usuarios_almacen" ON "usuarios" USING btree ("almacen_id");