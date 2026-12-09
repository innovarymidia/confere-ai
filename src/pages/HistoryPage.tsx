import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  Calendar,
  ArrowRight,
  ShieldCheck,
  LogOut,
  UploadCloud,
  FileSpreadsheet,
  Trash2,
  X,
  RefreshCw,
  Link2,
  Unlink,
} from "lucide-react";
import { supabase } from "../lib/supabaseClient";
import { listLocalAudits, deleteLocalAudit } from "../lib/localAuditStorage";
import { APP_VERSION } from "../lib/utils";
import { formatBRL } from "../services/auditEngine";
import { LiquidGlassNavbar } from "../components/ui/liquid-glass-navbar";
import { MercadoLivreLogo, ShopeeLogo, AmazonLogo, ConfereAiLogo } from "../components/ui/marketplace-logos";
import { PrivacyModal } from "../components/ui/privacy-modal";

type SupportedOAuthPlatform = "mercadolivre" | "shopee";
type AuditPlatform = "mercadolivre" | "shopee" | "amazon";

interface SavedAudit {
  id: string;
  platform: AuditPlatform;
  total_orders_analyzed: number;
  total_divergent_orders: number;
  total_recoverable: number;
  created_at: string;
  file_name?: string;
  is_sample?: boolean;
}

interface MarketplaceConnection {
  id: string;
  platform: SupportedOAuthPlatform;
  seller_id: string;
  seller_nickname: string | null;
  last_synced_at: string | null;
  expires_at: string;
  created_at: string;
}

const PLATFORM_META: Record<AuditPlatform, { label: string }> = {
  mercadolivre: { label: "Mercado Livre" },
  shopee: { label: "Shopee" },
  amazon: { label: "Amazon" },
};
function formatDate(dateStr: string): string {
  try {
    const d = new Date(dateStr);
    return d.toLocaleDateString("pt-BR", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return dateStr;
  }
}

function formatDateTime(dateStr: string): string {
  try {
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime()) || d.getTime() === 0) return "";
    return d.toLocaleString("pt-BR", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return formatDate(dateStr);
  }
}

export function HistoryPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [audits, setAudits] = useState<SavedAudit[]>([]);
  const [connections, setConnections] = useState<MarketplaceConnection[]>([]);
  const [oauthLoadingPlatform, setOauthLoadingPlatform] = useState<SupportedOAuthPlatform | null>(null);
  const [syncingConnId, setSyncingConnId] = useState<string | null>(null);
  const [oauthFeedback, setOauthFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [isPro, setIsPro] = useState(false);
  const [planId, setPlanId] = useState<string>("free");
  const [subscriptionStatus, setSubscriptionStatus] = useState<string>("free");
  const [proExpiresAt, setProExpiresAt] = useState<string | null>(null);
  const [hasAsaasSubscription, setHasAsaasSubscription] = useState(false);
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [cancelLoading, setCancelLoading] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelSuccessMsg, setCancelSuccessMsg] = useState<string | null>(null);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);

  useEffect(() => {
    if (!isDeleteModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !deleteLoading) setIsDeleteModalOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isDeleteModalOpen, deleteLoading]);

  useEffect(() => {
    async function fetchUserAndAudits() {
      setLoading(true);

      let currentUserId: string | null = null;
      let email: string | null = null;

      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (user) {
          currentUserId = user.id;
          setUserId(user.id);
          email = user.email ?? null;
          setUserEmail(email);

          const { data: profile } = await supabase
            .from("profiles")
            .select("is_pro, plan_id, subscription_status, pro_expires_at, asaas_subscription_id")
            .eq("id", user.id)
            .maybeSingle();

          if (profile) {
            if (profile.is_pro) {
              setIsPro(true);
            }
            setPlanId(profile.plan_id || (profile.is_pro ? "pro" : "free"));
            setSubscriptionStatus(profile.subscription_status || "free");
            setProExpiresAt(profile.pro_expires_at || null);
            setHasAsaasSubscription(Boolean(profile.asaas_subscription_id));
          }
        }
      } catch {
        // Modo local
      }

      const loadedAudits: SavedAudit[] = [];

      // 1. Busca auditorias e conexões OAuth no Supabase se houver usuario autenticado
      if (currentUserId) {
        try {
          const { data, error } = await supabase
            .from("audits")
            .select("id, platform, total_orders_analyzed, total_divergent_orders, total_recoverable, created_at")
            .eq("user_id", currentUserId)
            .order("created_at", { ascending: false });

          if (!error && data) {
            loadedAudits.push(...(data as SavedAudit[]));
          }
        } catch {
          // Erro de rede ou tabela vazia
        }

        try {
          const { data: connData, error: connErr } = await supabase.rpc("get_my_marketplace_connections");
          if (!connErr && Array.isArray(connData)) {
            setConnections(connData as MarketplaceConnection[]);
          }
        } catch {
          // Migração OAuth ainda não aplicada
        }
      }

      // 2. Lê auditorias salvas no localStorage (sobrevive a fechar/recarregar aba)
      const localAudits = listLocalAudits();
      for (const local of localAudits) {
        if (!loadedAudits.some((a) => a.id === local.id)) {
          loadedAudits.push({
            id: local.id,
            platform: local.platform,
            total_orders_analyzed: local.total_orders_analyzed,
            total_divergent_orders: local.total_divergent_orders,
            total_recoverable: local.total_recoverable,
            created_at: local.created_at,
            file_name: local.file_name,
            is_sample: local.is_sample,
          });
        }
      }

      // Garante ordenação determinística da mais recente para a mais antiga
      loadedAudits.sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );

      setAudits(loadedAudits);
      setLoading(false);
    }

    fetchUserAndAudits();
  }, []);

  useEffect(() => {
    const connected = searchParams.get("connected") || (searchParams.get("ml_connected") === "1" ? "mercadolivre" : null);
    if (connected) {
      const label = PLATFORM_META[connected as SupportedOAuthPlatform]?.label || "Marketplace";
      setOauthFeedback({
        type: "success",
        text: `Conta ${label} conectada com sucesso! Clique em Auditar 30 dias para conferir suas vendas sem planilha.`,
      });
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const extractFunctionError = async (error: unknown, fallback: string): Promise<string> => {
    let msg = (error as { message?: string })?.message || fallback;
    const ctx = (error as { context?: { json?: () => Promise<{ error?: string }> } })?.context;
    if (ctx?.json) {
      try {
        const errJson = await ctx.json();
        if (errJson?.error) msg = errJson.error;
      } catch {
        // Mantém fallback
      }
    }
    return msg;
  };

  const handleConnectMarketplace = async (platform: SupportedOAuthPlatform) => {
    if (!userId) {
      navigate("/login?next=/historico");
      return;
    }

    setOauthLoadingPlatform(platform);
    setOauthFeedback(null);
    try {
      const { data, error } = await supabase.functions.invoke("marketplace-oauth-start", {
        body: {
          platform,
          redirectUri: `${window.location.origin}/oauth/callback`,
        },
      });

      if (error) {
        const msg = await extractFunctionError(
          error,
          `Não foi possível iniciar a conexão com ${PLATFORM_META[platform].label}.`
        );
        setOauthFeedback({ type: "error", text: msg });
        return;
      }

      if (data?.error || !data?.authUrl) {
        setOauthFeedback({
          type: "error",
          text: data?.error || "URL de autorização não retornada.",
        });
        return;
      }

      window.location.href = data.authUrl;
    } catch {
      setOauthFeedback({
        type: "error",
        text: `Erro de conexão ao iniciar autorização com ${PLATFORM_META[platform].label}.`,
      });
    } finally {
      setOauthLoadingPlatform(null);
    }
  };

  const handleSyncMarketplace = async (connectionId: string) => {
    setSyncingConnId(connectionId);
    setOauthFeedback(null);
    try {
      const { data, error } = await supabase.functions.invoke("marketplace-sync-audit", {
        body: { connectionId, days: 30 },
      });

      if (error) {
        const msg = await extractFunctionError(error, "Não foi possível sincronizar suas vendas.");
        setOauthFeedback({ type: "error", text: msg });
        return;
      }

      if (data?.error || !data?.auditId) {
        setOauthFeedback({
          type: "error",
          text: data?.error || "Nenhum relatório retornado na sincronização.",
        });
        return;
      }

      navigate(`/resultado/${data.auditId}`);
    } catch {
      setOauthFeedback({ type: "error", text: "Erro ao sincronizar pedidos. Tente novamente." });
    } finally {
      setSyncingConnId(null);
    }
  };

  const handleDisconnectStore = async (connectionId: string) => {
    try {
      const { error } = await supabase.from("marketplace_connections").delete().eq("id", connectionId);
      if (!error) {
        setConnections((prev) => prev.filter((c) => c.id !== connectionId));
        setOauthFeedback({ type: "success", text: "Loja desconectada com sucesso." });
      }
    } catch {
      setOauthFeedback({ type: "error", text: "Não foi possível desconectar a loja." });
    }
  };

  const handleDeleteAudit = async (auditIdToDelete: string) => {
    deleteLocalAudit(auditIdToDelete);
    setAudits((prev) => prev.filter((a) => a.id !== auditIdToDelete));

    if (userId) {
      try {
        await supabase
          .from("audits")
          .delete()
          .eq("id", auditIdToDelete)
          .eq("user_id", userId);
      } catch {
        // Ignora erro de rede ao excluir remotamente
      }
    }
  };

  const handleSignOut = async () => {
    try {
      await supabase.auth.signOut();
    } catch {
      // Ignora erro
    }
    setUserEmail(null);
    setIsPro(false);
    navigate("/");
  };

  const invokeCancelSubscription = async (): Promise<{ ok: boolean; error?: string; proExpiresAt?: string | null }> => {
    const { data, error } = await supabase.functions.invoke("cancel-subscription");

    if (error) {
      let msg = error.message || "Não foi possível cancelar a assinatura.";
      if ((error as { context?: { json?: () => Promise<{ error?: string }> } }).context?.json) {
        try {
          const errJson = await (error as { context: { json: () => Promise<{ error?: string }> } }).context.json();
          if (errJson?.error) msg = errJson.error;
        } catch {
          // Mantém mensagem padrão
        }
      }
      return { ok: false, error: msg };
    }

    if (data?.error) {
      return { ok: false, error: data.error };
    }

    return { ok: true, proExpiresAt: data?.proExpiresAt ?? null };
  };

  const handleCancelSubscription = async () => {
    setCancelLoading(true);
    setCancelError(null);
    try {
      const res = await invokeCancelSubscription();
      if (!res.ok) {
        setCancelError(res.error || "Não foi possível cancelar sua assinatura.");
        return;
      }

      setSubscriptionStatus("canceled");
      setHasAsaasSubscription(false);
      if (res.proExpiresAt) {
        setProExpiresAt(res.proExpiresAt);
        setCancelSuccessMsg(
          `Assinatura cancelada com sucesso. Nenhuma nova cobrança será feita e seu acesso permanece ativo até ${formatDate(res.proExpiresAt)}.`
        );
      } else {
        setIsPro(false);
        setCancelSuccessMsg("Assinatura cancelada com sucesso. Nenhuma nova cobrança será realizada.");
      }
      setIsCancelModalOpen(false);
    } catch {
      setCancelError("Erro de conexão ao cancelar assinatura. Tente novamente.");
    } finally {
      setCancelLoading(false);
    }
  };

  const handleDeleteAccount = async () => {
    setDeleteLoading(true);
    setDeleteError(null);
    try {
      if (userId) {
        // Cancela assinatura ativa no Asaas ANTES de excluir a conta para evitar cobranças futuras
        if (hasAsaasSubscription && subscriptionStatus !== "canceled") {
          const cancelRes = await invokeCancelSubscription();
          if (!cancelRes.ok) {
            setDeleteError(
              cancelRes.error ||
                "Não foi possível cancelar sua assinatura no Asaas. A exclusão foi interrompida para evitar cobranças futuras."
            );
            setDeleteLoading(false);
            return;
          }
        }

        const { error } = await supabase.rpc("delete_user_account");
        if (error) {
          // Fallback caso a RPC ainda nao tenha sido criada no banco remoto
          await supabase.from("audits").delete().eq("user_id", userId);
          await supabase.from("profiles").delete().eq("id", userId);
        }
      }
    } catch {
      // Fallback gracioso
    }

    try {
      await supabase.auth.signOut();
      sessionStorage.clear();
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && (key.startsWith("audit_") || key === "last_audit_id")) {
          localStorage.removeItem(key);
        }
      }
    } catch {
      // Ignora erro de limpeza local
    }

    setDeleteLoading(false);
    setIsDeleteModalOpen(false);
    navigate("/");
  };

  return (
    <div className="min-h-screen bg-[#ffffff] text-[#000000] flex flex-col justify-between">
      <div>
        <LiquidGlassNavbar variant="result" isPro={isPro} />

        <main className="max-w-[1200px] mx-auto px-4 sm:px-6 pt-36 sm:pt-40 pb-12 space-y-6">
          {/* Cabecalho de Boas-Vindas e Dados da Conta */}
          <div className="bg-[#ffffff] rounded-[12px] p-6 sm:p-8 border border-[#b9bbc6] space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div>
                <span className="text-xs font-semibold uppercase tracking-[-0.01em] text-[#60646c] block mb-1">
                  Minha Conta de Vendedor
                </span>
                <h1 className="text-2xl sm:text-3xl font-semibold text-[#000000] tracking-[-0.025em]">
                  Minhas Conferências
                </h1>
                <p className="text-sm text-[#60646c] mt-1 font-normal leading-relaxed tracking-[-0.01em]">
                  Consulte suas conferências de vendas e veja quanto dinheiro você tem para receber de volta.
                </p>
              </div>

              <div className="flex items-center gap-2.5 self-start md:self-auto flex-wrap">
                <div className="px-3.5 py-2 rounded-[6px] bg-[#f3f3f7] border border-[#b9bbc6] text-xs">
                  <span className="text-[#8b8d98] block text-[10px] font-semibold uppercase tracking-[-0.01em]">
                    Conta Cadastrada
                  </span>
                  <span className="text-[#000000] font-medium">
                    {userEmail || "Acesso Local Demo"}
                  </span>
                </div>

                <div className="px-3.5 py-2 rounded-[6px] bg-[#f3f3f7] border border-[#b9bbc6] text-xs flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#ff5900] shrink-0" />
                  <div>
                    <span className="text-[#8b8d98] block text-[10px] font-semibold uppercase tracking-[-0.01em]">
                      Status
                    </span>
                    <span className="text-[#000000] font-semibold">
                      {subscriptionStatus === "canceled" && isPro && proExpiresAt
                        ? `Cancelada (ativa até ${formatDate(proExpiresAt)})`
                        : isPro
                        ? planId === "escala"
                          ? "Operação Escala Ativo"
                          : "Pro Seller Ativo"
                        : subscriptionStatus === "overdue"
                        ? "Pagamento Pendente"
                        : "Plano Gratuito"}
                    </span>
                  </div>
                </div>

                {userEmail && subscriptionStatus === "active" && (
                  <button
                    type="button"
                    onClick={() => {
                      setCancelError(null);
                      setIsCancelModalOpen(true);
                    }}
                    className="px-3 py-2 rounded-[12px] border border-[#b9bbc6] bg-[#ffffff] hover:bg-red-50 text-xs font-semibold text-[#60646c] hover:text-red-700 hover:border-red-300 transition cursor-pointer"
                  >
                    Cancelar Assinatura
                  </button>
                )}

                {userEmail && (
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="p-2.5 rounded-[12px] border border-[#b9bbc6] text-[#60646c] hover:text-[#000000] hover:border-[#000000] transition cursor-pointer"
                    title="Sair da Conta"
                  >
                    <LogOut className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {cancelSuccessMsg && (
              <div className="p-3.5 rounded-[10px] bg-[#f3f3f7] border border-[#b9bbc6] text-xs text-[#000000] flex items-center justify-between gap-3">
                <span>{cancelSuccessMsg}</span>
                <button
                  type="button"
                  onClick={() => setCancelSuccessMsg(null)}
                  className="text-[#60646c] hover:text-[#000000] cursor-pointer shrink-0"
                  aria-label="Fechar aviso"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* LGPD Art. 18, VI: Direito a Exclusao dos Dados ou CTA de Login */}
            {userId ? (
              <div className="pt-4 border-t border-[#b9bbc6] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="text-[#60646c]">
                  <span className="font-semibold text-[#000000]">Privacidade e Direitos do Titular (LGPD):</span>{" "}
                  Você pode solicitar a eliminação definitiva dos seus dados e histórico a qualquer momento.{" "}
                  <button
                    type="button"
                    onClick={() => setIsPrivacyOpen(true)}
                    className="text-[#000000] underline font-medium hover:text-[#ff5900] cursor-pointer"
                  >
                    Ver Política de Privacidade
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setIsDeleteModalOpen(true)}
                  className="px-3 py-1.5 rounded-[8px] bg-[#f3f3f7] hover:bg-red-50 text-red-600 hover:text-red-700 border border-[#b9bbc6] hover:border-red-300 font-medium transition cursor-pointer flex items-center gap-1.5 shrink-0 self-start sm:self-auto"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Excluir minha conta e histórico</span>
                </button>
              </div>
            ) : (
              <div className="pt-4 border-t border-[#b9bbc6] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="text-[#60646c]">
                  <span className="font-semibold text-[#000000]">Você está visualizando conferências salvas neste navegador.</span>{" "}
                  Entre na sua conta para sincronizar e acessar seu histórico completo de qualquer dispositivo.
                </div>
                <Link
                  to="/login"
                  className="px-4 py-2 rounded-[8px] bg-[#ff5900] hover:bg-[#e04f00] text-white font-semibold transition shrink-0 self-start sm:self-auto"
                >
                  Entrar na Minha Conta
                </Link>
              </div>
            )}
          </div>

          {/* Integracao Automatica Multi-Marketplace (OAuth 2.0 - Sem Planilhas) */}
          <div className="bg-[#ffffff] rounded-[12px] p-6 border border-[#b9bbc6] space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-base font-semibold text-[#000000] tracking-[-0.01em]">
                    Auditoria Automática por API (Sem Planilhas)
                  </h2>
                  <span className="text-[10px] font-semibold uppercase tracking-[-0.01em] px-2 py-0.5 rounded-[6px] bg-[#f3f3f7] border border-[#b9bbc6] text-[#000000]">
                    OAuth Oficial
                  </span>
                </div>
                <p className="text-xs text-[#60646c] mt-0.5 leading-relaxed">
                  Conecte suas lojas oficiais do Mercado Livre ou Shopee para auditar fretes, comissões e devoluções em 1 clique. (Para Amazon, utilize o envio manual de planilha.)
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleConnectMarketplace("mercadolivre")}
                  disabled={oauthLoadingPlatform !== null}
                  className="px-3.5 py-2 rounded-[12px] bg-[#ffffff] hover:bg-[#f3f3f7] border border-[#b9bbc6] hover:border-[#000000] text-[#000000] text-xs font-semibold tracking-[-0.01em] transition inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <MercadoLivreLogo className="w-4 h-4 rounded-[3px]" />
                  <span>{oauthLoadingPlatform === "mercadolivre" ? "Conectando..." : "Mercado Livre"}</span>
                  <Link2 className="w-3.5 h-3.5 text-[#ff5900]" />
                </button>

                <button
                  type="button"
                  onClick={() => handleConnectMarketplace("shopee")}
                  disabled={oauthLoadingPlatform !== null}
                  className="px-3.5 py-2 rounded-[12px] bg-[#ffffff] hover:bg-[#f3f3f7] border border-[#b9bbc6] hover:border-[#000000] text-[#000000] text-xs font-semibold tracking-[-0.01em] transition inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <ShopeeLogo className="w-4 h-4 rounded-[3px]" />
                  <span>{oauthLoadingPlatform === "shopee" ? "Conectando..." : "Shopee"}</span>
                  <Link2 className="w-3.5 h-3.5 text-[#ff5900]" />
                </button>
              </div>
            </div>

            {oauthFeedback && (
              <div
                className={`p-3 rounded-[10px] text-xs flex items-center justify-between gap-3 border ${
                  oauthFeedback.type === "error"
                    ? "bg-red-50 border-red-200 text-red-700"
                    : "bg-[#f3f3f7] border-[#b9bbc6] text-[#000000]"
                }`}
              >
                <span>{oauthFeedback.text}</span>
                <button
                  type="button"
                  onClick={() => setOauthFeedback(null)}
                  className="cursor-pointer shrink-0 opacity-70 hover:opacity-100"
                  aria-label="Fechar aviso"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {connections.length > 0 && (
              <div className="divide-y divide-[#b9bbc6] border border-[#b9bbc6] rounded-[10px] overflow-hidden">
                {connections.map((conn) => (
                  <div
                    key={conn.id}
                    className="p-4 bg-[#f3f3f7]/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-start gap-3">
                      <div className="w-8 h-8 rounded-[6px] bg-white border border-[#b9bbc6] p-1 shrink-0 flex items-center justify-center">
                        {conn.platform === "mercadolivre" ? (
                          <MercadoLivreLogo className="w-full h-full" />
                        ) : (
                          <ShopeeLogo className="w-full h-full" />
                        )}
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-[#000000]">
                            {conn.seller_nickname || `Loja #${conn.seller_id}`}
                          </span>
                          <span className="text-[10px] font-semibold uppercase px-2 py-0.5 rounded-[6px] bg-white border border-[#b9bbc6] text-[#000000]">
                            {PLATFORM_META[conn.platform]?.label || conn.platform}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#60646c] mt-0.5">
                          {conn.last_synced_at
                            ? `Última auditoria automática em ${formatDate(conn.last_synced_at)}`
                            : "Pronta para primeira auditoria automática"}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleSyncMarketplace(conn.id)}
                        disabled={syncingConnId === conn.id}
                        className="px-3.5 py-2 rounded-[10px] bg-[#000000] hover:bg-[#15191e] text-white text-xs font-semibold uppercase tracking-[-0.01em] transition inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 text-[#ff5900] ${syncingConnId === conn.id ? "animate-spin" : ""}`} />
                        <span>{syncingConnId === conn.id ? "Auditando..." : "Auditar 30 Dias"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDisconnectStore(conn.id)}
                        className="p-2 rounded-[10px] border border-[#b9bbc6] bg-white hover:bg-red-50 text-[#60646c] hover:text-red-600 hover:border-red-300 transition cursor-pointer"
                        title="Desconectar loja"
                      >
                        <Unlink className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Listagem das Auditorias */}
          {loading ? (
            <div className="bg-[#ffffff] rounded-[12px] p-12 border border-[#b9bbc6] flex flex-col items-center justify-center text-center">
              <div className="w-8 h-8 border-2 border-[#000000] border-t-transparent rounded-full animate-spin mb-3" />
              <p className="text-xs font-semibold uppercase tracking-[-0.01em] text-[#60646c]">
                Carregando relatórios...
              </p>
            </div>
          ) : audits.length === 0 ? (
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
          ) : (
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
                      <div
                        className="w-10 h-10 rounded-[6px] flex items-center justify-center p-1 shrink-0 border border-[#b9bbc6] bg-[#f3f3f7]"
                      >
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
                          <span className="text-xs text-[#8b8d98] flex items-center gap-1">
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
                            <strong className="text-[#000000]">{item.total_orders_analyzed}</strong> pedidos analisados
                          </span>
                          <span className="text-[#8b8d98]">•</span>
                          <span className="text-[#000000]">
                            <strong>{item.total_divergent_orders}</strong> com cobrança a maior
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between md:justify-end gap-3 sm:gap-5 pt-3 md:pt-0 border-t md:border-t-0 border-[#b9bbc6]">
                      <div className="text-left md:text-right">
                        <span className="text-[10px] font-semibold uppercase tracking-[-0.01em] text-[#6f737b] block">
                          Valor a Recuperar
                        </span>
                        <span className="text-xl sm:text-2xl font-semibold text-[#000000]">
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
                          onClick={() => handleDeleteAudit(item.id)}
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
          )}
        </main>
      </div>

      {/* Rodapé Full-Bleed Abyss (#000710) */}
      <footer className="w-full bg-[#000710] text-white py-12 px-4 sm:px-6 mt-16 border-t border-[#15191e]">
        <div className="max-w-[1200px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#b9bbc6]">
          <div className="flex items-center gap-3">
            <ConfereAiLogo className="h-7 w-auto rounded-[6px]" />
            <span>ConfereAI: Auditoria Financeira Independente para E-commerce · v{APP_VERSION}</span>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-[#6f737b]">
            <button
              type="button"
              onClick={() => setIsPrivacyOpen(true)}
              className="hover:text-white underline cursor-pointer"
            >
              Privacidade (LGPD)
            </button>
            <span>•</span>
            <span>Painel do Vendedor</span>
          </div>
        </div>
      </footer>

      <PrivacyModal isOpen={isPrivacyOpen} onClose={() => setIsPrivacyOpen(false)} />

      {/* Modal de Cancelamento de Assinatura (1 Clique) */}
      {isCancelModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-[#ffffff] border border-[#b9bbc6] rounded-[12px] max-w-md w-full p-6 shadow-2xl relative space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#b9bbc6]">
              <h3 className="text-base font-semibold text-[#000000]">
                Cancelar Assinatura
              </h3>
              <button
                type="button"
                onClick={() => !cancelLoading && setIsCancelModalOpen(false)}
                className="p-1.5 rounded-[6px] hover:bg-[#f3f3f7] text-[#60646c] hover:text-[#000000] transition cursor-pointer"
                disabled={cancelLoading}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-[#60646c] leading-relaxed">
              <p>
                Sua assinatura será cancelada imediatamente no Asaas e nenhuma nova cobrança será gerada.
              </p>
              {proExpiresAt && (
                <p>
                  Você continuará com acesso liberado até o fim do período já pago (
                  <strong className="text-[#000000]">{formatDate(proExpiresAt)}</strong>).
                </p>
              )}
              {cancelError && (
                <div className="p-3 rounded-[8px] bg-red-50 border border-red-200 text-red-700 font-medium">
                  {cancelError}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#b9bbc6]">
              <button
                type="button"
                onClick={() => setIsCancelModalOpen(false)}
                disabled={cancelLoading}
                className="px-4 py-2 rounded-[8px] border border-[#b9bbc6] bg-[#ffffff] hover:bg-[#f3f3f7] text-xs font-semibold text-[#000000] transition cursor-pointer"
              >
                Manter Assinatura
              </button>
              <button
                type="button"
                onClick={handleCancelSubscription}
                disabled={cancelLoading}
                className="px-4 py-2 rounded-[8px] bg-red-600 hover:bg-red-700 text-xs font-semibold text-white transition cursor-pointer disabled:opacity-50"
              >
                {cancelLoading ? "Cancelando..." : "Confirmar Cancelamento"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Confirmacao de Exclusao (LGPD Art. 18, VI) */}
      {isDeleteModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleteLoading) setIsDeleteModalOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-account-modal-title"
            className="bg-[#ffffff] border border-[#b9bbc6] rounded-[12px] max-w-md w-full p-6 shadow-2xl relative space-y-4"
          >
            <div className="flex items-center justify-between pb-3 border-b border-[#b9bbc6]">
              <div className="flex items-center gap-2 text-red-600">
                <Trash2 className="w-5 h-5 shrink-0" />
                <h3 id="delete-account-modal-title" className="text-base font-semibold text-[#000000]">
                  Excluir conta e dados pessoais
                </h3>
              </div>
              <button
                type="button"
                onClick={() => !deleteLoading && setIsDeleteModalOpen(false)}
                className="p-1.5 rounded-[6px] hover:bg-[#f3f3f7] text-[#60646c] hover:text-[#000000] transition cursor-pointer"
                disabled={deleteLoading}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-[#60646c] leading-relaxed">
              <p>
                Em conformidade com o <strong className="text-[#000000]">Art. 18, VI da LGPD</strong>, você tem o direito de solicitar a eliminação definitiva de todos os dados tratados com o seu consentimento.
              </p>
              <div className="p-3 rounded-[8px] bg-red-50 border border-red-200 text-red-700">
                <strong>Atenção:</strong> Esta ação é irreversível. Todas as suas conferências registradas, relatórios de divergência e vínculo de usuário serão permanentemente eliminados (qualquer assinatura ativa no Asaas também será cancelada automaticamente).
              </div>
              {deleteError && (
                <div className="p-3 rounded-[8px] bg-red-50 border border-red-300 text-red-700 font-medium">
                  {deleteError}
                </div>
              )}
              <p>
                Deseja realmente prosseguir com a exclusão definitiva?
              </p>
            </div>

            <div className="flex items-center justify-end gap-3 pt-3 border-t border-[#b9bbc6]">
              <button
                type="button"
                onClick={() => setIsDeleteModalOpen(false)}
                disabled={deleteLoading}
                className="px-4 py-2 rounded-[8px] border border-[#b9bbc6] bg-[#ffffff] hover:bg-[#f3f3f7] text-xs font-semibold text-[#000000] transition cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleDeleteAccount}
                disabled={deleteLoading}
                className="px-4 py-2 rounded-[8px] bg-red-600 hover:bg-red-700 text-xs font-semibold text-white transition cursor-pointer flex items-center gap-2 disabled:opacity-50"
              >
                {deleteLoading ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Excluindo...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Confirmar Exclusão</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default HistoryPage;
