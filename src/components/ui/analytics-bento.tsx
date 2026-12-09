import * as React from "react";
import {
  TrendingUp,
  Package,
  Percent,
  RotateCcw,
  Clock,
  AlertTriangle,
  ArrowUpRight,
  ShieldCheck,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { formatBRL } from "@/services/auditEngine";
import { MercadoLivreLogo, ShopeeLogo, AmazonLogo } from "./marketplace-logos";

interface AnalyticsBentoProps {
  totalRecoverable: number;
  freteRecoverable: number;
  comissaoRecoverable: number;
  devolucaoRecoverable: number;
  totalOrdersAnalyzed: number;
  totalDivergentOrders: number;
  platform: "mercadolivre" | "shopee" | "amazon";
  topDivergentOrders?: {
    orderId: string;
    sku: string;
    expectedAmount: number;
    chargedAmount: number;
    recoverableAmount: number;
    errorType?: "frete" | "comissao" | "devolucao";
  }[];
  className?: string;
}

export function AnalyticsBento({
  totalRecoverable,
  freteRecoverable,
  comissaoRecoverable,
  devolucaoRecoverable,
  totalOrdersAnalyzed,
  totalDivergentOrders,
  platform,
  topDivergentOrders,
  className,
}: AnalyticsBentoProps) {
  const [hoveredPoint, setHoveredPoint] = React.useState<number | null>(null);

  const fretePct = totalRecoverable > 0 ? Math.round((freteRecoverable / totalRecoverable) * 100) : 0;
  const comissaoPct = totalRecoverable > 0 ? Math.round((comissaoRecoverable / totalRecoverable) * 100) : 0;
  const devolucaoPct = totalRecoverable > 0 ? 100 - fretePct - comissaoPct : 0;

  // Prepara os 5 maiores pedidos divergentes reais para alimentar o gráfico
  const chartOrders = React.useMemo(() => {
    if (topDivergentOrders && topDivergentOrders.length > 0) {
      return topDivergentOrders.slice(0, 5);
    }
    return [];
  }, [topDivergentOrders]);

  const divergenceRatePct =
    totalOrdersAnalyzed > 0
      ? ((totalDivergentOrders / totalOrdersAnalyzed) * 100).toFixed(1).replace(".", ",")
      : "0,0";
  const avgRecoverablePerOrder =
    totalDivergentOrders > 0 ? totalRecoverable / totalDivergentOrders : 0;

  const maxCharged = chartOrders.length > 0 ? Math.max(...chartOrders.map((o) => o.chargedAmount), 1) : 1;
  const avgExpected = chartOrders.length > 0
    ? chartOrders.reduce((acc, o) => acc + o.expectedAmount, 0) / chartOrders.length
    : 0;
  const maxChargedValue = chartOrders.length > 0 ? Math.max(...chartOrders.map((o) => o.chargedAmount), 0) : 0;

  const platformLabel =
    platform === "mercadolivre"
      ? "Mercado Livre"
      : platform === "amazon"
        ? "Amazon"
        : "Shopee";

  const hoveredOrder = hoveredPoint !== null ? chartOrders[hoveredPoint] : null;

  return (
    <div className={cn("grid grid-cols-1 lg:grid-cols-12 gap-4", className)}>
      {/* =========================================================================
          TILE 1: HISTÓRICO DE FRETE POR PRODUTO (Col 7)
          ========================================================================= */}
      <div className="lg:col-span-7 bg-[#ffffff] rounded-[12px] p-6 sm:p-7 border border-[#b9bbc6] flex flex-col justify-between">
        <div>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              {platform === "mercadolivre" ? (
                <MercadoLivreLogo className="w-4 h-4 rounded-[4px]" />
              ) : platform === "amazon" ? (
                <AmazonLogo className="w-4 h-4" />
              ) : (
                <ShopeeLogo className="w-4 h-4 rounded-[4px]" />
              )}
              <span className="text-xs font-semibold uppercase tracking-[-0.01em] text-[#60646c]">
                Maiores Cobranças a Maior: {platformLabel}
              </span>
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[-0.01em] px-2.5 py-1 rounded-[6px] bg-[#000000] text-white self-start sm:self-auto">
              <AlertTriangle className="w-3 h-3 text-[#ff5900]" />
              {hoveredOrder
                ? `Pedido #${hoveredOrder.orderId}: +${formatBRL(hoveredOrder.recoverableAmount)} a maior`
                : chartOrders.length > 0
                  ? `Top ${chartOrders.length} ${chartOrders.length === 1 ? "Pedido Visível" : "Pedidos Visíveis"}`
                  : "Sem Divergências"}
            </span>
          </div>

          <div className="flex flex-wrap items-baseline gap-2 sm:gap-3 mt-1">
            <span className="text-3xl sm:text-5xl font-semibold tracking-[-0.025em] text-[#000000]">
              {formatBRL(totalRecoverable)}
            </span>
            <span className="text-xs font-semibold text-[#000000] bg-[#f3f3f7] px-2.5 py-1 rounded-[6px] border border-[#b9bbc6]">
              +{totalDivergentOrders} Cobranças a Maior
            </span>
          </div>
          <p className="text-xs text-[#60646c] mt-1.5 font-normal leading-relaxed tracking-[-0.01em]">
            Auditamos <strong className="text-[#000000] font-semibold">{totalOrdersAnalyzed} pedidos</strong> da sua conta. Comparativo entre o valor contratual esperado e o valor efetivamente cobrado nos pedidos liberados.
          </p>
        </div>

        {/* Gráfico de Barras Comparativo (Esperado vs Cobrado) com rótulos reais */}
        {chartOrders.length > 0 ? (
          <div className="my-5 space-y-3">
            <div className="space-y-2.5">
              {chartOrders.map((order, idx) => {
                const expectedPct = Math.min(100, Math.max(6, Math.round((order.expectedAmount / maxCharged) * 100)));
                const chargedPct = Math.min(100, Math.max(expectedPct + 4, Math.round((order.chargedAmount / maxCharged) * 100)));
                const isHovered = hoveredPoint === idx;

                return (
                  <div
                    key={order.orderId || idx}
                    onMouseEnter={() => setHoveredPoint(idx)}
                    onMouseLeave={() => setHoveredPoint(null)}
                    className={cn(
                      "p-2.5 rounded-[8px] border transition-colors",
                      isHovered
                        ? "bg-[#f3f3f7] border-[#000000]"
                        : "bg-[#ffffff] border-[#b9bbc6]/70"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs mb-1.5">
                      <span className="font-semibold text-[#000000] truncate">
                        #{order.orderId}
                        <span className="text-[#60646c] font-normal ml-1.5">({order.sku})</span>
                      </span>
                      <span className="font-semibold text-[#ff5900] shrink-0">
                        +{formatBRL(order.recoverableAmount)}
                      </span>
                    </div>

                    <div className="relative h-2.5 w-full rounded-[4px] bg-[#f3f3f7] overflow-hidden">
                      <div
                        className="absolute inset-y-0 left-0 rounded-[4px] bg-[#ff5900]/85 transition-all"
                        style={{ width: `${chargedPct}%` }}
                        title={`Cobrado: ${formatBRL(order.chargedAmount)}`}
                      />
                      <div
                        className="absolute inset-y-0 left-0 rounded-[4px] bg-[#000000] transition-all"
                        style={{ width: `${expectedPct}%` }}
                        title={`Esperado: ${formatBRL(order.expectedAmount)}`}
                      />
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-[#60646c] mt-1">
                      <span>Esperado: {formatBRL(order.expectedAmount)}</span>
                      <span>Cobrado: <strong className="text-[#000000]">{formatBRL(order.chargedAmount)}</strong></span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Legenda com valores reais */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs text-[#60646c] pt-2 border-t border-[#b9bbc6]">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-[2px] bg-[#000000]" /> Valor Esperado (Média: {formatBRL(avgExpected)})
              </span>
              <span className="flex items-center gap-1.5 text-[#000000] font-medium">
                <span className="w-2.5 h-2.5 rounded-[2px] bg-[#ff5900]" /> Excedente Cobrado a Maior (Pico: {formatBRL(maxChargedValue)})
              </span>
            </div>
          </div>
        ) : (
          <div className="my-5 p-4 rounded-[12px] bg-[#f3f3f7] border border-[#b9bbc6] text-xs text-[#60646c] text-center">
            Nenhuma divergência financeira acima das margens de tolerância foi encontrada neste extrato.
          </div>
        )}

        <div className="pt-2.5 border-t border-[#b9bbc6] flex items-center justify-between text-xs text-[#60646c]">
          <span>Conferência automática por pedido e anúncio</span>
          <span className="font-semibold text-[#000000]">Conferência Concluída</span>
        </div>
      </div>

      {/* =========================================================================
          TILE 2: DISTRIBUIÇÃO DOS VAZAMENTOS (Col 5)
          ========================================================================= */}
      <div className="lg:col-span-5 bg-[#ffffff] rounded-[12px] p-6 sm:p-7 border border-[#b9bbc6] flex flex-col justify-between">
        <div>
          <span className="text-xs font-semibold uppercase tracking-[-0.01em] text-[#60646c]">
            Divisão dos Valores a Recuperar
          </span>
          <h3 className="text-base font-semibold text-[#000000] tracking-[-0.01em] mt-1">
            Origem do Dinheiro a Recuperar
          </h3>
        </div>

        {/* Blocos Visuais Proporcionais em Fog com 12px de raio */}
        <div className="my-4 space-y-2">
          {/* Bloco 1: Frete e Peso Cobrados a Maior */}
          <div className="p-3.5 rounded-[12px] bg-[#f3f3f7] border border-[#b9bbc6] flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-[6px] bg-[#ffffff] border border-[#b9bbc6] text-[#000000] flex items-center justify-center">
                <Package className="w-4 h-4 text-[#ff5900]" />
              </div>
              <div>
                <span className="text-xs font-semibold text-[#000000] block tracking-[-0.01em]">
                  Frete e Peso Cobrados a Mais
                </span>
                <span className="text-[11px] text-[#60646c]">
                  {fretePct}% do total identificado
                </span>
              </div>
            </div>
            <span className="text-xs font-semibold text-[#000000]">
              {formatBRL(freteRecoverable)}
            </span>
          </div>

          {/* Bloco 2: Comissões */}
          <div className="p-3.5 rounded-[12px] bg-[#f3f3f7] border border-[#b9bbc6] flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-[6px] bg-[#ffffff] border border-[#b9bbc6] text-[#000000] flex items-center justify-center">
                <Percent className="w-4 h-4 text-[#ff5900]" />
              </div>
              <div>
                <span className="text-xs font-semibold text-[#000000] block tracking-[-0.01em]">
                  Comissão Cobrada Acima da Tabela
                </span>
                <span className="text-[11px] text-[#60646c]">
                  {comissaoPct}% das divergências
                </span>
              </div>
            </div>
            <span className="text-xs font-semibold text-[#000000]">
              {formatBRL(comissaoRecoverable)}
            </span>
          </div>

          {/* Bloco 3: Devoluções */}
          <div className="p-3.5 rounded-[12px] bg-[#f3f3f7] border border-[#b9bbc6] flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-[6px] bg-[#ffffff] border border-[#b9bbc6] text-[#000000] flex items-center justify-center">
                <RotateCcw className="w-4 h-4 text-[#ff5900]" />
              </div>
              <div>
                <span className="text-xs font-semibold text-[#000000] block tracking-[-0.01em]">
                  Devoluções que Deixaram Prejuízo
                </span>
                <span className="text-[11px] text-[#60646c]">
                  {devolucaoPct}% de estornos pendentes
                </span>
              </div>
            </div>
            <span className="text-xs font-semibold text-[#000000]">
              {formatBRL(devolucaoRecoverable)}
            </span>
          </div>
        </div>

        <div className="text-xs text-[#60646c] flex items-center justify-between pt-2 border-t border-[#b9bbc6]">
          <span>Tabelas Oficiais 2026</span>
          <span className="font-semibold text-[#000000]">Contestação Comprovada</span>
        </div>
      </div>

      {/* =========================================================================
          TILE 3: TEMPO MÉDIO DE ESTORNO (Col 4)
          ========================================================================= */}
      <div className="col-span-1 sm:col-span-6 lg:col-span-4 bg-[#ffffff] rounded-[12px] p-6 border border-[#b9bbc6] flex flex-col justify-between">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-[-0.01em] text-[#60646c]">
            Agilidade de Reembolso
          </span>
          <Clock className="w-4 h-4 text-[#ff5900]" />
        </div>

        <div className="my-3">
          <span className="text-3xl font-semibold text-[#000000] tracking-[-0.025em] block">48 a 72h</span>
          <span className="text-xs text-[#60646c] font-normal mt-1 block leading-relaxed tracking-[-0.01em]">
            Prazo médio para o marketplace estornar o valor diretamente no seu saldo após você enviar a contestação no chat de suporte.
          </span>
        </div>

        <div className="p-3 bg-[#f3f3f7] rounded-[6px] border border-[#b9bbc6] text-xs text-[#000000] flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-[#ff5900] shrink-0" />
          <span>Mensagem pronta com dados exigidos pelo suporte</span>
        </div>
      </div>

      {/* =========================================================================
          TILE 4: IMPACTO NA MARGEM LÍQUIDA (Col 4)
          ========================================================================= */}
      <div className="col-span-1 sm:col-span-6 lg:col-span-4 bg-[#ffffff] rounded-[12px] p-6 border border-[#b9bbc6] flex flex-col justify-between">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-[-0.01em] text-[#60646c]">
            Impacto no Lucro
          </span>
          <TrendingUp className="w-4 h-4 text-[#ff5900]" />
        </div>

        <div className="my-3">
          <span className="text-3xl font-semibold text-[#000000] tracking-[-0.025em] block">{divergenceRatePct}%</span>
          <span className="text-xs text-[#60646c] font-normal mt-1 block leading-relaxed tracking-[-0.01em]">
            Dos {totalOrdersAnalyzed} pedidos analisados apresentaram cobrança acima do padrão esperado. Cada real recuperado volta 100% para o seu caixa.
          </span>
        </div>

        <div className="p-3 bg-[#f3f3f7] rounded-[6px] border border-[#b9bbc6] text-xs text-[#000000]">
          Média por pedido divergente: <strong>{formatBRL(avgRecoverablePerOrder)}</strong>
        </div>
      </div>

      {/* =========================================================================
          TILE 5: RECUPERAÇÃO RÁPIDA NO SUPORTE (Col 4)
          ========================================================================= */}
      <div className="col-span-1 sm:col-span-12 lg:col-span-4 bg-[#ffffff] rounded-[12px] p-6 border border-[#b9bbc6] flex flex-col justify-between">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-[-0.01em] text-[#60646c]">
            Recuperação Rápida no Suporte
          </span>
          <ShieldCheck className="w-4 h-4 text-[#ff5900]" />
        </div>

        <div className="my-3">
          <span className="text-3xl font-semibold text-[#000000] tracking-[-0.025em] block">Zero Atrito</span>
          <span className="text-xs text-[#60646c] font-normal mt-1 block leading-relaxed tracking-[-0.01em]">
            Basta clicar em "Copiar Contestação" e colar na conversa com o atendente do marketplace para receber o estorno na hora.
          </span>
        </div>

        <div className="p-3 bg-[#f3f3f7] rounded-[6px] border border-[#b9bbc6] text-xs text-[#000000] flex items-center justify-between">
          <span>Sem burocracia</span>
          <ArrowUpRight className="w-4 h-4 text-[#ff5900]" />
        </div>
      </div>
    </div>
  );
}

export default AnalyticsBento;
