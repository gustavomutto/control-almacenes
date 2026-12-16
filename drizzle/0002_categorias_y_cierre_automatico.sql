CREATE TABLE "categorias" (
	"id" serial PRIMARY KEY NOT NULL,
	"nombre" text NOT NULL,
	"activo" boolean DEFAULT true NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "categorias_nombre_unique" UNIQUE("nombre")
);
--> statement-breakpoint
ALTER TABLE "productos" ADD COLUMN "categoria_id" integer;--> statement-breakpoint
ALTER TABLE "turnos_caja" ADD COLUMN "cierre_automatico" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "productos" ADD CONSTRAINT "productos_categoria_id_categorias_id_fk" FOREIGN KEY ("categoria_id") REFERENCES "public"."categorias"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Las categorías que ya estaban escritas a mano pasan a la tabla y cada producto queda enlazado.
INSERT INTO "categorias" ("nombre")
SELECT DISTINCT trim("categoria") FROM "productos" WHERE trim("categoria") <> ''
ON CONFLICT ("nombre") DO NOTHING;--> statement-breakpoint
UPDATE "productos" p SET "categoria_id" = c."id" FROM "categorias" c WHERE c."nombre" = trim(p."categoria");
