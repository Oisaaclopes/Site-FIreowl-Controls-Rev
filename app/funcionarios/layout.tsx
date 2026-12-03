import type { Metadata } from 'next';
import './funcionarios.css';

export const metadata: Metadata = {
  title: 'CoreOwl — Área do Funcionário',
  // Nome do sistema/app instalado: CoreOwl (a empresa continua Fireowl Controls).
  applicationName: 'CoreOwl',
  appleWebApp: { capable: true, title: 'CoreOwl', statusBarStyle: 'default' },
  description:
    'Sistema de Gestão Integrado — CRM, Contratos, Ordens de Serviço, Ativos, Ponto Eletrônico e Relatório Técnico SDAI',
  // Ícones CoreOwl (?v=2 fura o cache de favicon do navegador).
  icons: {
    icon: [
      { url: '/brand/coreowl-favicon.svg?v=2', type: 'image/svg+xml' },
      { url: '/icons/favicon-32.png?v=2', sizes: '32x32', type: 'image/png' },
      { url: '/favicon.ico?v=2', sizes: '16x16 32x32 48x48' },
    ],
    apple: { url: '/icons/apple-touch-icon.png?v=2', sizes: '180x180' },
  },
};

export default function FuncionariosLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      {/* Fontes específicas do sistema de gestão (Plus Jakarta Sans / Roboto Mono / Material Symbols).
          O Next.js hoista estas tags <link> para o <head>. */}
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link
        rel="preconnect"
        href="https://fonts.gstatic.com"
        crossOrigin="anonymous"
      />
      <link
        href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&family=Roboto+Mono:wght@400;500;600;700&display=swap"
        rel="stylesheet"
      />
      <link
        href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200"
        rel="stylesheet"
      />
      <div className="min-h-screen bg-surface-2 font-body-md text-[#131c28]">
        {children}
      </div>
    </>
  );
}
