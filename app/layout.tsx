import type {Metadata, Viewport} from 'next';
import { Poppins, Roboto, Montserrat } from 'next/font/google';
import './globals.css'; // Global styles
import { PwaClient } from '@/components/pwa/PwaClient';
import { FeedbackProvider } from '@/components/ui/Feedback';
import { ThemeProvider, themeNoFlashScript } from '@/lib/theme';

// Títulos/headings: Poppins (amigável, arredondada) — mesma família dos PDFs.
// Substitui o antigo Oswald (condensado/industrial, aspecto "quadriculado").
const poppins = Poppins({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-poppins',
  display: 'swap',
});

const roboto = Roboto({
  subsets: ['latin'],
  weight: ['400', '500', '700'],
  variable: '--font-roboto',
  display: 'swap',
});

const montserrat = Montserrat({
  subsets: ['latin'],
  weight: ['700'],
  variable: '--font-montserrat',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Fireowl Guardian',
  description: 'Soluções corporativas completas em automação predial, alarmes de incêndio, CFTV de alta resolução e sistemas avançados de controle de acesso para empresas de alta confiança técnica.',
  manifest: '/manifest.webmanifest',
  applicationName: 'Fireowl Controls',
  // Nome do app instalado (iOS): identidade oficial Fireowl Controls (§7).
  appleWebApp: { capable: true, title: 'Fireowl Controls', statusBarStyle: 'default' },
  // iOS < 16.4 não lê o manifest: garante o modo standalone via meta legado da Apple.
  other: { 'apple-mobile-web-app-capable': 'yes' },
  // Site institucional (/) mantém o favicon da empresa Fireowl Controls.
  // O sistema (/funcionarios) sobrescreve com os ícones CoreOwl no próprio layout.
  icons: {
    icon: [{ url: '/brand/fireowl-icon.svg?v=2', type: 'image/svg+xml' }],
    apple: '/brand/fireowl-apple-touch-icon.png?v=2',
  },
};

export const viewport: Viewport = { themeColor: '#1A1A72', viewportFit: 'cover' };

const buildSha = process.env.NEXT_PUBLIC_BUILD_SHA?.slice(0, 7) || 'local';

export default function RootLayout({children}: {children: React.ReactNode}) {
  return (
    <html lang="pt-BR" className={`${poppins.variable} ${roboto.variable} ${montserrat.variable}`} suppressHydrationWarning>
      <head>
        {/* Aplica o tema antes da primeira pintura (sem flash). */}
        <script dangerouslySetInnerHTML={{ __html: themeNoFlashScript }} />
      </head>
      <body suppressHydrationWarning className="bg-bg antialiased text-fg">
        <ThemeProvider>
          <FeedbackProvider>{children}</FeedbackProvider>
        </ThemeProvider>
        <PwaClient />
        <div
          aria-label="Versão de QA do build"
          style={{ position: 'fixed', right: 4, bottom: 2, zIndex: 9999, fontSize: 9, lineHeight: 1, opacity: 0.45, pointerEvents: 'none' }}
        >
          BUILD QA: {buildSha} · SDAI PANEL V2
        </div>
      </body>
    </html>
  );
}
