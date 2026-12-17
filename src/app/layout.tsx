import type { Metadata } from 'next';
import '@fontsource-variable/inter';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Control de Almacenes', template: '%s · Control de Almacenes' },
  description: 'Inventario y facturación por regiones, almacenes y cajas',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body className="min-h-screen bg-fondo font-sans text-slate-900 antialiased">{children}</body>
    </html>
  );
}
