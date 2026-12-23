import { useState } from "react";
import {
  Copy,
  Check,
  Lock,
  ChevronDown,
  ChevronUp,
  Info,
  ExternalLink,
  Sparkles,
} from "lucide-react";

const ORDERS_PAGE_SIZE = 50;
import { getAuditItemExplanation, formatBRL } from "../../services/auditEngine";
import { ERROR_BADGE, type AuditItem, type AuditSummary } from "./types";

interface AuditOrdersListProps {
  items: AuditItem[];
  platform: AuditSummary["platform"];
  isPro: boolean;
  expandedItemIds: Set<string>;
  copiedRowId: string | null;
  supportReplyInputs: Record<string, string>;
  aiGeneratedReplies: Record<string, string>;
  aiReplyLoadingId: string | null;
  aiReplyError: Record<string, string>;
  copiedAiReplyId: string | null;
  onResetFilters: () => void;
  onToggleExpand: (id: string) => void;
  onCopyDispute: (item: AuditItem) => void;
  onToggleStatus: (item: AuditItem, field: "is_contested" | "is_refunded") => void;
  onSupportReplyInputChange: (itemId: string, value: string) => void;
  onGenerateAiReply: (item: AuditItem) => void;
  onCopyAiReply: (itemId: string, text: string) => void;
  onOpenCheckout: () => void;
}

export function AuditOrdersList({
  items,
  platform,
  isPro,
  expandedItemIds,
  copiedRowId,
  supportReplyInputs,
  aiGeneratedReplies,
  aiReplyLoadingId,
  aiReplyError,
  copiedAiReplyId,
  onResetFilters,
  onToggleExpand,
  onCopyDispute,
  onToggleStatus,
  onSupportReplyInputChange,
  onGenerateAiReply,
  onCopyAiReply,
  onOpenCheckout,
}: AuditOrdersListProps) {
  const [visibleCount, setVisibleCount] = useState(ORDERS_PAGE_SIZE);
  const effectiveVisibleCount = Math.min(visibleCount, items.length);
  const visibleItems = items.slice(0, effectiveVisibleCount);
  const remainingCount = items.length - effectiveVisibleCount;

  return (
    <div className="divide-y divide-[#b9bbc6]">
      {items.length === 0 && (
        <div className="p-6 sm:p-8 text-center space-y-3 bg-[#f3f3f7]/40">
          <p className="text-sm font-semibold text-[#000000]">
            {!isPro
              ? "Nenhum dos 2 exemplos gratuitos pertence a esta categoria."
              : "Nenhum pedido encontrado para o filtro selecionado."}
          </p>
          <p className="text-xs text-[#60646c] max-w-md mx-auto leading-relaxed">
            {!isPro
              ? "Os pedidos desta categoria estão entre os demais itens identificados no relatório completo. Volte para 'Todos' para ver os 2 exemplos gratuitos ou libere a lista completa abaixo."
              : "Limpe o filtro selecionado para visualizar todos os pedidos divergentes."}
          </p>
          <button
            type="button"
            onClick={onResetFilters}
            className="px-4 py-2 rounded-[10px] bg-[#000000] hover:bg-[#15191e] text-white text-xs font-semibold uppercase tracking-[-0.01em] transition cursor-pointer"
          >
            Ver Todos os Pedidos Visíveis
          </button>
        </div>
      )}

      {visibleItems.map((item) => {
        const badge = ERROR_BADGE[item.error_type];
        const isExpanded = expandedItemIds.has(item.id);

        return (
          <div
            key={item.id}
            className="p-5 sm:p-6 hover:bg-[#f3f3f7]/50 transition flex flex-col gap-4"
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              {/* Identificação do Pedido */}
              <div className="flex items-start gap-3">
                <span className="w-8 h-8 rounded-[6px] bg-[#f3f3f7] border border-[#b9bbc6] text-[#000000] text-xs font-semibold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                  #{item.row_rank}
                </span>

                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-[#000000]">
                      #{item.order_id}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[-0.01em] px-2.5 py-0.5 rounded-[6px] border border-[#b9bbc6] bg-[#f3f3f7] text-[#000000]">
                      {badge.icon}
                      {badge.label}
                    </span>
                  </div>
                  <span className="text-xs text-[#60646c] block mt-0.5 tracking-[-0.01em]">
                    SKU: <strong className="text-[#000000]">{item.sku}</strong>
                  </span>
                </div>
              </div>

              {/* Comparativo de Tarifas */}
              <div className="flex items-center justify-between sm:justify-start sm:gap-6 text-xs w-full md:w-auto py-2.5 md:py-0 border-y md:border-y-0 border-[#b9bbc6]">
                <div>
                  <span className="text-[10px] font-semibold uppercase tracking-[-0.01em] text-[#6f737b] block">
                    Esperado
                  </span>
                  <span className="text-xs font-medium text-[#60646c] tabular-nums">
                    {formatBRL(item.expected_amount)}
                  </span>
                </div>

                <div>
                  <span className="text-[10px] font-semibold uppercase tracking-[-0.01em] text-[#6f737b] block">
                    Cobrado
                  </span>
                  <span className="text-xs font-medium text-[#60646c] tabular-nums">
                    {formatBRL(item.charged_amount)}
                  </span>
                </div>

                <div>
                  <span className="text-[10px] font-semibold uppercase tracking-[-0.01em] text-[#000000] block">
                    A Recuperar
                  </span>
                  <span className="text-base font-semibold text-[#000000] tabular-nums">
                    +{formatBRL(item.recoverable_amount)}
                  </span>
                </div>
              </div>

              {/* Ações: Memória de Cálculo, Copiar Texto e Checkboxes Pro */}
              <div className="flex flex-wrap items-center gap-2.5 justify-end w-full md:w-auto">
                <button
                  type="button"
                  onClick={() => onToggleExpand(item.id)}
                  className="px-3 py-2 rounded-[12px] bg-[#ffffff] hover:bg-[#f3f3f7] border border-[#b9bbc6] text-[#000000] text-xs font-semibold tracking-[-0.01em] transition flex items-center gap-1.5 cursor-pointer"
                >
                  <Info className="w-3.5 h-3.5 text-[#ff5900]" />
                  <span>{isExpanded ? "Ocultar Detalhes" : "Memória de Cálculo"}</span>
                  {isExpanded ? (
                    <ChevronUp className="w-3.5 h-3.5 text-[#60646c]" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-[#60646c]" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => onCopyDispute(item)}
                  className="px-4 py-2 rounded-[12px] bg-[#000000] hover:bg-[#15191e] text-white text-xs font-semibold tracking-[-0.01em] transition flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedRowId === item.id ? (
                    <>
                      <Check className="w-4 h-4 text-[#ff5900]" />
                      <span>Texto Copiado!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      <span>Copiar Contestação</span>
                    </>
                  )}
                </button>

                {isPro && (
                  <div className="flex items-center gap-3 pl-3 text-xs text-[#60646c] border-l border-[#b9bbc6]">
                    <label className="inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={item.is_contested}
                        onChange={() => onToggleStatus(item, "is_contested")}
                        className="rounded-[4px] text-[#000000]"
                      />
                      <span>Aberto</span>
                    </label>
                    <label className="inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={item.is_refunded}
                        onChange={() => onToggleStatus(item, "is_refunded")}
                        className="rounded-[4px] text-[#ff5900]"
                      />
                      <span>Reembolsado</span>
                    </label>
                  </div>
                )}
              </div>
            </div>

            {/* Painel Expansível de Memória de Cálculo e Origem do Dado */}
            {isExpanded && (() => {
              const explanation = getAuditItemExplanation(item, platform);

              return (
                <div className="pt-4 border-t border-[#b9bbc6] bg-[#f3f3f7] -mx-5 -mb-5 sm:-mx-6 sm:-mb-6 p-5 sm:p-6 space-y-3 rounded-b-[12px]">
                  <div className="flex items-center gap-2 mb-1">
                    <Info className="w-4 h-4 text-[#ff5900] shrink-0" />
                    <h4 className="text-xs font-semibold uppercase tracking-[-0.01em] text-[#000000]">
                      Raio-X da Cobrança e Memória de Cálculo Oficial
                    </h4>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="bg-[#ffffff] p-3.5 rounded-[12px] border border-[#b9bbc6]">
                      <span className="text-[10px] font-semibold uppercase tracking-[-0.01em] text-[#60646c] block mb-1">
                        Origem da Informação no Marketplace
                      </span>
                      <p className="text-[#000000] font-normal leading-relaxed">
                        {explanation.sourceData}
                      </p>
                    </div>

                    <div className="bg-[#ffffff] p-3.5 rounded-[12px] border border-[#b9bbc6]">
                      <span className="text-[10px] font-semibold uppercase tracking-[-0.01em] text-[#60646c] block mb-1">
                        Regra Oficial Aplicada (Tabela 2026)
                      </span>
                      <p className="text-[#000000] font-normal leading-relaxed">
                        {explanation.officialRule}
                      </p>
                    </div>

                    <div className="bg-[#ffffff] p-3.5 rounded-[12px] border border-[#b9bbc6]">
                      <span className="text-[10px] font-semibold uppercase tracking-[-0.01em] text-[#60646c] block mb-1">
                        Por que o Valor Divergiu?
                      </span>
                      <p className="text-[#000000] font-normal leading-relaxed">
                        {explanation.divergenceReason}
                      </p>
                    </div>

                    <div className="bg-[#ffffff] p-3.5 rounded-[12px] border border-[#b9bbc6]">
                      <span className="text-[10px] font-semibold uppercase tracking-[-0.01em] text-[#60646c] block mb-1">
                        Ação Recomendada no Anúncio
                      </span>
                      <p className="text-[#000000] font-normal leading-relaxed">
                        {explanation.recommendedAction}
                      </p>
                    </div>

                    <div className="md:col-span-2 bg-[#ffffff] p-3.5 rounded-[12px] border border-[#b9bbc6] space-y-2">
                      <span className="text-[10px] font-semibold uppercase tracking-[-0.01em] text-[#60646c] block">
                        Onde Conferir no Painel Oficial (Rastreabilidade)
                      </span>
                      <p className="text-[#000000] font-normal leading-relaxed">
                        {explanation.verificationPath}
                      </p>
                      <a
                        href={explanation.officialSourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#ff5900] hover:text-[#e04f00] hover:underline transition"
                      >
                        <span>{explanation.officialSourceLabel}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    </div>
                  </div>

                  {/* Assistente de Réplica com IA (Híbrido) */}
                  <div className="bg-[#ffffff] p-4 rounded-[12px] border border-[#b9bbc6] space-y-3">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5">
                        <Sparkles className="w-4 h-4 text-[#ff5900] shrink-0" />
                        <span className="text-xs font-semibold uppercase tracking-[-0.01em] text-[#000000]">
                          Assistente de Réplica com IA (Se o suporte recusar)
                        </span>
                      </div>
                      <span className="text-[10px] font-semibold uppercase tracking-[-0.01em] px-2 py-0.5 rounded-[6px] bg-[#f3f3f7] border border-[#b9bbc6] text-[#60646c]">
                        Recurso Pro
                      </span>
                    </div>

                    {isPro ? (
                      <div className="space-y-2.5">
                        <textarea
                          rows={2}
                          value={supportReplyInputs[item.id] ?? ""}
                          onChange={(e) => onSupportReplyInputChange(item.id, e.target.value)}
                          placeholder="Cole aqui a resposta ou recusa do atendente do marketplace para gerar uma réplica técnica personalizada..."
                          className="w-full px-3 py-2 rounded-[8px] border border-[#b9bbc6] bg-[#f3f3f7] text-xs text-[#000000] placeholder:text-[#6f737b] focus:bg-white focus:border-[#000000] focus:outline-none transition"
                        />

                        {aiReplyError[item.id] && (
                          <p className="text-xs text-red-600 font-medium">
                            {aiReplyError[item.id]}
                          </p>
                        )}

                        <div className="flex items-center justify-end">
                          <button
                            type="button"
                            disabled={aiReplyLoadingId === item.id}
                            onClick={() => onGenerateAiReply(item)}
                            className="px-3.5 py-2 rounded-[8px] bg-[#ff5900] hover:bg-[#e04f00] text-white text-xs font-semibold tracking-[-0.01em] transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>
                              {aiReplyLoadingId === item.id
                                ? "Gerando réplica..."
                                : "Gerar Réplica Técnica"}
                            </span>
                          </button>
                        </div>

                        {aiGeneratedReplies[item.id] && (
                          <div className="p-3.5 rounded-[8px] bg-[#f3f3f7] border border-[#b9bbc6] space-y-2.5">
                            <p className="text-xs text-[#000000] whitespace-pre-line leading-relaxed">
                              {aiGeneratedReplies[item.id]}
                            </p>
                            <button
                              type="button"
                              onClick={() => onCopyAiReply(item.id, aiGeneratedReplies[item.id])}
                              className="px-3 py-1.5 rounded-[8px] bg-[#000000] hover:bg-[#15191e] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                            >
                              {copiedAiReplyId === item.id ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-[#ff5900]" />
                                  <span>Réplica Copiada!</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  <span>Copiar Réplica</span>
                                </>
                              )}
                            </button>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#60646c]">
                        <p>
                          O suporte negou o estorno? No plano Pro, você cola a resposta do atendente e nossa IA gera a réplica técnica usando os valores exatos deste pedido.
                        </p>
                        <button
                          type="button"
                          onClick={onOpenCheckout}
                          className="px-3 py-1.5 rounded-[8px] bg-[#000000] hover:bg-[#15191e] text-white text-xs font-semibold shrink-0 cursor-pointer flex items-center gap-1.5 self-start sm:self-auto"
                        >
                          <Lock className="w-3 h-3 text-[#ff5900]" />
                          <span>Liberar no Pro</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}
          </div>
        );
      })}

      {remainingCount > 0 && (
        <div className="p-5 sm:p-6 bg-[#f3f3f7]/40 flex flex-col sm:flex-row items-center justify-between gap-3">
          <p className="text-xs text-[#60646c] tabular-nums">
            Mostrando <strong className="text-[#000000]">{effectiveVisibleCount}</strong> de{" "}
            <strong className="text-[#000000]">{items.length}</strong> pedidos divergentes.
          </p>
          <button
            type="button"
            onClick={() => setVisibleCount((prev) => prev + ORDERS_PAGE_SIZE)}
            className="w-full sm:w-auto px-4 py-2.5 rounded-[12px] bg-[#000000] hover:bg-[#15191e] text-white text-xs font-semibold tracking-[-0.01em] transition cursor-pointer tabular-nums"
          >
            Mostrar mais {Math.min(ORDERS_PAGE_SIZE, remainingCount)} pedidos ({remainingCount} restantes)
          </button>
        </div>
      )}
    </div>
  );
}
