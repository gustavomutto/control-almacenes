import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Railway ejecuta `next start`; `standalone` no hace falta.
  poweredByHeader: false,
  serverExternalPackages: ['pg'],
};

export default nextConfig;
