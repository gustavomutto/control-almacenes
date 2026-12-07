/* Una sola vez: las variantes que solo son colores pasan a ser un producto que se vende por color.
   Uso: node src/db/juntar_colores.js "PVC,WPC,UV,PERFILERIA,ROLLOS"
   Toma cada producto base de esas categorías y junta sus variantes (ver catalogo.juntarEnColores). */
require('dotenv').config();
const pool = require('./pool');
const cat = require('../lib/catalogo');

(async () => {
  const categorias = String(process.argv[2] || '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  if (!categorias.length) throw new Error('Indica las categorías, separadas por coma.');
  const { rows: admin } = await pool.query("SELECT id FROM usuarios WHERE rol = 'admin' ORDER BY id LIMIT 1");
  const { rows: bases } = await pool.query(
    `SELECT c.base, g.nombre AS categoria, COUNT(*)::int AS n
       FROM catalogo c JOIN categorias g ON g.id = c.categoria_id
      WHERE c.activo AND c.base IS NOT NULL AND upper(g.nombre) = ANY($1::text[])
      GROUP BY c.base, g.nombre HAVING COUNT(*) > 1 ORDER BY g.nombre, c.base`,
    [categorias.map((x) => x.toUpperCase())]
  );
  let ok = 0;
  for (const b of bases) {
    try {
      const r = await cat.juntarEnColores(pool, { base: b.base, usuarioId: admin.length ? admin[0].id : null });
      console.log(`OK  ${b.categoria} · ${r.nombre}: colores ${r.colores.join(', ')} (${r.juntadas + 1} variantes)`);
      ok++;
    } catch (err) {
      console.log(`NO  ${b.categoria} · ${b.base}: ${err.message}`);
    }
  }
  console.log(`\n${ok} de ${bases.length} productos quedaron con colores.`);
  await pool.end();
})().catch(async (err) => {
  console.error('Error:', err.message);
  await pool.end();
  process.exit(1);
});
