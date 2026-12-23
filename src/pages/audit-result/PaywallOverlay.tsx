import { Lock, ArrowRight } from "lucide-react";
import { formatBRL } from "../../services/auditEngine";

interface PaywallOverlayProps {
  lockedOrdersCount: number;
  totalRecoverable: number;
  totalDivergentOrders: number;
  viewMode: "orders" | "skus";
  onOpenCheckout: () => void;
}

export function PaywallOverlay({
  lockedOrdersCount,
  totalRecoverable,
  totalDivergentOrders,
  viewMode,
  onOpenCheckout,
}: PaywallOverlayProps) {
  return (
    <div className="relative border-t border-[#b9bbc6] min-h-[280px]">
      {/* Esqueleto puramente decorativo — nenhum valor real ou ID de pedido vai para o DOM */}
      <div
        aria-hidden="true"
        className="divide-y divide-[#b9bbc6] select-none pointer-events-none opacity-45"
      >
        {Array.from({
          length: Math.min(6, lockedOrdersCount),
        }).map((_, idx) => (
          <div key={idx} className="p-5 sm:p-6 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="w-8 h-8 rounded-[6px] bg-[#f3f3f7] border border-[#b9bbc6] text-[#6f737b] text-xs font-semibold flex items-center justify-center">
                <Lock className="w-3.5 h-3.5" />
              </span>
              <div className="space-y-1.5">
                <div className="h-3.5 w-32 rounded-[4px] bg-[#d9dbe3]" />
                <div className="h-2.5 w-24 rounded-[4px] bg-[#e9eaef]" />
              </div>
            </div>
            <div className="h-5 w-20 rounded-[4px] bg-[#d9dbe3]" />
            <div className="hidden sm:block h-8 w-36 rounded-[10px] bg-[#f3f3f7] border border-[#b9bbc6]" />
          </div>
        ))}
      </div>

      {/* Card de Conversão sobre o Blur com Botão Ember */}
      <div className="absolute inset-0 bg-gradient-to-t from-white via-white/95 to-white/70 backdrop-blur-xs flex flex-col items-center justify-center p-6 text-center">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[-0.01em] px-3 py-1 rounded-[6px] bg-[#f3f3f7] text-[#000000] border border-[#b9bbc6] mb-2">
          <Lock className="w-3.5 h-3.5 text-[#ff5900]" />
          +{lockedOrdersCount} pedidos da sua lista aguardando liberação do estorno
        </span>

        <h3 className="text-2xl sm:text-3xl font-semibold text-[#000000] tracking-[-0.025em] max-w-lg tabular-nums">
          Receba esses {formatBRL(totalRecoverable)} de volta no seu caixa
        </h3>
        <p className="text-xs sm:text-sm text-[#60646c] max-w-md mt-2 leading-relaxed font-normal tracking-[-0.01em]">
          {viewMode === "orders"
            ? `Desbloqueie o número de todos os ${totalDivergentOrders} pedidos, os produtos afetados e o texto pronto de contestação para pedir o estorno imediato no suporte.`
            : "Desbloqueie o relatório completo para visualizar o diagnóstico de sangria de todos os anúncios e SKUs da sua loja."}
        </p>

        <button
          type="button"
          onClick={onOpenCheckout}
          className="mt-6 py-3.5 px-8 w-full sm:w-auto rounded-[12px] bg-[#ff5900] hover:bg-[#e04f00] text-white font-semibold text-sm tracking-[-0.01em] transition-all flex items-center justify-center gap-2 cursor-pointer"
        >
          <span>Desbloquear Relatório Completo ({totalDivergentOrders} Pedidos)</span>
          <ArrowRight className="w-4 h-4 text-white" />
        </button>
        <p className="text-xs text-[#60646c] mt-2 tracking-[-0.01em]">
          Liberação automática em segundos via Pix, cancele quando quiser com 1 clique
        </p>
      </div>
    </div>
  );
}
