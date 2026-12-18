/**
 * Datos iniciales. Se puede correr las veces que sea: no duplica nada.
 *
 *  - Siempre: el administrador (ADMIN_USUARIO / ADMIN_CLAVE) y el cliente «Consumidor final».
 *  - Si hay ADMIN2_CLAVE: el administrador de ventas (ADMIN2_USUARIO, por defecto «admin2»),
 *    que solo ve el dinero vendido.
 *  - Con SEED_DEMO=true: regiones Santa Marta y Valledupar, dos almacenes con sus cajas,
 *    un contador, cajeros, productos y existencias para probar.
 */
import bcrypt from 'bcryptjs';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
});
const db = drizzle(pool, { schema });
const { regiones, almacenes, cajas, usuarios, clientes, productos, existencias } = schema;

async function asegurarUsuario(datos: {
  usuario: string;
  nombre: string;
  clave: string;
  rol: 'ADMIN' | 'CONTADOR' | 'CAJERO' | 'VENTAS';
  almacenId?: number;
  regionId?: number;
}) {
  const [ya] = await db.select({ id: usuarios.id }).from(usuarios).where(eq(usuarios.usuario, datos.usuario));
  if (ya) return ya.id;
  const [u] = await db
    .insert(usuarios)
    .values({
      usuario: datos.usuario,
      nombre: datos.nombre,
      claveHash: await bcrypt.hash(datos.clave, 10),
      rol: datos.rol,
      almacenId: datos.almacenId ?? null,
      regionId: datos.regionId ?? null,
    })
    .returning({ id: usuarios.id });
  console.log(`  usuario creado: ${datos.usuario} (${datos.rol})`);
  return u.id;
}

async function asegurarRegion(nombre: string) {
  const [ya] = await db.select().from(regiones).where(eq(regiones.nombre, nombre));
  if (ya) return ya.id;
  const [r] = await db.insert(regiones).values({ nombre }).returning();
  return r.id;
}

async function asegurarAlmacen(nombre: string, regionId: number, prefijo: string, cajasNombres: string[]) {
  let [a] = await db.select().from(almacenes).where(eq(almacenes.nombre, nombre));
  if (!a) {
    [a] = await db
      .insert(almacenes)
      .values({ nombre, regionId, prefijoFactura: prefijo, nit: '900.000.000-0', direccion: 'Calle 1 # 2-3', telefono: '300 000 0000' })
      .returning();
    for (const c of cajasNombres) await db.insert(cajas).values({ almacenId: a.id, nombre: c });
  }
  return a.id;
}

async function main() {
  console.log('Seed…');
  const adminId = await asegurarUsuario({
    usuario: process.env.ADMIN_USUARIO || 'admin',
    nombre: 'Administrador',
    clave: process.env.ADMIN_CLAVE || 'Admin123*',
    rol: 'ADMIN',
  });

  // Clave olvidada: con ADMIN_RESTABLECER=true el administrador vuelve a quedar con ADMIN_CLAVE
  // (y activo). Hay que volver a ponerla en false después, o se restablece en cada despliegue.
  if (process.env.ADMIN_RESTABLECER === 'true') {
    if (!process.env.ADMIN_CLAVE) throw new Error('ADMIN_RESTABLECER=true necesita ADMIN_CLAVE');
    await db
      .update(usuarios)
      .set({ claveHash: await bcrypt.hash(process.env.ADMIN_CLAVE, 10), activo: true })
      .where(eq(usuarios.id, adminId));
    console.log(`  clave del administrador restablecida (${process.env.ADMIN_USUARIO || 'admin'})`);
  }

  if (process.env.ADMIN2_CLAVE) {
    await asegurarUsuario({
      usuario: process.env.ADMIN2_USUARIO || 'admin2',
      nombre: 'Administrador de ventas',
      clave: process.env.ADMIN2_CLAVE,
      rol: 'VENTAS',
    });
  }

  const [cf] = await db.select().from(clientes).where(eq(clientes.documento, '222222222222'));
  if (!cf) {
    await db.insert(clientes).values({ tipoDocumento: 'CC', documento: '222222222222', nombre: 'Consumidor final' });
  }

  if (process.env.SEED_DEMO === 'true') {
    const sm = await asegurarRegion('Santa Marta');
    const vp = await asegurarRegion('Valledupar');
    const a1 = await asegurarAlmacen('Santa Marta Centro', sm, 'SMC', ['Caja 1', 'Caja 2']);
    const a2 = await asegurarAlmacen('Santa Marta Rodadero', sm, 'SMR', ['Caja 1']);
    const a3 = await asegurarAlmacen('Valledupar Principal', vp, 'VUP', ['Caja 1', 'Caja 2']);

    await asegurarUsuario({ usuario: 'ventas', nombre: 'Administrador de ventas (demo)', clave: 'Demo123*', rol: 'VENTAS' });
    await asegurarUsuario({ usuario: 'contador', nombre: 'Contador general', clave: 'Demo123*', rol: 'CONTADOR' });
    await asegurarUsuario({ usuario: 'contador.vup', nombre: 'Contador Valledupar', clave: 'Demo123*', rol: 'CONTADOR', regionId: vp });
    await asegurarUsuario({ usuario: 'cajero.smc', nombre: 'Cajero Santa Marta Centro', clave: 'Demo123*', rol: 'CAJERO', almacenId: a1 });
    await asegurarUsuario({ usuario: 'cajero.smr', nombre: 'Cajero Rodadero', clave: 'Demo123*', rol: 'CAJERO', almacenId: a2 });
    await asegurarUsuario({ usuario: 'cajero.vup', nombre: 'Cajero Valledupar', clave: 'Demo123*', rol: 'CAJERO', almacenId: a3 });

    const categoria = async (nombre: string) => {
      const [ya] = await db.select().from(schema.categorias).where(eq(schema.categorias.nombre, nombre));
      if (ya) return ya.id;
      const [c] = await db.insert(schema.categorias).values({ nombre }).returning();
      return c.id;
    };
    const demo: [string, string, string, number, number, number, string][] = [
      // código, nombre, unidad, precio venta (sin IVA), IVA %, costo, categoría
      ['LAM-PVC-6', 'Lámina PVC 6 m', 'UND', 48000, 19, 31000, 'Cielos rasos'],
      ['CORN-PVC', 'Cornisa PVC', 'UND', 9000, 19, 5200, 'Cielos rasos'],
      ['OMEGA-3', 'Omega galvanizada 3 m', 'UND', 7500, 19, 4600, 'Perfilería'],
      ['TORN-6', 'Tornillo drywall 6x1', 'UND', 80, 19, 35, 'Tornillería'],
      ['TUBO-12', 'Tubo PVC presión 1/2"', 'UND', 12500, 19, 8100, 'Tubería'],
      ['CEM-50', 'Cemento gris 50 kg', 'BULTO', 32000, 0, 27500, 'Construcción'],
    ];
    for (const [codigo, nombre, unidad, precio, iva, costo, cat] of demo) {
      let [p] = await db.select().from(productos).where(eq(productos.codigo, codigo));
      if (!p) {
        [p] = await db.insert(productos).values({ codigo, nombre, unidad, precioVenta: precio, ivaPct: iva, categoriaId: await categoria(cat) }).returning();
        for (const almacenId of [a1, a2, a3]) {
          await db.insert(existencias).values({ almacenId, productoId: p.id, cantidad: 100, costoPromedio: costo });
          await db.insert(schema.movimientos).values({
            almacenId,
            productoId: p.id,
            tipo: 'ENTRADA',
            cantidad: 100,
            costoUnit: costo,
            saldo: 100,
            nota: 'Inventario inicial (demo)',
            usuarioId: adminId,
          });
        }
      }
    }
    console.log('  datos de prueba listos (clave de los usuarios demo: Demo123*)');
  }

  await pool.end();
  console.log('Seed terminado.');
}

main().catch(async (err) => {
  console.error(err);
  await pool.end();
  process.exit(1);
});
