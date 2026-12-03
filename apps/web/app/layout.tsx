import type { Metadata, Viewport } from 'next';
import './globals.css';
import { Providers } from '@/lib/providers';
import { AuthProvider } from '@/lib/auth';
import { ToastProvider } from '@/components/toast';

export const metadata: Metadata = {
  title: {
    default: 'SupplySphere',
    template: '%s · SupplySphere',
  },
  description:
    'Procurement, warehouse, production planning and quality management platform for manufacturers.',
  applicationName: 'SupplySphere',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: '#0c5652',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>
          <AuthProvider>
            <ToastProvider>{children}</ToastProvider>
          </AuthProvider>
        </Providers>
      </body>
    </html>
  );
}
