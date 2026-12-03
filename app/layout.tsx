import type {Metadata, Viewport} from 'next';
import localFont from 'next/font/local';
import './globals.css'; // Global styles
import { PwaClient } from '@/components/pwa/PwaClient';
import { FeedbackProvider } from '@/components/ui/Feedback';
import { ThemeProvider, themeNoFlashScript } from '@/lib/theme';

// Fontes auto-hospedadas (app/fonts, subconjunto latino — cobre o português).
// Antes vinham de next/font/google, que baixa do Google Fonts a cada build e
// quebrava o deploy de forma intermitente no GitHub Actions. Mesmos arquivos,
// pesos e nomes de variável CSS de antes.
// Títulos/headings: Poppins (amigável, arredondada) — mesma família dos PDFs.
const poppins = localFont({
  src: [
    { path: './fonts/poppins-500-latin.woff2', weight: '500', style: 'normal' },
    { path: './fonts/poppins-600-latin.woff2', weight: '600', style: 'normal' },
    { path: './fonts/poppins-700-latin.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-poppins',
  display: 'swap',
});

// Roboto variável (um arquivo atende 400/500/700).
const roboto = localFont({
  src: [{ path: './fonts/roboto-variable-latin.woff2', weight: '400 700', style: 'normal' }],
  variable: '--font-roboto',
  display: 'swap',
});

const montserrat = localFont({
  src: [{ path: './fonts/montserrat-latin.woff2', weight: '700', style: 'normal' }],
  variable: '--font-montserrat',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Fireowl Controls',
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
