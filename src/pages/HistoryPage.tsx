import { useEffect, useState, useCallback } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ShieldCheck, LogOut, Trash2, X } from "lucide-react";
import { supabase } from "../lib/supabaseClient";
import { listLocalAudits, deleteLocalAudit, clearAllLocalAudits } from "../lib/localAuditStorage";
import { APP_VERSION } from "../lib/utils";
import { LiquidGlassNavbar } from "../components/ui/liquid-glass-navbar";
import { ConfereAiLogo } from "../components/ui/marketplace-logos";
import { PrivacyModal } from "../components/ui/privacy-modal";
import { PushNotificationToggle } from "../components/ui/push-notification-toggle";
import { AccountDangerModals } from "./history/AccountDangerModals";
import { AuditHistoryList, type SavedAudit } from "./history/AuditHistoryList";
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

    const loadedAudits: SavedAudit[] = [];

    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (user) {
        currentUserId = user.id;
        setUserId(user.id);
        email = user.email ?? null;
        setUserEmail(email);

        // Busca perfil e auditorias em paralelo
        const [profileRes, auditsRes] = await Promise.all([
          supabase
            .from("profiles")
            .select("is_pro, plan_id, subscription_status, pro_expires_at")
            .eq("id", user.id)
            .maybeSingle(),
          supabase
            .from("audits")
            .select("id, platform, total_orders_analyzed, total_divergent_orders, total_recoverable, created_at")
            .eq("user_id", currentUserId)
            .order("created_at", { ascending: false }),
        ]);

        const profile = profileRes.data;
        if (profile) {
          setIsPro(Boolean(profile.is_pro));
          setPlanId(profile.plan_id || (profile.is_pro ? "pro" : "free"));
          setSubscriptionStatus(profile.subscription_status || "free");
          setProExpiresAt(profile.pro_expires_at || null);
        }

        if (auditsRes.error) {
          setFetchError("Não foi possível carregar suas conferências da nuvem. Exibindo registros locais.");
        } else if (auditsRes.data) {
          loadedAudits.push(...(auditsRes.data as SavedAudit[]));
        }
      }
    } catch {
      if (currentUserId) {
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
    <div className="min-h-dvh bg-[#ffffff] text-[#000000] flex flex-col justify-between">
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

            {userId && <PushNotificationToggle userId={userId} />}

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
          <AuditHistoryList
            audits={audits}
            loading={loading}
            formatDate={formatDate}
            formatDateTime={formatDateTime}
            onDeleteAudit={handleDeleteAudit}
          />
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

      <AccountDangerModals
        isCancelModalOpen={isCancelModalOpen}
        cancelLoading={cancelLoading}
        cancelError={cancelError}
        proExpiresAtFormatted={proExpiresAt ? formatDate(proExpiresAt) : null}
        onCloseCancel={() => setIsCancelModalOpen(false)}
        onConfirmCancel={handleCancelSubscription}
        isDeleteModalOpen={isDeleteModalOpen}
        deleteLoading={deleteLoading}
        deleteError={deleteError}
        onCloseDelete={() => setIsDeleteModalOpen(false)}
        onConfirmDelete={handleDeleteAccount}
      />
    </div>
  );
}

export default HistoryPage;
