'use client';

export function BotonImprimir() {
  return (
    <div className="no-imprimir mb-4 flex justify-center gap-2">
      <button className="btn-primario" onClick={() => window.print()}>Imprimir</button>
      <button className="btn" onClick={() => window.close()}>Cerrar</button>
    </div>
  );
}
