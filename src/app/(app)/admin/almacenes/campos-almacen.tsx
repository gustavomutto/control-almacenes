type A = { id?: number; nombre?: string; regionId?: number; nit?: string; direccion?: string; telefono?: string; prefijoFactura?: string; piePagina?: string; diasValidezCotizacion?: number; permiteNegativos?: boolean; activo?: boolean };

export function CamposAlmacen({ a, regiones }: { a?: A; regiones: { id: number; nombre: string }[] }) {
  return (
    <div className="mb-6 grid gap-x-4 gap-y-5 sm:grid-cols-4">
      {a?.id && <input type="hidden" name="id" value={a.id} />}
      <div className="sm:col-span-2"><label className="etiqueta">Nombre</label><input name="nombre" className="input" defaultValue={a?.nombre} required /></div>
      <div>
        <label className="etiqueta">Región</label>
        <select name="regionId" className="input" defaultValue={a?.regionId} required>
          {regiones.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
        </select>
      </div>
      <div><label className="etiqueta">Prefijo de factura</label><input name="prefijoFactura" className="input" defaultValue={a?.prefijoFactura ?? 'FV'} required /></div>
      <div><label className="etiqueta">NIT</label><input name="nit" className="input" defaultValue={a?.nit} /></div>
      <div className="sm:col-span-2"><label className="etiqueta">Dirección</label><input name="direccion" className="input" defaultValue={a?.direccion} /></div>
      <div><label className="etiqueta">Teléfono</label><input name="telefono" className="input" defaultValue={a?.telefono} /></div>
      <div className="sm:col-span-3"><label className="etiqueta">Pie de página de la factura</label><input name="piePagina" className="input" defaultValue={a?.piePagina} placeholder="Gracias por su compra…" /></div>
      <div><label className="etiqueta">Días de validez de cotización</label><input name="diasValidezCotizacion" type="number" min="1" max="365" className="input" defaultValue={a?.diasValidezCotizacion ?? 15} /></div>
      <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="permiteNegativos" defaultChecked={a?.permiteNegativos} /> Permitir vender sin existencias (inventario negativo)</label>
      {a?.id && <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="activo" defaultChecked={a.activo} /> Activo</label>}
    </div>
  );
}
