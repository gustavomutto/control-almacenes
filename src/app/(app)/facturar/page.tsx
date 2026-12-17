import Link from 'next/link';
import { eq } from 'drizzle-orm';
import { db, schema } from '@/db';
import { catalogoAlmacen } from '@/lib/documentos';
import { turnoAbierto } from '@/lib/facturas';
import { estadoVisible } from '@/lib/cotizaciones';
import { fecha, numeroCotizacion } from '@/lib/formato';
import { requerirPermiso } from '@/lib/usuario';
import { HORARIO_TEXTO, motivoFueraDeHorario } from '@/lib/horario';
import { EditorDocumento, type LineaInicial } from '@/components/editor-documento';
import { Aviso, Encabezado } from '@/components/ui';

export const metadata = { title: 'Facturar' };

export default async function FacturarPage({ searchParams }: { searchParams: Promise<{ cotizacion?: string }> }) {
  const u = await requerirPermiso('facturar');
  const turno = await turnoAbierto(u.id);
  const fuera = motivoFueraDeHorario();
  if (!turno || fuera) {
    return (
      <>
        <Encabezado titulo="Facturar" sub={`Horario de facturación: ${HORARIO_TEXTO}`} />
        <div className="tarjeta max-w-md p-6">
          <p className="mb-4 text-sm text-slate-600">{fuera ?? 'Para facturar primero debes abrir tu caja.'}</p>
          <Link href="/caja" className="btn-primario">{fuera ? 'Ver mi caja' : 'Abrir caja'}</Link>
        </div>
      </>
    );
  }

  const productos = await catalogoAlmacen(db, turno.almacenId);
  const consumidor = await db.query.clientes.findFirst({ where: (c, { eq }) => eq(c.documento, '222222222222') });
  const { cotizacion: cotId } = await searchParams;

  let lineas: LineaInicial[] | undefined;
  let cliente = consumidor ? { id: consumidor.id, nombre: consumidor.nombre, documento: consumidor.documento, tipoDocumento: consumidor.tipoDocumento, telefono: consumidor.telefono } : null;
  let notas = '';
  let titulo = 'Facturar';
  let cotizacionId: number | undefined;
  const avisos: string[] = [];

  if (cotId) {
    const cot = await db.query.cotizaciones.findFirst({
      where: (c, { eq }) => eq(c.id, Number(cotId)),
    });
    if (!cot || cot.almacenId !== turno.almacenId) {
      return <Aviso tipo="error">Esa cotización no existe o es de otro almacén.</Aviso>;
    }
    if (cot.estado !== 'PENDIENTE') {
      return <Aviso tipo="error">La cotización {numeroCotizacion(cot.numero)} está {cot.estado.toLowerCase()}: no se puede facturar.</Aviso>;
    }
    const items = await db.select().from(schema.cotizacionItems).where(eq(schema.cotizacionItems.cotizacionId, cot.id));
    const cl = await db.query.clientes.findFirst({ where: (c, { eq }) => eq(c.id, cot.clienteId) });
    lineas = items.map((i) => ({ productoId: i.productoId, cantidad: i.cantidad, precioUnit: i.precioUnit, descuentoPct: i.descuentoPct }));
    if (cl) cliente = { id: cl.id, nombre: cl.nombre, documento: cl.documento, tipoDocumento: cl.tipoDocumento, telefono: cl.telefono };
    notas = cot.notas;
    cotizacionId = cot.id;
    titulo = `Facturar ${numeroCotizacion(cot.numero)}`;
    avisos.push(`Se cobra con los precios cotizados. Puedes ajustar cantidades o precios antes de cobrar.`);
    if (estadoVisible(cot) === 'VENCIDA') {
      avisos.push(`Esta cotización venció el ${fecha(cot.validaHasta)}. Revisa los precios antes de cobrar.`);
    }
    const porId = new Map(productos.map((p) => [p.id, p]));
    const faltan = items.filter((i) => !porId.has(i.productoId)).map((i) => i.descripcion);
    if (faltan.length) avisos.push(`Estos productos ya no están en el catálogo y se quitaron: ${faltan.join(', ')}.`);
    lineas = lineas.filter((l) => porId.has(l.productoId));
  }

  return (
    <>
      <Encabezado titulo={titulo} sub={`${turno.almacenNombre} · ${turno.cajaNombre}`}>
        {cotizacionId && <Link href="/facturar" className="btn">Cancelar</Link>}
      </Encabezado>
      <EditorDocumento
        key={cotizacionId ?? 'nueva'}
        modo="factura"
        productos={productos}
        clienteInicial={cliente}
        lineasIniciales={lineas}
        notasIniciales={notas}
        cotizacionId={cotizacionId}
        almacenId={turno.almacenId}
        avisos={avisos}
      />
    </>
  );
}
