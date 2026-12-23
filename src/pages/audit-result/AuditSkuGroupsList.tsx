import { ArrowRight } from "lucide-react";
import { formatBRL } from "../../services/auditEngine";
import { ERROR_BADGE, type SkuAggregatedGroup } from "./types";

interface AuditSkuGroupsListProps {
  groups: SkuAggregatedGroup[];
  onResetFilter: () => void;
  onSelectSku: (sku: string) => void;
}

export function AuditSkuGroupsList({
  groups,
  onResetFilter,
  onSelectSku,
}: AuditSkuGroupsListProps) {
  return (
    <div className="divide-y divide-[#b9bbc6]">
      {groups.length === 0 && (
        <div className="p-6 sm:p-8 text-center space-y-3 bg-[#f3f3f7]/40">
          <p className="text-sm font-semibold text-[#000000]">
            Nenhum anúncio visível para esta categoria.
          </p>
          <button
            type="button"
            onClick={onResetFilter}
            className="px-4 py-2 rounded-[10px] bg-[#000000] hover:bg-[#15191e] text-white text-xs font-semibold uppercase tracking-[-0.01em] transition cursor-pointer"
          >
            Mostrar Todos os Anúncios
          </button>
        </div>
      )}

      {groups.map((group) => {
        const primaryBadge = ERROR_BADGE[group.primaryErrorType];

        return (
          <div
            key={group.sku}
            className="p-5 sm:p-6 hover:bg-[#f3f3f7]/50 transition flex flex-col gap-4"
          >
            {/* Topo do Card de SKU */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="px-3 py-1 rounded-[6px] bg-[#000000] text-white text-xs font-semibold tracking-[-0.01em]">
                  SKU: {group.sku}
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[-0.01em] px-2.5 py-0.5 rounded-[6px] border border-[#b9bbc6] bg-[#f3f3f7] text-[#000000]">
                  {primaryBadge.icon}
                  <span>Causa Principal: {primaryBadge.label}</span>
                </span>
                <span className="text-xs font-medium text-[#60646c] tabular-nums">
                  {group.ordersCount} {group.ordersCount === 1 ? "pedido afetado" : "pedidos afetados"}
                </span>
              </div>

              <div className="flex items-baseline gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-[-0.01em] text-[#60646c]">
                  Prejuízo Acumulado:
                </span>
                <span className="text-lg font-semibold text-[#000000] tabular-nums">
                  +{formatBRL(group.totalRecoverable)}
                </span>
              </div>
            </div>

            {/* Diagnóstico de Sangria e Ação Preventiva */}
            <div className="p-3.5 rounded-[12px] bg-[#f3f3f7] border border-[#b9bbc6] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div>
                <span className="text-[10px] font-semibold uppercase tracking-[-0.01em] text-[#000000] block mb-0.5">
                  Estanque a Sangria na Raiz:
                </span>
                <p className="text-[#60646c] font-normal leading-relaxed">
                  {group.listingAction}
                </p>
              </div>

              <button
                type="button"
                onClick={() => onSelectSku(group.sku)}
                className="px-3.5 py-2 rounded-[12px] bg-[#000000] hover:bg-[#15191e] text-white font-semibold text-xs uppercase tracking-[-0.01em] transition flex items-center gap-1.5 shrink-0 self-start sm:self-auto cursor-pointer"
              >
                <span>Ver {group.ordersCount} {group.ordersCount === 1 ? "Pedido" : "Pedidos"}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Detalhamento dos Tipos de Erro deste SKU */}
            <div className="flex items-center gap-2 flex-wrap text-[11px] text-[#60646c]">
              <span className="font-semibold uppercase tracking-[-0.01em]">Composição:</span>
              {group.freteCount > 0 && (
                <span className="px-2 py-0.5 rounded-[6px] bg-[#ffffff] border border-[#b9bbc6]">
                  {group.freteCount} {group.freteCount === 1 ? "cobrança indevida de frete" : "cobranças indevidas de frete"}
                </span>
              )}
              {group.comissaoCount > 0 && (
                <span className="px-2 py-0.5 rounded-[6px] bg-[#ffffff] border border-[#b9bbc6]">
                  {group.comissaoCount} {group.comissaoCount === 1 ? "comissão divergente" : "comissões divergentes"}
                </span>
              )}
              {group.devolucaoCount > 0 && (
                <span className="px-2 py-0.5 rounded-[6px] bg-[#ffffff] border border-[#b9bbc6]">
                  {group.devolucaoCount} {group.devolucaoCount === 1 ? "devolução não estornada" : "devoluções não estornadas"}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
