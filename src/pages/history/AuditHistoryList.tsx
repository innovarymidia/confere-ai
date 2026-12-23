import { Link } from "react-router-dom";
import { Calendar, ArrowRight, UploadCloud, FileSpreadsheet, Trash2 } from "lucide-react";
import { formatBRL } from "../../services/auditEngine";
import { MercadoLivreLogo, ShopeeLogo, AmazonLogo } from "../../components/ui/marketplace-logos";

export type AuditPlatform = "mercadolivre" | "shopee" | "amazon";

export interface SavedAudit {
  id: string;
  platform: AuditPlatform;
  total_orders_analyzed: number;
  total_divergent_orders: number;
  total_recoverable: number;
  created_at: string;
  file_name?: string;
  is_sample?: boolean;
}

interface AuditHistoryListProps {
  audits: SavedAudit[];
  loading: boolean;
  formatDate: (dateStr: string) => string;
  formatDateTime: (dateStr: string) => string;
  onDeleteAudit: (auditId: string) => void;
}

export function AuditHistoryList({
  audits,
  loading,
  formatDate,
  formatDateTime,
  onDeleteAudit,
}: AuditHistoryListProps) {
  if (loading) {
    return (
      <div className="bg-[#ffffff] rounded-[12px] p-12 border border-[#b9bbc6] flex flex-col items-center justify-center text-center">
        <div className="w-8 h-8 border-2 border-[#000000] border-t-transparent rounded-full animate-spin mb-3" />
        <p className="text-xs font-semibold uppercase tracking-[-0.01em] text-[#60646c]">
          Carregando relatórios...
        </p>
      </div>
    );
  }

  if (audits.length === 0) {
    return (
      <div className="bg-[#ffffff] rounded-[12px] p-10 sm:p-14 border border-[#b9bbc6] text-center space-y-4">
        <div className="w-12 h-12 rounded-[12px] bg-[#f3f3f7] text-[#000000] flex items-center justify-center mx-auto border border-[#b9bbc6]">
          <FileSpreadsheet className="w-6 h-6 text-[#ff5900]" />
        </div>
        <div>
          <h2 className="text-xl font-semibold text-[#000000] tracking-[-0.01em]">
            Nenhuma auditoria realizada ainda
          </h2>
          <p className="text-sm text-[#60646c] max-w-md mx-auto mt-1 font-normal leading-relaxed tracking-[-0.01em]">
            Envie seu primeiro extrato de repasses do Mercado Livre ou Shopee para descobrir valores cobrados a maior.
          </p>
        </div>
        <Link
          to="/"
          className="inline-flex items-center gap-2 py-3 px-6 rounded-[12px] bg-[#ff5900] hover:bg-[#e04f00] text-white font-semibold text-xs uppercase tracking-[-0.01em] transition"
        >
          <UploadCloud className="w-4 h-4 text-white" />
          <span>Auditar Minha Primeira Planilha</span>
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between px-1">
        <span className="text-xs font-semibold uppercase tracking-[-0.01em] text-[#60646c]">
          {audits.length} {audits.length === 1 ? "Auditoria Registrada" : "Auditorias Registradas"}
        </span>
        <Link
          to="/"
          className="text-xs font-semibold uppercase tracking-[-0.01em] text-[#000000] hover:text-[#ff5900] flex items-center gap-1"
        >
          <span>+ Fazer Nova Auditoria</span>
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-3">
        {audits.map((item) => (
          <div
            key={item.id}
            className="bg-[#ffffff] rounded-[12px] p-5 sm:p-6 border border-[#b9bbc6] hover:border-[#000000] transition flex flex-col md:flex-row md:items-center justify-between gap-4"
          >
            <div className="flex items-start gap-4">
              <div className="w-10 h-10 rounded-[6px] flex items-center justify-center p-1 shrink-0 border border-[#b9bbc6] bg-[#f3f3f7]">
                {item.platform === "mercadolivre" ? (
                  <MercadoLivreLogo className="w-full h-full" />
                ) : item.platform === "amazon" ? (
                  <AmazonLogo className="w-full h-full" />
                ) : (
                  <ShopeeLogo className="w-full h-full" />
                )}
              </div>

              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] font-semibold uppercase tracking-[-0.01em] px-2.5 py-0.5 rounded-[6px] bg-[#f3f3f7] border border-[#b9bbc6] text-[#000000] flex items-center gap-1.5">
                    {item.platform === "mercadolivre" ? (
                      <>
                        <MercadoLivreLogo className="w-3.5 h-3.5 rounded-[2px]" />
                        <span>Mercado Livre</span>
                      </>
                    ) : item.platform === "amazon" ? (
                      <>
                        <AmazonLogo className="w-3.5 h-3.5" />
                        <span>Amazon</span>
                      </>
                    ) : (
                      <>
                        <ShopeeLogo className="w-3.5 h-3.5 rounded-[2px]" />
                        <span>Shopee</span>
                      </>
                    )}
                  </span>
                  <span className="text-xs text-[#60646c] flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" />
                    {formatDateTime(item.created_at) || formatDate(item.created_at)}
                  </span>
                  {item.is_sample && (
                    <span className="text-[10px] font-semibold uppercase tracking-[-0.01em] px-2 py-0.5 rounded-[6px] bg-[#f3f3f7] border border-[#b9bbc6] text-[#60646c]">
                      Exemplo
                    </span>
                  )}
                </div>

                {item.file_name && !item.is_sample && (
                  <p className="text-xs font-medium text-[#000000] mt-1 truncate max-w-md">
                    {item.file_name}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 sm:gap-4 mt-2 text-xs text-[#60646c]">
                  <span>
                    <strong className="text-[#000000] tabular-nums">{item.total_orders_analyzed}</strong> pedidos analisados
                  </span>
                  <span className="text-[#6f737b]">•</span>
                  <span className="text-[#000000]">
                    <strong className="tabular-nums">{item.total_divergent_orders}</strong> com cobrança a maior
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between md:justify-end gap-3 sm:gap-5 pt-3 md:pt-0 border-t md:border-t-0 border-[#b9bbc6]">
              <div className="text-left md:text-right">
                <span className="text-[10px] font-semibold uppercase tracking-[-0.01em] text-[#6f737b] block">
                  Valor a Recuperar
                </span>
                <span className="text-xl sm:text-2xl font-semibold text-[#000000] tabular-nums">
                  +{formatBRL(item.total_recoverable)}
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Link
                  to={`/resultado/${item.id}`}
                  className="py-2.5 px-4 rounded-[12px] bg-[#000000] hover:bg-[#15191e] text-white text-xs font-semibold uppercase tracking-[-0.01em] transition flex items-center gap-1.5 shrink-0"
                >
                  <span>Ver Relatório</span>
                  <ArrowRight className="w-3.5 h-3.5 text-[#ff5900]" />
                </Link>

                <button
                  type="button"
                  onClick={() => onDeleteAudit(item.id)}
                  className="p-2.5 rounded-[12px] border border-[#b9bbc6] bg-[#ffffff] hover:bg-red-50 text-[#60646c] hover:text-red-600 hover:border-red-300 transition cursor-pointer shrink-0"
                  title="Excluir auditoria"
                  aria-label="Excluir auditoria"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
