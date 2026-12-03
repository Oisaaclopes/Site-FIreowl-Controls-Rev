import React from 'react';

/**
 * Símbolo "CO" da CoreOwl (identidade do sistema de funcionários).
 * Arquivo quadrado com fundo azul-marinho próprio: funciona em fundo claro e
 * escuro. Ajuste só o tamanho via className (o SVG mantém a proporção 1:1).
 * Documentos e evidências continuam com a marca da empresa (OfficialLogo).
 */
export const CoreOwlSymbol = ({ className = 'w-12 h-12' }: { className?: string }) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img src="/brand/coreowl-simbolo.svg" alt="CoreOwl" className={`object-contain ${className}`} draggable={false} />
);
