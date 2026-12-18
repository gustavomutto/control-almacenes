'use strict';
// Base de datos local (SQLite en WebAssembly con sql.js).
// Todo vive en un solo archivo `tienda.db`; después de cada cambio se guarda en disco
// escribiendo primero un archivo temporal y luego renombrándolo, para que un apagón
// nunca deje la base a medio escribir.

const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

let SQL = null;

async function cargarMotor() {
  if (SQL) return SQL;
  const wasm = require.resolve('sql.js/dist/sql-wasm.wasm');
  // En la app instalada el .wasm queda fuera del paquete asar (asarUnpack).
  const ruta = fs.existsSync(wasm) ? wasm : wasm.replace('app.asar', 'app.asar.unpacked');
  SQL = await initSqlJs({ wasmBinary: fs.readFileSync(ruta) });
  return SQL;
}

class BaseDatos {
  constructor(db, archivo) {
    this.db = db;
    this.archivo = archivo;
    this.profundidad = 0;
    this.pendiente = false;
  }

  static async abrir(archivo) {
    const motor = await cargarMotor();
    let db;
    if (archivo && fs.existsSync(archivo)) {
      db = new motor.Database(fs.readFileSync(archivo));
    } else {
      db = new motor.Database();
    }
    const base = new BaseDatos(db, archivo);
    base.db.run('PRAGMA foreign_keys = ON');
    return base;
  }

  all(sql, params = []) {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      const filas = [];
      while (stmt.step()) filas.push(stmt.getAsObject());
      return filas;
    } finally {
      stmt.free();
    }
  }

  get(sql, params = []) {
    return this.all(sql, params)[0];
  }

  valor(sql, params = []) {
    const fila = this.get(sql, params);
    return fila ? Object.values(fila)[0] : undefined;
  }

  run(sql, params = []) {
    this.db.run(sql, params);
    const cambios = this.db.getRowsModified();
    const id = this.valor('SELECT last_insert_rowid() AS id');
    if (this.profundidad === 0) this.guardar();
    else this.pendiente = true;
    return { cambios, id };
  }

  exec(sql) {
    this.db.exec(sql);
    if (this.profundidad === 0) this.guardar();
    else this.pendiente = true;
  }

  // Ejecuta fn dentro de una transacción: o se guarda todo, o nada.
  transaccion(fn) {
    if (this.profundidad > 0) {
      this.profundidad++;
      try { return fn(); } finally { this.profundidad--; }
    }
    this.db.run('BEGIN');
    this.profundidad = 1;
    try {
      const r = fn();
      this.db.run('COMMIT');
      this.profundidad = 0;
      this.guardar();
      return r;
    } catch (e) {
      this.profundidad = 0;
      try { this.db.run('ROLLBACK'); } catch (_) { /* ya estaba cerrada */ }
      this.pendiente = false;
      throw e;
    }
  }

  guardar() {
    this.pendiente = false;
    if (!this.archivo) return;
    const datos = Buffer.from(this.db.export());
    // export() desactiva las llaves foráneas en sql.js; se vuelven a encender.
    this.db.run('PRAGMA foreign_keys = ON');
    const tmp = this.archivo + '.tmp';
    fs.mkdirSync(path.dirname(this.archivo), { recursive: true });
    fs.writeFileSync(tmp, datos);
    fs.renameSync(tmp, this.archivo);
  }

  exportar() {
    const datos = Buffer.from(this.db.export());
    this.db.run('PRAGMA foreign_keys = ON');
    return datos;
  }

  cerrar() {
    if (this.pendiente) this.guardar();
    this.db.close();
  }
}

module.exports = { BaseDatos, cargarMotor };
