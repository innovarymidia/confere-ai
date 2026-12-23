import React from "react";
import { Package, Percent, RotateCcw } from "lucide-react";

export interface AuditSummary {
  id: string;
  user_id: string | null;
  platform: "mercadolivre" | "shopee" | "amazon";
  total_orders_analyzed: number;
  total_divergent_orders: number;
  total_recoverable: number;
  frete_recoverable: number;
  comissao_recoverable: number;
  devolucao_recoverable: number;
  blurred_preview_amounts: number[];
}

export interface AuditItem {
  id: string;
  row_rank: number;
  order_id: string;
  sku: string;
  error_type: "frete" | "comissao" | "devolucao";
  expected_amount: number;
  charged_amount: number;
  recoverable_amount: number;
  dispute_text: string;
  is_contested: boolean;
  is_refunded: boolean;
}

export interface SkuAggregatedGroup {
  sku: string;
  totalRecoverable: number;
  ordersCount: number;
  items: AuditItem[];
  primaryErrorType: AuditItem["error_type"];
  freteCount: number;
  comissaoCount: number;
  devolucaoCount: number;
  listingAction: string;
}

export const ERROR_BADGE: Record<
  AuditItem["error_type"],
  { label: string; badgeClass: string; icon: React.ReactNode }
> = {
  frete: {
    label: "Frete Cubado / Peso",
    badgeClass: "bg-[#f3f3f7] text-[#000000] border-[#b9bbc6]",
    icon: <Package className="w-3.5 h-3.5 text-[#ff5900]" />,
  },
  comissao: {
    label: "Comissão Divergente",
    badgeClass: "bg-[#f3f3f7] text-[#000000] border-[#b9bbc6]",
    icon: <Percent className="w-3.5 h-3.5 text-[#ff5900]" />,
  },
  devolucao: {
    label: "Devolução Não Estornada",
    badgeClass: "bg-[#f3f3f7] text-[#000000] border-[#b9bbc6]",
    icon: <RotateCcw className="w-3.5 h-3.5 text-[#ff5900]" />,
  },
};

function sanitizeSpreadsheetCell(val: string): string {
  return /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
}

async function shareOrDownloadFile(blob: Blob, filename: string, title: string): Promise<void> {
  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      const file = new File([blob], filename, { type: blob.type || "application/octet-stream" });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title });
        return;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export async function exportAuditToXlsx(
  items: AuditItem[],
  platform: string | undefined,
  auditId: string | undefined
): Promise<void> {
  if (!items || items.length === 0) return;

  const dataToExport = items.map((item) => ({
    Rank: item.row_rank,
    Pedido: sanitizeSpreadsheetCell(String(item.order_id ?? "")),
    SKU: sanitizeSpreadsheetCell(String(item.sku ?? "")),
    TipoErro: ERROR_BADGE[item.error_type]?.label || item.error_type,
    ValorEsperado: item.expected_amount,
    ValorCobrado: item.charged_amount,
    ValorARecuperar: item.recoverable_amount,
    TextoContestacao: sanitizeSpreadsheetCell(String(item.dispute_text ?? "")),
    Contestado: item.is_contested ? "Sim" : "Não",
    Reembolsado: item.is_refunded ? "Sim" : "Não",
  }));

  const XLSX = await import("xlsx");
  const worksheet = XLSX.utils.json_to_sheet(dataToExport);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, "Divergencias");
  const filename = `ConfereAI_${platform || "Marketplace"}_${auditId?.slice(0, 8)}.xlsx`;
  const arrayBuffer = XLSX.write(workbook, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
  const blob = new Blob([arrayBuffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  await shareOrDownloadFile(blob, filename, "Relatório ConfereAI (XLSX)");
}

export function exportAuditToCsv(
  items: AuditItem[],
  platform: string | undefined,
  auditId: string | undefined
): void {
  if (!items || items.length === 0) return;

  // Sanitização contra CSV Injection / Formula Injection (CWE-1236)
  const escapeCsvCell = (val: unknown): string => {
    const str = String(val ?? "").replace(/"/g, '""');
    if (/^[=+\-@\t\r]/.test(str)) {
      return `"'${str}"`;
    }
    return `"${str}"`;
  };

  const headers = [
    "Rank",
    "Pedido",
    "SKU",
    "Tipo Divergencia",
    "Valor Esperado (R$)",
    "Valor Cobrado (R$)",
    "Valor a Recuperar (R$)",
    "Contestado",
    "Reembolsado",
    "Texto Contestacao",
  ];

  const rows = items.map((i) => [
    i.row_rank,
    escapeCsvCell(i.order_id),
    escapeCsvCell(i.sku),
    escapeCsvCell(ERROR_BADGE[i.error_type]?.label || i.error_type),
    i.expected_amount.toFixed(2).replace(".", ","),
    i.charged_amount.toFixed(2).replace(".", ","),
    i.recoverable_amount.toFixed(2).replace(".", ","),
    i.is_contested ? "Sim" : "Não",
    i.is_refunded ? "Sim" : "Não",
    escapeCsvCell(i.dispute_text),
  ]);

  const csvContent = "\uFEFF" + [headers.join(";"), ...rows.map((r) => r.join(";"))].join("\r\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const filename = `ConfereAI_Divergencias_${platform || "Marketplace"}_${auditId?.slice(0, 8)}.csv`;
  void shareOrDownloadFile(blob, filename, "Relatório ConfereAI (CSV)");
}
