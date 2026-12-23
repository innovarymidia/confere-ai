import { useEffect, useState, useCallback, useMemo, useRef, lazy, Suspense } from "react";
import { useParams, Link } from "react-router-dom";
import {
  CheckCircle2,
  Lock,
  ArrowRight,
  ArrowLeft,
  Download,
  FileText,
  Layers,
  X,
} from "lucide-react";
import { supabase } from "../lib/supabaseClient";
import { copyToClipboard } from "../lib/clipboard";
import { getLocalAudit, getLocalAuditItems, setLastAuditId } from "../lib/localAuditStorage";
import { APP_VERSION } from "../lib/utils";
import { LiquidGlassNavbar } from "../components/ui/liquid-glass-navbar";
import { AnalyticsBento } from "../components/ui/analytics-bento";
import { MercadoLivreLogo, ShopeeLogo, AmazonLogo, ConfereAiLogo } from "../components/ui/marketplace-logos";
import { PrivacyModal } from "../components/ui/privacy-modal";
import { formatBRL, generateAiSupportReply } from "../services/auditEngine";
import {
  exportAuditToCsv,
  exportAuditToXlsx,
  type AuditItem,
  type AuditSummary,
  type SkuAggregatedGroup,
} from "./audit-result/types";
import { AuditOrdersList } from "./audit-result/AuditOrdersList";
import { AuditSkuGroupsList } from "./audit-result/AuditSkuGroupsList";
import { PaywallOverlay } from "./audit-result/PaywallOverlay";

const CheckoutModal = lazy(() => import("../components/ui/checkout-modal"));

export function AuditResultPage() {
  const { id: auditId } = useParams<{ id: string }>();

  const [audit, setAudit] = useState<AuditSummary | null>(null);
  const [items, setItems] = useState<AuditItem[]>([]);
  const [isPro, setIsPro] = useState(false);
  const [userPlanId, setUserPlanId] = useState<"free" | "pro" | "escala">("free");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [copiedRowId, setCopiedRowId] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const aiCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [activeFilter, setActiveFilter] = useState<"all" | "frete" | "comissao" | "devolucao">("all");
  const [viewMode, setViewMode] = useState<"orders" | "skus">("orders");
  const [selectedSkuFilter, setSelectedSkuFilter] = useState<string | null>(null);
  const [expandedItemIds, setExpandedItemIds] = useState<Set<string>>(new Set());
  const [supportReplyInputs, setSupportReplyInputs] = useState<Record<string, string>>({});
  const [aiGeneratedReplies, setAiGeneratedReplies] = useState<Record<string, string>>({});
  const [aiReplyLoadingId, setAiReplyLoadingId] = useState<string | null>(null);
  const [aiReplyError, setAiReplyError] = useState<Record<string, string>>({});
  const [copiedAiReplyId, setCopiedAiReplyId] = useState<string | null>(null);

  const toggleExpandItem = (id: string) => {
    setExpandedItemIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  // Estados do Modal Pix e Seleção de Plano
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [selectedPlanId, setSelectedPlanId] = useState<"pro" | "escala">("pro");
  const [justUnlockedBanner, setJustUnlockedBanner] = useState(false);
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);

  // Busca itens via RPC segura por UUID exato (2 se visitante, todos se Pro)
  const loadAuditItems = useCallback(async (proStatus: boolean) => {
    if (!auditId) return;

    try {
      const { data, error } = await supabase.rpc("get_audit_items", {
        p_audit_id: auditId,
      });

      if (!error && Array.isArray(data) && data.length > 0) {
        // Se o usuário acabou de virar Pro e a consulta ainda retornou apenas os 2 itens iniciais,
        // renova a sessão JWT e reconsulta no Supabase (fonte única de verdade)
        if (proStatus && data.length <= 2) {
          try {
            await supabase.auth.refreshSession();
            const { data: retryData } = await supabase.rpc("get_audit_items", {
              p_audit_id: auditId,
            });

            if (Array.isArray(retryData) && retryData.length > 2) {
              setItems(retryData as AuditItem[]);
              return;
            }
          } catch {
            // Continua com itens retornados pelo servidor
          }
        }
        setItems(data as AuditItem[]);
        return;
      }
    } catch {
      // Ignora erro de rede e usa fallback local apenas em modo offline/demo
    }

    // Fallback: modo demo/offline em localStorage (apenas amostra gratuita de 2 itens)
    const localItems = getLocalAuditItems<AuditItem>(auditId);
    if (localItems) {
      setItems(localItems.slice(0, 2));
    }
  }, [auditId]);

  const loadAudit = useCallback(async () => {
    if (!auditId) return;
    setLastAuditId(auditId);
    setLoading(true);
    setLoadError(null);

    let currentIsPro = false;

    // Executa autenticação e resumo da auditoria em paralelo
    const [authResult, summaryResult] = await Promise.all([
      supabase.auth.getUser().catch(() => ({ data: { user: null } })),
      supabase
        .rpc("get_audit_summary", { p_audit_id: auditId })
        .then(
          (res) => ({ data: res.data, error: Boolean(res.error), threw: false }),
          () => ({ data: null, error: true, threw: true })
        ),
    ]);

    const user = authResult?.data?.user ?? null;
    if (user) {
      try {
        const { data: profile } = await supabase
          .from("profiles")
          .select("is_pro, plan_id")
          .eq("id", user.id)
          .maybeSingle();

        if (profile?.is_pro) {
          currentIsPro = true;
          setIsPro(true);
          setUserPlanId(profile.plan_id === "escala" ? "escala" : "pro");
        }
      } catch {
        // Modo local
      }
    }

    const summaryRow = Array.isArray(summaryResult.data)
      ? summaryResult.data[0]
      : summaryResult.data;
    const remoteFailed = Boolean(summaryResult.error || summaryResult.threw);

    if (!summaryResult.error && summaryRow) {
      setAudit(summaryRow as AuditSummary);
      await loadAuditItems(currentIsPro);
      setLoading(false);
      return;
    }

    const localSummary = getLocalAudit(auditId);
    if (localSummary) {
      setAudit(localSummary as AuditSummary);
      await loadAuditItems(currentIsPro);
    } else if (remoteFailed) {
      setLoadError("Não foi possível carregar o relatório devido a um erro de conexão. Tente novamente.");
    }

    setLoading(false);
  }, [auditId, loadAuditItems]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAudit();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadAudit]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (aiCopyTimerRef.current) clearTimeout(aiCopyTimerRef.current);
    };
  }, []);

  const handleCheckoutClose = useCallback(() => {
    setIsCheckoutOpen(false);
  }, []);

  const handleCheckoutSuccess = useCallback(async () => {
    setIsPro(true);
    setJustUnlockedBanner(true);
    await loadAuditItems(true);
  }, [loadAuditItems]);

  const handleCopyDispute = async (item: AuditItem) => {
    const copied = await copyToClipboard(item.dispute_text);
    if (copied) {
      setCopiedRowId(item.id);
      setStatusError(null);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedRowId(null), 3000);
    } else {
      setStatusError("Não foi possível copiar automaticamente. Selecione o texto manualmente.");
    }
  };

  const handleExportSpreadsheet = async () => {
    await exportAuditToXlsx(items, audit?.platform, auditId);
  };

  const handleExportCSV = () => {
    exportAuditToCsv(items, audit?.platform, auditId);
  };

  const handleGenerateAiReply = async (item: AuditItem) => {
    if (!audit || !isPro) return;
    const supportResponse = (supportReplyInputs[item.id] ?? "").trim();
    if (supportResponse.length < 5) {
      setAiReplyError((prev) => ({
        ...prev,
        [item.id]: "Cole a resposta recebida do suporte (mínimo 5 caracteres).",
      }));
      return;
    }

    setAiReplyLoadingId(item.id);
    setAiReplyError((prev) => ({ ...prev, [item.id]: "" }));

    try {
      const reply = await generateAiSupportReply(
        {
          platform: audit.platform,
          item: {
            order_id: item.order_id,
            sku: item.sku,
            error_type: item.error_type,
            expected_amount: item.expected_amount,
            charged_amount: item.charged_amount,
            recoverable_amount: item.recoverable_amount,
          },
          supportResponse,
        },
        supabase
      );
      setAiGeneratedReplies((prev) => ({ ...prev, [item.id]: reply }));
    } catch (err) {
      setAiReplyError((prev) => ({
        ...prev,
        [item.id]: err instanceof Error ? err.message : "Erro ao gerar réplica com IA.",
      }));
    } finally {
      setAiReplyLoadingId(null);
    }
  };

  const handleCopyAiReply = async (itemId: string, text: string) => {
    const copied = await copyToClipboard(text);
    if (copied) {
      setCopiedAiReplyId(itemId);
      setStatusError(null);
      if (aiCopyTimerRef.current) clearTimeout(aiCopyTimerRef.current);
      aiCopyTimerRef.current = setTimeout(() => setCopiedAiReplyId(null), 3000);
    } else {
      setStatusError("Não foi possível copiar a réplica automaticamente. Selecione o texto manualmente.");
    }
  };

  const handleToggleStatus = async (
    item: AuditItem,
    field: "is_contested" | "is_refunded"
  ) => {
    if (!isPro) return;
    const prevValue = item[field];
    const newValue = !prevValue;
    setStatusError(null);

    setItems((prev) =>
      prev.map((row) => (row.id === item.id ? { ...row, [field]: newValue } : row))
    );

    try {
      const { error } = await supabase
        .from("audit_items")
        .update({ [field]: newValue })
        .eq("id", item.id);

      if (error) {
        setItems((prev) =>
          prev.map((row) => (row.id === item.id ? { ...row, [field]: prevValue } : row))
        );
        setStatusError("Não foi possível salvar a alteração de status. Tente novamente.");
      }
    } catch {
      setItems((prev) =>
        prev.map((row) => (row.id === item.id ? { ...row, [field]: prevValue } : row))
      );
      setStatusError("Erro de conexão ao atualizar o status do pedido.");
    }
  };

  const skuGroups = useMemo<SkuAggregatedGroup[]>(() => {
    const map = new Map<string, AuditItem[]>();
    for (const item of items) {
      const list = map.get(item.sku) || [];
      list.push(item);
      map.set(item.sku, list);
    }

    const platformName =
      audit?.platform === "mercadolivre"
        ? "Mercado Livre"
        : audit?.platform === "shopee"
          ? "Shopee"
          : "Amazon";
    const groups: SkuAggregatedGroup[] = [];

    for (const [sku, skuItems] of map.entries()) {
      const totalRecoverable = skuItems.reduce((acc, i) => acc + i.recoverable_amount, 0);
      const freteCount = skuItems.filter((i) => i.error_type === "frete").length;
      const comissaoCount = skuItems.filter((i) => i.error_type === "comissao").length;
      const devolucaoCount = skuItems.filter((i) => i.error_type === "devolucao").length;

      let primaryErrorType: AuditItem["error_type"] = "frete";
      if (comissaoCount >= freteCount && comissaoCount >= devolucaoCount) {
        primaryErrorType = "comissao";
      } else if (devolucaoCount >= freteCount && devolucaoCount >= comissaoCount) {
        primaryErrorType = "devolucao";
      }

      let listingAction = "";
      if (primaryErrorType === "frete") {
        listingAction = `Revisar dimensões e peso da embalagem na ficha técnica deste anúncio no ${platformName} para estancar cobranças indevidas de frete nos próximos envios.`;
      } else if (primaryErrorType === "comissao") {
        listingAction = `Verificar a categoria selecionada e a alíquota contratual deste anúncio no painel do ${platformName} para evitar comissões majoradas.`;
      } else {
        listingAction = `Acompanhar as devoluções deste SKU para garantir que o frete reverso não seja debitado indevidamente em cada retorno.`;
      }

      groups.push({
        sku,
        totalRecoverable,
        ordersCount: skuItems.length,
        items: skuItems,
        primaryErrorType,
        freteCount,
        comissaoCount,
        devolucaoCount,
        listingAction,
      });
    }

    return groups.sort((a, b) => b.totalRecoverable - a.totalRecoverable);
  }, [items, audit?.platform]);

  const filteredSkuGroups = useMemo(() => {
    if (activeFilter === "all") return skuGroups;
    return skuGroups.filter((g) => {
      if (activeFilter === "frete") return g.freteCount > 0;
      if (activeFilter === "comissao") return g.comissaoCount > 0;
      if (activeFilter === "devolucao") return g.devolucaoCount > 0;
      return true;
    });
  }, [skuGroups, activeFilter]);

  const filteredItems = useMemo(() => {
    let result = items;
    if (activeFilter !== "all") {
      result = result.filter((item) => item.error_type === activeFilter);
    }
    if (selectedSkuFilter) {
      result = result.filter((item) => item.sku === selectedSkuFilter);
    }
    return result;
  }, [items, activeFilter, selectedSkuFilter]);

  if (loading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[#ffffff]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-[#000000] border-t-transparent rounded-full animate-spin" />
          <p className="text-xs font-semibold uppercase tracking-[-0.01em] text-[#60646c]">
            Calculando divergências financeiras...
          </p>
        </div>
      </div>
    );
  }

  if (!audit) {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center bg-[#ffffff] p-6 text-center gap-4">
        <p className="font-semibold text-lg text-[#000000]">
          {loadError || "Auditoria não encontrada."}
        </p>
        <div className="flex items-center gap-3">
          {loadError && (
            <button
              type="button"
              onClick={loadAudit}
              className="px-5 py-3 rounded-[12px] border border-[#b9bbc6] bg-white hover:bg-[#f3f3f7] text-[#000000] font-semibold text-xs uppercase tracking-[-0.01em] cursor-pointer"
            >
              Tentar Novamente
            </button>
          )}
          <Link
            to="/"
            className="px-6 py-3 rounded-[12px] bg-[#ff5900] hover:bg-[#e04f00] text-white font-semibold text-xs uppercase tracking-[-0.01em]"
          >
            Fazer Nova Auditoria
          </Link>
        </div>
      </div>
    );
  }

  const blurredAmounts = Array.isArray(audit.blurred_preview_amounts)
    ? audit.blurred_preview_amounts
    : [];
  const lockedOrdersCount = Math.max(
    blurredAmounts.length,
    audit.total_divergent_orders - items.length
  );

  return (
    <div className="min-h-dvh bg-[#ffffff] text-[#000000] flex flex-col justify-between">
      <div>
        <LiquidGlassNavbar variant="result" platform={audit.platform} isPro={isPro} />

        <main className="max-w-[1200px] mx-auto px-4 sm:px-6 pt-36 sm:pt-40 pb-24 md:pb-12 space-y-6">
          {statusError && (
            <div role="alert" className="p-3.5 rounded-[12px] bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between gap-3">
              <span>{statusError}</span>
              <button
                type="button"
                onClick={() => setStatusError(null)}
                className="underline font-semibold cursor-pointer shrink-0"
              >
                Fechar
              </button>
            </div>
          )}

          {/* Banner de Desbloqueio ao Vivo pós-Pix */}
          {justUnlockedBanner && (
            <div className="p-4 rounded-[12px] bg-[#000000] text-white font-normal text-xs flex items-center justify-between">
              <span className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#ff5900] shrink-0" />
                <span>
                  Pagamento confirmado! Todos os {audit.total_divergent_orders} pedidos e textos prontos para pedir o estorno no suporte foram liberados.
                </span>
              </span>
              <button
                onClick={() => setJustUnlockedBanner(false)}
                className="text-xs underline ml-4 cursor-pointer text-white/80 hover:text-white"
              >
                Fechar
              </button>
            </div>
          )}

          {/* =========================================================================
              CABEÇALHO DA CONFERÊNCIA
              ========================================================================= */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-[-0.01em] text-[#60646c]">
                  Relatório de Valores a Recuperar
                </span>
                <span className="text-xs text-[#8b8d98]">/</span>
                <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[-0.01em] text-[#000000]">
                  {audit.platform === "mercadolivre" ? (
                    <>
                      <MercadoLivreLogo className="w-3.5 h-3.5 rounded-[4px]" />
                      <span>Mercado Livre</span>
                    </>
                  ) : audit.platform === "amazon" ? (
                    <>
                      <AmazonLogo className="w-3.5 h-3.5" />
                      <span>Amazon</span>
                    </>
                  ) : (
                    <>
                      <ShopeeLogo className="w-3.5 h-3.5 rounded-[4px]" />
                      <span>Shopee</span>
                    </>
                  )}
                </div>
              </div>
              <h1 className="text-2xl sm:text-4xl font-semibold text-[#000000] tracking-[-0.025em] mt-1">
                Valores Cobrados a Mais nas Suas Vendas
              </h1>
              <p className="text-sm sm:text-base text-[#60646c] mt-1 font-normal leading-relaxed tracking-[-0.01em]">
                Auditamos <strong className="text-[#000000] font-semibold">{audit.total_orders_analyzed} vendas</strong> da sua loja e encontramos{" "}
                <strong className="text-[#000000] font-semibold">{audit.total_divergent_orders} pedidos</strong> onde o marketplace cobrou mais do que deveria.
              </p>
            </div>

            <Link
              to="/"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[12px] bg-[#ffffff] border border-[#b9bbc6] text-[#000000] hover:bg-[#f3f3f7] text-xs font-semibold uppercase tracking-[-0.01em] transition shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Outra Planilha</span>
            </Link>
          </div>

          {/* =========================================================================
              BENTO GRID ANALYTICS
              ========================================================================= */}
          <AnalyticsBento
            totalRecoverable={audit.total_recoverable}
            freteRecoverable={audit.frete_recoverable}
            comissaoRecoverable={audit.comissao_recoverable}
            devolucaoRecoverable={audit.devolucao_recoverable}
            totalOrdersAnalyzed={audit.total_orders_analyzed}
            totalDivergentOrders={audit.total_divergent_orders}
            platform={audit.platform}
            topDivergentOrders={items.slice(0, 5).map((i) => ({
              orderId: i.order_id,
              sku: i.sku,
              expectedAmount: i.expected_amount,
              chargedAmount: i.charged_amount,
              recoverableAmount: i.recoverable_amount,
              errorType: i.error_type,
            }))}
          />

          {/* =========================================================================
              TABELA DE PEDIDOS DIVERGENTES (Amostra Gratuita + Paywall)
              ========================================================================= */}
          <section className="bg-[#ffffff] rounded-[12px] border border-[#b9bbc6] overflow-hidden">
            <div className="px-6 py-5 border-b border-[#b9bbc6] flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div>
                <h2 className="text-base sm:text-lg font-semibold text-[#000000] tracking-[-0.01em]">
                  {viewMode === "orders"
                    ? isPro
                      ? activeFilter === "all" && !selectedSkuFilter
                        ? `Lista Completa dos ${items.length} Pedidos com Cobrança a Mais`
                        : `${filteredItems.length} de ${items.length} Pedidos no Filtro Selecionado`
                      : activeFilter === "all" && !selectedSkuFilter
                        ? `Exemplo de Comprovação (${items.length} de ${audit.total_divergent_orders} pedidos encontrados)`
                        : `${filteredItems.length} ${filteredItems.length === 1 ? "pedido visível" : "pedidos visíveis"} neste filtro (de ${audit.total_divergent_orders} encontrados)`
                    : isPro
                      ? `Diagnóstico de Sangria por Anúncio (${filteredSkuGroups.length} Anúncios com Cobrança a Mais)`
                      : `Amostra de Anúncios com Sangria Financeira (${filteredSkuGroups.length} ${filteredSkuGroups.length === 1 ? "visível" : "visíveis"})`}
                </h2>
                <p className="text-xs sm:text-sm text-[#60646c] mt-0.5 font-normal tracking-[-0.01em]">
                  {viewMode === "orders"
                    ? isPro
                      ? "Copie os textos de contestação e envie no chat de suporte do marketplace para receber o estorno."
                      : "Abra esses 2 pedidos no painel do marketplace para conferir você mesmo a cobrança a maior antes de liberar os demais."
                    : "Identifique os produtos que geram prejuízo contínuo para estancar cobranças indevidas diretamente na ficha técnica do anúncio."}
                </p>
              </div>

              {/* Ações, Seletor de Visão e Filtros */}
              <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
                {/* Seletor de Visão (Por Pedido vs Por Anúncio) */}
                <div className="flex items-center gap-1 p-1 bg-[#f3f3f7] rounded-[12px] border border-[#b9bbc6]">
                  <button
                    type="button"
                    onClick={() => setViewMode("orders")}
                    className={`px-3 py-1.5 rounded-[8px] text-xs font-semibold uppercase tracking-[-0.01em] transition cursor-pointer flex items-center gap-1.5 ${viewMode === "orders"
                        ? "bg-[#000000] text-white shadow-xs"
                        : "text-[#60646c] hover:text-[#000000]"
                      }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Por Pedido</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode("skus")}
                    className={`px-3 py-1.5 rounded-[8px] text-xs font-semibold uppercase tracking-[-0.01em] transition cursor-pointer flex items-center gap-1.5 ${viewMode === "skus"
                        ? "bg-[#000000] text-white shadow-xs"
                        : "text-[#60646c] hover:text-[#000000]"
                      }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Por Anúncio (Sangria)</span>
                  </button>
                </div>

                {isPro && userPlanId === "escala" && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleExportCSV}
                      className="px-3 py-2 rounded-[12px] bg-[#f3f3f7] hover:bg-[#ffffff] text-[#000000] border border-[#b9bbc6] text-xs font-semibold uppercase tracking-[-0.01em] transition flex items-center gap-1.5 cursor-pointer"
                      title="Exportar dados em formato CSV para Excel ou ERP"
                    >
                      <Download className="w-3.5 h-3.5 text-[#ff5900]" />
                      <span>Exportar CSV</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExportSpreadsheet}
                      className="px-3.5 py-2 rounded-[12px] bg-[#000000] hover:bg-[#15191e] text-white text-xs font-semibold uppercase tracking-[-0.01em] transition flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Baixar .xlsx</span>
                    </button>
                  </div>
                )}

                {isPro && userPlanId !== "escala" && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPlanId("escala");
                      setIsCheckoutOpen(true);
                    }}
                    className="px-3 py-2 rounded-[12px] bg-[#f3f3f7] hover:bg-[#ffffff] text-[#000000] border border-[#b9bbc6] text-xs font-semibold uppercase tracking-[-0.01em] transition flex items-center gap-1.5 cursor-pointer"
                    title="Disponível no plano Operação Escala"
                  >
                    <Lock className="w-3.5 h-3.5 text-[#ff5900]" />
                    <span>Exportar Planilha (Escala)</span>
                  </button>
                )}

                {/* Filtros em Pílulas */}
                <div className="flex items-center gap-1 p-1 bg-[#f3f3f7] rounded-[12px] border border-[#b9bbc6] overflow-x-auto max-w-full">
                  {(
                    [
                      { id: "all", label: "Todos" },
                      { id: "frete", label: "Frete" },
                      { id: "comissao", label: "Comissão" },
                      { id: "devolucao", label: "Devoluções" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveFilter(tab.id)}
                      className={`px-3 py-1 rounded-[8px] text-xs font-semibold uppercase tracking-[-0.01em] transition cursor-pointer shrink-0 ${activeFilter === tab.id
                          ? "bg-[#000000] text-white"
                          : "text-[#60646c] hover:text-[#000000]"
                        }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Aviso de Filtro Ativo por Anúncio/SKU */}
            {selectedSkuFilter && (
              <div className="px-6 py-2.5 bg-[#f3f3f7] border-b border-[#b9bbc6] flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-semibold uppercase tracking-[-0.01em] text-[#60646c]">
                    Filtro ativo por Anúncio:
                  </span>
                  <span className="px-2.5 py-0.5 rounded-[6px] bg-[#ffffff] border border-[#b9bbc6] font-semibold text-[#000000]">
                    {selectedSkuFilter}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedSkuFilter(null)}
                  className="text-xs font-semibold text-[#ff5900] hover:text-[#e04f00] cursor-pointer flex items-center gap-1"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Limpar Filtro</span>
                </button>
              </div>
            )}

            {/* CONTEÚDO: Visão por Pedido */}
            {viewMode === "orders" && (
              <AuditOrdersList
                items={filteredItems}
                platform={audit.platform}
                isPro={isPro}
                expandedItemIds={expandedItemIds}
                copiedRowId={copiedRowId}
                supportReplyInputs={supportReplyInputs}
                aiGeneratedReplies={aiGeneratedReplies}
                aiReplyLoadingId={aiReplyLoadingId}
                aiReplyError={aiReplyError}
                copiedAiReplyId={copiedAiReplyId}
                onResetFilters={() => {
                  setActiveFilter("all");
                  setSelectedSkuFilter(null);
                }}
                onToggleExpand={toggleExpandItem}
                onCopyDispute={handleCopyDispute}
                onToggleStatus={handleToggleStatus}
                onSupportReplyInputChange={(itemId, value) =>
                  setSupportReplyInputs((prev) => ({ ...prev, [itemId]: value }))
                }
                onGenerateAiReply={handleGenerateAiReply}
                onCopyAiReply={handleCopyAiReply}
                onOpenCheckout={() => setIsCheckoutOpen(true)}
              />
            )}

            {/* CONTEÚDO: Visão por Anúncio (Sangria por SKU) */}
            {viewMode === "skus" && (
              <AuditSkuGroupsList
                groups={filteredSkuGroups}
                onResetFilter={() => setActiveFilter("all")}
                onSelectSku={(sku) => {
                  setSelectedSkuFilter(sku);
                  setViewMode("orders");
                }}
              />
            )}

            {/* SEÇÃO BLOQUEADA + PAYWALL (Sem vazamento de valores ou IDs no DOM) */}
            {!isPro && lockedOrdersCount > 0 && (
              <PaywallOverlay
                lockedOrdersCount={lockedOrdersCount}
                totalRecoverable={audit.total_recoverable}
                totalDivergentOrders={audit.total_divergent_orders}
                viewMode={viewMode}
                onOpenCheckout={() => setIsCheckoutOpen(true)}
              />
            )}
          </section>
        </main>
      </div>

      {/* Modal de Checkout Pix Transparente com Escolha de Plano e Ciclo */}
      {audit && isCheckoutOpen && (
        <Suspense fallback={null}>
          <CheckoutModal
            key={`${selectedPlanId}`}
            isOpen={isCheckoutOpen}
            onClose={handleCheckoutClose}
            initialPlanId={selectedPlanId}
            initialBilling="monthly"
            auditId={audit.id}
            totalOrders={audit.total_divergent_orders}
            onSuccess={handleCheckoutSuccess}
          />
        </Suspense>
      )}

      {/* Barra Fixa de Conversao no Mobile (Sticky Bottom Bar) */}
      {!isPro && !isCheckoutOpen && audit && (
        <aside
          aria-label="Acao de desbloqueio mobile"
          className="fixed bottom-0 inset-x-0 z-40 md:hidden bg-white/95 backdrop-blur-md border-t border-[#b9bbc6] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center justify-between gap-3"
        >
          <div className="flex flex-col">
            <span className="text-[10px] font-semibold uppercase tracking-[-0.01em] text-[#60646c]">
              Total a Recuperar
            </span>
            <span className="font-semibold text-base text-[#000000] leading-tight tabular-nums">
              +{formatBRL(audit.total_recoverable)}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setIsCheckoutOpen(true)}
            className="py-2.5 px-4 rounded-[12px] bg-[#ff5900] hover:bg-[#e04f00] text-white text-xs font-semibold uppercase tracking-[-0.01em] transition flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <span>Liberar Relatório Completo</span>
            <ArrowRight className="w-3.5 h-3.5 text-white" />
          </button>
        </aside>
      )}

      {/* Rodapé Full-Bleed Abyss (#000710) */}
      <footer className={`w-full bg-[#000710] text-white py-12 px-4 sm:px-6 mt-16 border-t border-[#15191e] ${!isPro ? "pb-24 md:pb-12" : ""}`}>
        <div className="max-w-[1200px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#b9bbc6]">
          <div className="flex items-center gap-3">
            <ConfereAiLogo className="h-7 w-auto rounded-[6px]" />
            <span>ConfereAI: Auditoria Financeira Independente para E-commerce · v{APP_VERSION}</span>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-[#b9bbc6]">
            <button
              type="button"
              onClick={() => setIsPrivacyOpen(true)}
              className="hover:text-white underline cursor-pointer"
            >
              Privacidade e LGPD
            </button>
            <span>•</span>
            <span>Tabelas Oficiais 2026: Mercado Livre, Shopee e Amazon</span>
          </div>
        </div>
      </footer>

      <PrivacyModal isOpen={isPrivacyOpen} onClose={() => setIsPrivacyOpen(false)} />
    </div>
  );
}

export default AuditResultPage;
