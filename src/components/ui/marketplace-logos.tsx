import React from "react";
import { cn } from "@/lib/utils";

interface LogoProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  className?: string;
  variant?: "icon" | "full";
}

/**
 * Logo Oficial do Mercado Livre utilizando a imagem em anexo.
 */
export function MercadoLivreLogo({
  className,
  _variant = "icon",
  alt = "Mercado Livre",
  ...props
}: LogoProps & { _variant?: "icon" | "full" }) {
  return (
    <img
      src="/logos/mercadolivre.png"
      alt={alt}
      loading="lazy"
      className={cn("object-contain shrink-0 select-none", className)}
      {...props}
    />
  );
}

/**
 * Logo Oficial da Shopee utilizando a imagem em anexo.
 */
export function ShopeeLogo({
  className,
  _variant = "icon",
  alt = "Shopee",
  ...props
}: LogoProps & { _variant?: "icon" | "full" }) {
  return (
    <img
      src="/logos/shopee.png"
      alt={alt}
      loading="lazy"
      className={cn("object-contain shrink-0 select-none", className)}
      {...props}
    />
  );
}

/**
 * Logo Minimalista da Amazon (ícone SVG inline sem dependência externa).
 */
export function AmazonLogo({
  className,
}: {
  className?: string;
}) {
  return (
    <span
      aria-label="Amazon"
      className={cn(
        "inline-flex items-center justify-center rounded-[4px] bg-[#232f3e] text-[#ff9900] font-bold text-[10px] leading-none shrink-0 select-none",
        className
      )}
    >
      a
    </span>
  );
}

/**
 * Componente unificado para renderizar o logo da plataforma correspondente.
 */
export function MarketplaceBadgeLogo({
  platform,
  variant = "icon",
  className,
  ...props
}: LogoProps & { platform: "mercadolivre" | "shopee" | "amazon" | string }) {
  if (platform === "mercadolivre" || platform === "Mercado Livre") {
    return <MercadoLivreLogo variant={variant} className={className} {...props} />;
  }
  if (platform === "amazon" || platform === "Amazon") {
    return <AmazonLogo className={className} />;
  }
  return <ShopeeLogo variant={variant} className={className} {...props} />;
}

/**
 * Logo Oficial da ConfereAI utilizando a imagem oficial enviada.
 */
export function ConfereAiLogo({
  className,
  alt = "ConfereAI",
  ...props
}: React.ImgHTMLAttributes<HTMLImageElement>) {
  return (
    <img
      src="/logos/confereai.png"
      alt={alt}
      loading="eager"
      className={cn("object-contain shrink-0 select-none", className)}
      {...props}
    />
  );
}

/**
 * Símbolo e Ícone Miniatura Oficial da ConfereAI.
 */
export function ConfereAiSymbol({
  className,
  alt = "ConfereAI",
  ...props
}: React.ImgHTMLAttributes<HTMLImageElement>) {
  return (
    <img
      src="/logos/confereai-symbol.png"
      alt={alt}
      loading="eager"
      className={cn("object-contain shrink-0 select-none", className)}
      {...props}
    />
  );
}
