import { useEffect, useState, useCallback } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Calendar,
  ArrowRight,
  ShieldCheck,
  LogOut,
  UploadCloud,
  FileSpreadsheet,
  Trash2,
  X,
} from "lucide-react";
import { supabase } from "../lib/supabaseClient";
import { listLocalAudits, deleteLocalAudit, clearAllLocalAudits } from "../lib/localAuditStorage";
import { APP_VERSION } from "../lib/utils";
import { formatBRL } from "../services/auditEngine";
import { LiquidGlassNavbar } from "../components/ui/liquid-glass-navbar";
import { MercadoLivreLogo, ShopeeLogo, AmazonLogo, ConfereAiLogo } from "../components/ui/marketplace-logos";
import { Dialog } from "../components/ui/dialog";
import { PrivacyModal } from "../components/ui/privacy-modal";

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
  const [audits, setAudits] = useState<SavedAudit[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [isPro, setIsPro] = useState(false);
  const [planId, setPlanId] = useState<string>("free");
  const [subscriptionStatus, setSubscriptionStatus] = useState<string>("free");
  const [proExpiresAt, setProExpiresAt] = useState<string | null>(null);
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [cancelLoading, setCancelLoading] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelSuccessMsg, setCancelSuccessMsg] = useState<string | null>(null);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);

  const fetchUserAndAudits = useCallback(async () => {
    setLoading(true);
    setFetchError(null);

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
          .select("is_pro, plan_id, subscription_status, pro_expires_at")
          .eq("id", user.id)
          .maybeSingle();

        if (profile) {
          setIsPro(Boolean(profile.is_pro));
          setPlanId(profile.plan_id || (profile.is_pro ? "pro" : "free"));
          setSubscriptionStatus(profile.subscription_status || "free");
          setProExpiresAt(profile.pro_expires_at || null);
        }
      }
    } catch {
      // Modo local
    }

    const loadedAudits: SavedAudit[] = [];

    if (currentUserId) {
      try {
        const { data, error } = await supabase
          .from("audits")
          .select("id, platform, total_orders_analyzed, total_divergent_orders, total_recoverable, created_at")
          .eq("user_id", currentUserId)
          .order("created_at", { ascending: false });

        if (error) {
          setFetchError("Não foi possível carregar suas conferências da nuvem. Exibindo registros locais.");
        } else if (data) {
          loadedAudits.push(...(data as SavedAudit[]));
        }
      } catch {
        setFetchError("Erro de conexão ao buscar conferências da nuvem. Exibindo registros locais.");
      }
    }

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

    loadedAudits.sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );

    setAudits(loadedAudits);
    setLoading(false);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchUserAndAudits();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchUserAndAudits]);

  const handleDeleteAudit = async (auditIdToDelete: string) => {
    setActionError(null);
    const previousAudits = audits;
    setAudits((prev) => prev.filter((a) => a.id !== auditIdToDelete));

    if (userId) {
      try {
        const { error } = await supabase
          .from("audits")
          .delete()
          .eq("id", auditIdToDelete)
          .eq("user_id", userId);
        if (error) {
          setAudits(previousAudits);
          setActionError("Não foi possível excluir a auditoria na nuvem. Tente novamente.");
          return;
        }
      } catch {
        setAudits(previousAudits);
        setActionError("Erro de conexão ao excluir a auditoria. Tente novamente.");
        return;
      }
    }

    deleteLocalAudit(auditIdToDelete);
  };

  const handleSignOut = async () => {
    try {
      await supabase.auth.signOut();
    } catch {
      // Ignora erro
    }
    clearAllLocalAudits();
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
        const { data, error } = await supabase.functions.invoke("delete-account");
        if (error) {
          let msg = "Não foi possível concluir a exclusão da sua conta. Tente novamente.";
          const ctx = (error as { context?: { json?: () => Promise<{ error?: string }> } }).context;
          if (ctx?.json) {
            try {
              const errJson = await ctx.json();
              if (errJson?.error) msg = errJson.error;
            } catch {
              // Mantém fallback
            }
          }
          setDeleteError(msg);
          return;
        }

        if (data?.error || !data?.deleted) {
          setDeleteError(data?.error || "Não foi possível confirmar a exclusão da conta.");
          return;
        }
      }

      try {
        await supabase.auth.signOut();
      } catch {
        // Sessão já invalidada no servidor
      }

      sessionStorage.clear();
      clearAllLocalAudits();
      setIsDeleteModalOpen(false);
      navigate("/");
    } catch {
      setDeleteError("Erro de conexão ao excluir sua conta. Nenhuma alteração foi confirmada.");
    } finally {
      setDeleteLoading(false);
    }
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
                  <span className="text-[#60646c] block text-[10px] font-semibold uppercase tracking-[-0.01em]">
                    Conta Cadastrada
                  </span>
                  <span className="text-[#000000] font-medium">
                    {userEmail || "Acesso Local Demo"}
                  </span>
                </div>

                <div className="px-3.5 py-2 rounded-[6px] bg-[#f3f3f7] border border-[#b9bbc6] text-xs flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#ff5900] shrink-0" />
                  <div>
                    <span className="text-[#60646c] block text-[10px] font-semibold uppercase tracking-[-0.01em]">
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
                    aria-label="Sair da conta"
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

          {(fetchError || actionError) && (
            <div role="alert" className="p-4 rounded-[12px] bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between gap-3">
              <span>{actionError || fetchError}</span>
              <button
                type="button"
                onClick={() => {
                  setActionError(null);
                  fetchUserAndAudits();
                }}
                className="px-3 py-1.5 rounded-[8px] bg-white border border-red-300 text-red-700 font-semibold hover:bg-red-100 transition cursor-pointer shrink-0"
              >
                Tentar novamente
              </button>
            </div>
          )}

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
          <div className="flex items-center gap-3 text-[11px] text-[#b9bbc6]">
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
      <Dialog
        isOpen={isCancelModalOpen}
        onClose={() => !cancelLoading && setIsCancelModalOpen(false)}
        labelledBy="cancel-subscription-modal-title"
        overlayClassName="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
        className="bg-[#ffffff] border border-[#b9bbc6] rounded-[12px] max-w-md w-full p-6 shadow-2xl relative space-y-4"
      >
        <div className="flex items-center justify-between pb-3 border-b border-[#b9bbc6]">
          <h3 id="cancel-subscription-modal-title" className="text-base font-semibold text-[#000000]">
            Cancelar Assinatura
          </h3>
          <button
            type="button"
            onClick={() => !cancelLoading && setIsCancelModalOpen(false)}
            className="p-1.5 rounded-[6px] hover:bg-[#f3f3f7] text-[#60646c] hover:text-[#000000] transition cursor-pointer"
            disabled={cancelLoading}
            aria-label="Fechar modal de cancelamento"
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
            <div role="alert" className="p-3 rounded-[8px] bg-red-50 border border-red-200 text-red-700 font-medium">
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
      </Dialog>

      {/* Modal de Confirmação de Exclusão (LGPD Art. 18, VI) */}
      <Dialog
        isOpen={isDeleteModalOpen}
        onClose={() => !deleteLoading && setIsDeleteModalOpen(false)}
        labelledBy="delete-account-modal-title"
        overlayClassName="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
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
            aria-label="Fechar modal de exclusão"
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
            <div role="alert" className="p-3 rounded-[8px] bg-red-50 border border-red-300 text-red-700 font-medium">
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
      </Dialog>
    </div>
  );
}

export default HistoryPage;
