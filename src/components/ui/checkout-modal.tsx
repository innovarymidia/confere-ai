import * as React from "react";
import { useState, useMemo, useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { X, Check, Copy, ArrowRight, ShieldCheck, Sparkles, Eye, EyeOff, Lock, AlertCircle, CreditCard, QrCode, ExternalLink } from "lucide-react";
import { supabase, translateAuthError } from "@/lib/supabaseClient";
import { getLocalAudit } from "@/lib/localAuditStorage";
import { copyToClipboard } from "@/lib/clipboard";
import { Dialog } from "./dialog";
import { PrivacyModal } from "./privacy-modal";
import { PushNotificationToggle } from "./push-notification-toggle";

function formatWhatsappMask(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 11);
  if (digits.length <= 2) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

function formatCpfCnpjMask(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 14);
  if (digits.length <= 11) {
    if (digits.length <= 3) return digits;
    if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
    if (digits.length <= 9) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
  }
  if (digits.length <= 12) {
    return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8)}`;
  }
  return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}`;
}

export interface CheckoutModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialPlanId?: "pro" | "escala";
  initialBilling?: "monthly" | "yearly";
  auditId?: string;
  totalOrders?: number;
  onSuccess?: () => void;
}

export function CheckoutModal({
  isOpen,
  onClose,
  initialPlanId = "pro",
  initialBilling = "monthly",
  auditId,
  totalOrders,
  onSuccess,
}: CheckoutModalProps) {
  const [selectedPlanId, setSelectedPlanId] = useState<"pro" | "escala">(initialPlanId);
  const [selectedBilling, setSelectedBilling] = useState<"monthly" | "yearly">(initialBilling);
  const [paymentMethod, setPaymentMethod] = useState<"PIX" | "PIX_SINGLE" | "CREDIT_CARD">("PIX");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [currentUserEmail, setCurrentUserEmail] = useState<string | null>(null);
  const [whatsapp, setWhatsapp] = useState("");
  const [cpfCnpj, setCpfCnpj] = useState("");
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [accountExistsAlert, setAccountExistsAlert] = useState<{ message: string; email: string } | null>(null);
  const [recoverySent, setRecoverySent] = useState(false);
  const [recoveryLoading, setRecoveryLoading] = useState(false);
  const [pixData, setPixData] = useState<{ qrCodeBase64: string; copyPaste: string; invoiceUrl?: string | null } | null>(null);
  const [cardCheckoutUrl, setCardCheckoutUrl] = useState<string | null>(null);
  const [pixCopied, setPixCopied] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Preço total do ciclo
  const currentPlanPrice = useMemo(() => {
    if (selectedPlanId === "escala") {
      return selectedBilling === "yearly" ? 1416 : 147;
    }
    return selectedBilling === "yearly" ? 648 : 67;
  }, [selectedPlanId, selectedBilling]);

  // Identifica se o usuário já possui login ativo no navegador
  useEffect(() => {
    async function checkCurrentSession() {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (user) {
          setIsLoggedIn(true);
          setCurrentUserEmail(user.email || null);
          if (user.email) setEmail(user.email);
          if (user.user_metadata?.full_name) setFullName(user.user_metadata.full_name);
          setUserId(user.id);
        } else {
          setIsLoggedIn(false);
          setCurrentUserEmail(null);
        }
      } catch {
        setIsLoggedIn(false);
      }
    }

    if (isOpen) {
      checkCurrentSession();
    }
  }, [isOpen]);

  // Monitora aprovação do pagamento apenas quando o modal está aberto e há cobrança ativa
  // Verifica também se o plan_id corresponde ao plano escolhido (permite upgrade Pro -> Escala)
  const isAwaitingPayment = isOpen && Boolean(userId) && Boolean(pixData || cardCheckoutUrl);
  useEffect(() => {
    if (!isAwaitingPayment || !userId) return;

    let isSubscribed = true;

    const isTargetPlanActive = (profile: { is_pro?: boolean; plan_id?: string | null } | null | undefined) => {
      if (!profile?.is_pro) return false;
      if (selectedPlanId === "escala") {
        return profile.plan_id === "escala";
      }
      return true;
    };

    const channel = supabase
      .channel(`checkout_profile_${userId}_${selectedPlanId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "profiles",
          filter: `id=eq.${userId}`,
        },
        (payload) => {
          const updatedProfile = payload.new as { is_pro?: boolean; plan_id?: string | null };
          if (isTargetPlanActive(updatedProfile) && isSubscribed) {
            onSuccess?.();
            onClose();
          }
        }
      )
      .subscribe();

    const pollInterval = setInterval(async () => {
      try {
        const { data } = await supabase
          .from("profiles")
          .select("is_pro, plan_id")
          .eq("id", userId)
          .maybeSingle();

        if (isTargetPlanActive(data) && isSubscribed) {
          onSuccess?.();
          onClose();
        }
      } catch {
        // Ignora erro momentâneo de rede
      }
    }, 3000);

    return () => {
      isSubscribed = false;
      clearInterval(pollInterval);
      supabase.removeChannel(channel);
    };
  }, [isAwaitingPayment, userId, selectedPlanId, onSuccess, onClose]);

  const handleSendRecoveryLink = async () => {
    const targetEmail = accountExistsAlert?.email || email;
    if (!targetEmail) return;

    setRecoveryLoading(true);
    setCheckoutError(null);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(
        targetEmail.trim().toLowerCase(),
        {
          redirectTo: `${window.location.origin}/login`,
        }
      );

      if (error) {
        // Fallback OTP/Magic Link
        await supabase.auth.signInWithOtp({
          email: targetEmail.trim().toLowerCase(),
          options: {
            emailRedirectTo: `${window.location.origin}/login`,
          },
        });
      }
      setRecoverySent(true);
    } catch {
      setCheckoutError("Não foi possível enviar o link de recuperação. Tente fazer login diretamente.");
    } finally {
      setRecoveryLoading(false);
    }
  };

  const handleGeneratePix = async (e: React.FormEvent) => {
    e.preventDefault();
    setCheckoutLoading(true);
    setCheckoutError(null);
    setAccountExistsAlert(null);

    const normalizedEmail = email.trim().toLowerCase();
    // Abre aba de forma síncrona no clique para evitar popup blocker no mobile (iOS/Android)
    const cardWindow =
      paymentMethod === "CREDIT_CARD" ? window.open("about:blank", "_blank") : null;
    let cardWindowNavigated = false;

    try {
      // 1. Garante autenticação no Supabase Auth no client antes de invocar create-checkout
      // (a senha nunca trafega para a Edge Function)
      let activeUserId = userId;
      if (!isLoggedIn) {
        if (!password || password.trim().length < 6) {
          setCheckoutError("Crie ou digite uma senha com no mínimo 6 caracteres para acessar sua conta.");
          return;
        }

        const { data: signInData, error: signInErr } = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password: password.trim(),
        });

        if (!signInErr && signInData?.user) {
          activeUserId = signInData.user.id;
          setIsLoggedIn(true);
          setCurrentUserEmail(signInData.user.email || normalizedEmail);
          setUserId(signInData.user.id);
        } else {
          // Tenta criar nova conta no client via Supabase Auth
          const { data: signUpData, error: signUpErr } = await supabase.auth.signUp({
            email: normalizedEmail,
            password: password.trim(),
            options: {
              data: { full_name: fullName.trim() },
            },
          });

          if (signUpErr) {
            const lowerMsg = signUpErr.message.toLowerCase();
            if (lowerMsg.includes("already registered") || lowerMsg.includes("already exists")) {
              setAccountExistsAlert({
                message:
                  "Este e-mail já possui cadastro no ConfereAI. Digite sua senha correta abaixo ou solicite a recuperação de acesso.",
                email: normalizedEmail,
              });
              return;
            }
            throw new Error(translateAuthError(signUpErr));
          }

          if (!signUpData.session || !signUpData.user) {
            setCheckoutError(
              "Enviamos um e-mail de confirmação para sua caixa de entrada. Confirme seu cadastro e faça login para finalizar o pagamento."
            );
            return;
          }

          activeUserId = signUpData.user.id;
          setIsLoggedIn(true);
          setCurrentUserEmail(signUpData.user.email || normalizedEmail);
          setUserId(signUpData.user.id);
        }
      }

      const localAudit = auditId ? getLocalAudit(auditId) : null;
      const claimToken = localAudit?.claim_token ?? undefined;

      const { data, error } = await supabase.functions.invoke("create-checkout", {
        body: {
          fullName: fullName.trim(),
          email: normalizedEmail,
          whatsapp,
          cpfCnpj,
          auditId: auditId || "direct",
          claimToken,
          planId: selectedPlanId,
          billing: selectedBilling,
          paymentMethod,
        },
      });

      if (error) {
        let msg = error.message || "Falha ao gerar cobrança no Asaas.";
        const ctx = (error as { context?: { json?: () => Promise<{ error?: string }> } }).context;
        if (ctx?.json) {
          try {
            const errJson = await ctx.json();
            if (errJson?.error) msg = errJson.error;
          } catch {
            // Ignora
          }
        }
        throw new Error(msg);
      }

      if (data?.error) {
        throw new Error(data.error);
      }

      if (data?.userId) {
        setUserId(data.userId);
      } else if (activeUserId) {
        setUserId(activeUserId);
      }

      if (data?.paymentMethod === "CREDIT_CARD" && data?.invoiceUrl) {
        setCardCheckoutUrl(data.invoiceUrl);
        if (cardWindow && !cardWindow.closed) {
          cardWindow.location.href = data.invoiceUrl;
          cardWindowNavigated = true;
        }
      } else {
        setPixData({
          qrCodeBase64: data.qrCodeBase64,
          copyPaste: data.copyPaste,
          invoiceUrl: data.invoiceUrl ?? null,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro ao gerar cobrança Pix.";
      setCheckoutError(msg);
    } finally {
      if (cardWindow && !cardWindow.closed && !cardWindowNavigated) {
        cardWindow.close();
      }
      setCheckoutLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <>
      <Dialog
        isOpen={isOpen}
        onClose={onClose}
        labelledBy="checkout-modal-title"
        className="relative w-full max-w-lg bg-[#ffffff] rounded-[12px] shadow-modal border border-[#b9bbc6] p-6 sm:p-8 max-h-[92vh] overflow-y-auto"
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 text-[#60646c] hover:text-[#000000] p-1.5 rounded-[12px] border border-[#b9bbc6] hover:border-[#000000] transition cursor-pointer"
          aria-label="Fechar"
        >
          <X className="w-4 h-4" />
        </button>

        {!pixData && !cardCheckoutUrl ? (
          <>
            <div className="flex items-center gap-2 mb-1">
              <span className="text-xs font-semibold uppercase tracking-[-0.01em] text-[#60646c] flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#ff5900]" />
                Auditoria Oficial ConfereAI
              </span>
            </div>

            <h3 id="checkout-modal-title" className="text-2xl font-semibold text-[#000000] tracking-[-0.025em] mt-1">
              {totalOrders
                ? `Liberar Lista Completa (${totalOrders} Pedidos)`
                : "Ativar Assinatura ConfereAI"}
            </h3>
            <p className="text-xs sm:text-sm text-[#60646c] mt-1 font-normal leading-relaxed tracking-[-0.01em]">
              {paymentMethod === "CREDIT_CARD"
                ? "Escolha o plano ideal e finalize com cartão de crédito para liberação imediata da sua conta."
                : "Escolha o plano ideal e gere o Pix para liberação imediata da sua conta."}
            </p>

            {/* Alternador Mensal ou Anual */}
            <div className="flex items-center justify-between p-1 bg-[#f3f3f7] border border-[#b9bbc6] rounded-[12px] mt-4 mb-3">
              <button
                type="button"
                aria-pressed={selectedBilling === "monthly"}
                onClick={() => setSelectedBilling("monthly")}
                className={`flex-1 py-1.5 text-xs font-semibold tracking-[-0.01em] rounded-[8px] transition cursor-pointer text-center ${
                  selectedBilling === "monthly"
                    ? "bg-[#000000] text-white"
                    : "text-[#60646c] hover:text-[#000000]"
                }`}
              >
                Cobrança Mensal
              </button>
              <button
                type="button"
                aria-pressed={selectedBilling === "yearly"}
                onClick={() => setSelectedBilling("yearly")}
                className={`flex-1 py-1.5 text-xs font-semibold tracking-[-0.01em] rounded-[8px] transition cursor-pointer flex items-center justify-center gap-1.5 ${
                  selectedBilling === "yearly"
                    ? "bg-[#000000] text-white"
                    : "text-[#60646c] hover:text-[#000000]"
                }`}
              >
                <span>Plano Anual</span>
                <span className="text-[10px] text-[#000000] bg-white px-1.5 py-0.5 rounded-[4px] border border-[#b9bbc6]">
                  19% OFF
                </span>
              </button>
            </div>

            {/* Seleção de Planos (Pro vs Escala) */}
            <div role="radiogroup" aria-label="Escolha seu plano" className="grid grid-cols-2 gap-2.5 mb-4">
              <button
                type="button"
                role="radio"
                aria-checked={selectedPlanId === "pro"}
                onClick={() => setSelectedPlanId("pro")}
                className={`p-4 rounded-[12px] border transition cursor-pointer text-left relative ${
                  selectedPlanId === "pro"
                    ? "border-[#000000] bg-white ring-1 ring-[#000000]"
                    : "border-[#b9bbc6] bg-[#f3f3f7] hover:border-[#000000]/60"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-[-0.01em] text-[#60646c] block">
                    Mais Escolhido
                  </span>
                  {selectedPlanId === "pro" && (
                    <Sparkles className="w-3.5 h-3.5 text-[#ff5900]" />
                  )}
                </div>
                <span className="block text-sm font-semibold text-[#000000] mt-0.5">Pro Seller</span>
                <div className="mt-1 flex items-baseline gap-0.5">
                  <span className="text-base font-semibold text-[#000000] tabular-nums">
                    R$ {selectedBilling === "yearly" ? 54 : 67}
                  </span>
                  <span className="text-xs text-[#60646c]">/mês</span>
                </div>
                <span className="text-[11px] text-[#60646c] block mt-1 tracking-[-0.01em]">
                  {selectedBilling === "yearly" ? "R$ 648 cobrado ao ano" : "Cobrança mensal"}
                </span>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={selectedPlanId === "escala"}
                onClick={() => setSelectedPlanId("escala")}
                className={`p-4 rounded-[12px] border transition cursor-pointer text-left relative ${
                  selectedPlanId === "escala"
                    ? "border-[#000000] bg-white ring-1 ring-[#000000]"
                    : "border-[#b9bbc6] bg-[#f3f3f7] hover:border-[#000000]/60"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-semibold uppercase tracking-[-0.01em] text-[#60646c] block">
                    Até 5 Lojas
                  </span>
                  {selectedPlanId === "escala" && (
                    <Sparkles className="w-3.5 h-3.5 text-[#ff5900]" />
                  )}
                </div>
                <span className="block text-sm font-semibold text-[#000000] mt-0.5">Operação Escala</span>
                <div className="mt-1 flex items-baseline gap-0.5">
                  <span className="text-base font-semibold text-[#000000] tabular-nums">
                    R$ {selectedBilling === "yearly" ? 118 : 147}
                  </span>
                  <span className="text-xs text-[#60646c]">/mês</span>
                </div>
                <span className="text-[11px] text-[#60646c] block mt-1 tracking-[-0.01em]">
                  {selectedBilling === "yearly" ? "R$ 1.416 cobrado ao ano" : "Cobrança mensal"}
                </span>
              </button>
            </div>

            {/* Forma de Pagamento: Pix Recorrente, Pix Avulso ou Cartão Recorrente */}
            <div className="mb-4">
              <span className="block text-[11px] font-semibold uppercase tracking-[-0.01em] text-[#60646c] mb-1.5">
                Forma de Pagamento
              </span>
              <div className="grid grid-cols-3 gap-1.5 p-1 bg-[#f3f3f7] border border-[#b9bbc6] rounded-[12px]">
                <button
                  type="button"
                  aria-pressed={paymentMethod === "PIX"}
                  onClick={() => setPaymentMethod("PIX")}
                  className={`py-2 px-2 rounded-[8px] text-[11px] font-semibold tracking-[-0.01em] transition cursor-pointer flex items-center justify-center gap-1 ${
                    paymentMethod === "PIX"
                      ? "bg-[#000000] text-white"
                      : "text-[#60646c] hover:text-[#000000]"
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5 shrink-0" />
                  <span>Pix Recorrente</span>
                </button>
                <button
                  type="button"
                  aria-pressed={paymentMethod === "PIX_SINGLE"}
                  onClick={() => setPaymentMethod("PIX_SINGLE")}
                  className={`py-2 px-2 rounded-[8px] text-[11px] font-semibold tracking-[-0.01em] transition cursor-pointer flex items-center justify-center gap-1 ${
                    paymentMethod === "PIX_SINGLE"
                      ? "bg-[#000000] text-white"
                      : "text-[#60646c] hover:text-[#000000]"
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5 shrink-0" />
                  <span>Pix Avulso</span>
                </button>
                <button
                  type="button"
                  aria-pressed={paymentMethod === "CREDIT_CARD"}
                  onClick={() => setPaymentMethod("CREDIT_CARD")}
                  className={`py-2 px-2 rounded-[8px] text-[11px] font-semibold tracking-[-0.01em] transition cursor-pointer flex items-center justify-center gap-1 ${
                    paymentMethod === "CREDIT_CARD"
                      ? "bg-[#000000] text-white"
                      : "text-[#60646c] hover:text-[#000000]"
                  }`}
                >
                  <CreditCard className="w-3.5 h-3.5 shrink-0" />
                  <span>Cartão</span>
                </button>
              </div>
            </div>

            <form onSubmit={handleGeneratePix} className="space-y-3">
              {isLoggedIn && (
                <div className="p-3 rounded-[12px] bg-[#f3f3f7] border border-[#b9bbc6] flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#ff5900] shrink-0" />
                    <span className="text-[#60646c]">
                      Conectado como <strong className="text-[#000000]">{currentUserEmail || email}</strong>
                    </span>
                  </div>
                  <span className="text-[10px] font-semibold uppercase tracking-[-0.01em] px-2 py-0.5 rounded-[6px] bg-[#000000] text-white">
                    Sessão Ativa
                  </span>
                </div>
              )}

              <div>
                <label htmlFor="checkout-full-name" className="block text-xs font-semibold uppercase tracking-[-0.01em] text-[#60646c] mb-1">
                  Nome Completo
                </label>
                <input
                  id="checkout-full-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Ex: Carlos Eduardo Silva"
                  className="w-full px-3.5 py-2.5 rounded-[12px] border border-[#b9bbc6] bg-[#f3f3f7] text-sm text-[#000000] placeholder:text-[#60646c] focus:bg-white focus:border-[#000000] focus:outline-none transition-all"
                />
              </div>

              <div>
                <label htmlFor="checkout-email" className="block text-xs font-semibold uppercase tracking-[-0.01em] text-[#60646c] mb-1">
                  Melhor E-mail (seu acesso)
                </label>
                <input
                  id="checkout-email"
                  type="email"
                  required
                  disabled={isLoggedIn}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="voce@sualoja.com.br"
                  className="w-full px-3.5 py-2.5 rounded-[12px] border border-[#b9bbc6] bg-[#f3f3f7] text-sm text-[#000000] placeholder:text-[#60646c] focus:bg-white focus:border-[#000000] focus:outline-none transition-all disabled:opacity-70"
                />
              </div>

              {!isLoggedIn && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="checkout-password" className="block text-xs font-semibold uppercase tracking-[-0.01em] text-[#60646c]">
                      Senha de Acesso (ou Criar Senha)
                    </label>
                    <span className="text-[11px] text-[#60646c]">Mínimo 6 caracteres</span>
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#60646c] absolute left-3.5 top-3" />
                    <input
                      id="checkout-password"
                      type={showPassword ? "text" : "password"}
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Crie ou digite sua senha de acesso"
                      className="w-full pl-10 pr-10 py-2.5 rounded-[12px] border border-[#b9bbc6] bg-[#f3f3f7] text-sm text-[#000000] placeholder:text-[#60646c] focus:bg-white focus:border-[#000000] focus:outline-none transition-all"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3.5 top-3 text-[#60646c] hover:text-[#000000] cursor-pointer"
                      aria-label={showPassword ? "Ocultar senha" : "Ver senha"}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <p className="text-[11px] text-[#60646c] mt-1 tracking-[-0.01em]">
                    Você usará este e-mail e senha para acessar o painel e conferências futuras.
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="checkout-whatsapp" className="block text-xs font-semibold uppercase tracking-[-0.01em] text-[#60646c] mb-1">
                    WhatsApp
                  </label>
                  <input
                    id="checkout-whatsapp"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    required
                    value={whatsapp}
                    onChange={(e) => setWhatsapp(formatWhatsappMask(e.target.value))}
                    placeholder="(11) 99999-9999"
                    className="w-full px-3.5 py-2.5 rounded-[12px] border border-[#b9bbc6] bg-[#f3f3f7] text-sm text-[#000000] placeholder:text-[#60646c] focus:bg-white focus:border-[#000000] focus:outline-none transition-all tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="checkout-cpfcnpj" className="block text-xs font-semibold uppercase tracking-[-0.01em] text-[#60646c] mb-1">
                    CPF ou CNPJ
                  </label>
                  <input
                    id="checkout-cpfcnpj"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    required
                    value={cpfCnpj}
                    onChange={(e) => setCpfCnpj(formatCpfCnpjMask(e.target.value))}
                    placeholder="000.000.000-00"
                    className="w-full px-3.5 py-2.5 rounded-[12px] border border-[#b9bbc6] bg-[#f3f3f7] text-sm text-[#000000] placeholder:text-[#60646c] focus:bg-white focus:border-[#000000] focus:outline-none transition-all tabular-nums"
                  />
                </div>
              </div>

              {accountExistsAlert && (
                <div className="p-4 rounded-[12px] bg-[#f3f3f7] border border-[#b9bbc6] space-y-3 text-xs">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 text-[#ff5900] shrink-0 mt-0.5" />
                    <div>
                      <h4 className="font-semibold text-[#000000] text-sm tracking-[-0.01em]">
                        Conta Já Cadastrada
                      </h4>
                      <p className="text-[#60646c] mt-0.5 font-normal leading-relaxed tracking-[-0.01em]">
                        {accountExistsAlert.message}
                      </p>
                    </div>
                  </div>

                  {recoverySent ? (
                    <div className="p-3 rounded-[8px] bg-white border border-[#b9bbc6] text-[#000000]">
                      <span className="font-semibold block">Link enviado com sucesso!</span>
                      <span className="text-[#60646c] block mt-0.5">
                        Verifique a caixa de entrada de <strong>{accountExistsAlert.email}</strong> para redefinir sua senha ou acessar sua conta.
                      </span>
                    </div>
                  ) : (
                    <div className="space-y-2.5 pt-1">
                      <p className="text-[11px] text-[#000000] font-medium">
                        {paymentMethod === "CREDIT_CARD"
                          ? "Já sabe sua senha? Digite-a para confirmar e ir ao pagamento:"
                          : "Já sabe sua senha? Digite-a para confirmar e gerar o Pix:"}
                      </p>
                      <div className="flex gap-2">
                        <input
                          type={showPassword ? "text" : "password"}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Sua senha cadastrada"
                          className="flex-1 px-3 py-2 rounded-[8px] border border-[#b9bbc6] bg-white text-xs text-[#000000] focus:outline-none focus:border-[#000000]"
                        />
                        <button
                          type="button"
                          disabled={checkoutLoading || !password}
                          onClick={(e) => handleGeneratePix(e)}
                          className="px-3.5 py-2 rounded-[8px] bg-[#ff5900] hover:bg-[#e04f00] text-white font-semibold text-xs transition cursor-pointer shrink-0"
                        >
                          {checkoutLoading
                            ? "Entrando..."
                            : paymentMethod === "CREDIT_CARD"
                              ? "Entrar e Continuar"
                              : "Entrar e Gerar Pix"}
                        </button>
                      </div>

                      <div className="flex flex-col sm:flex-row items-center gap-2 pt-1 border-t border-[#b9bbc6]/40">
                        <button
                          type="button"
                          disabled={recoveryLoading}
                          onClick={handleSendRecoveryLink}
                          className="w-full sm:w-auto px-3.5 py-1.5 rounded-[8px] bg-[#000000] hover:bg-[#15191e] text-white font-semibold text-xs tracking-[-0.01em] transition cursor-pointer"
                        >
                          {recoveryLoading ? "Enviando..." : "Esqueci a Senha"}
                        </button>

                        <Link
                          to="/login"
                          className="w-full sm:w-auto px-3.5 py-1.5 rounded-[8px] bg-white hover:bg-[#f3f3f7] border border-[#b9bbc6] text-[#000000] font-semibold text-xs tracking-[-0.01em] text-center transition"
                        >
                          Ir para Página de Login
                        </Link>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {checkoutError && (
                <div role="alert" className="p-3.5 rounded-[12px] bg-red-50 border border-red-200 text-xs text-red-700">
                  <p className="font-medium">{checkoutError}</p>
                </div>
              )}

              {/* Botão de Finalização com Ember #ff5900 e 12px de raio */}
              <button
                type="submit"
                disabled={checkoutLoading}
                className="w-full py-3.5 rounded-[12px] bg-[#ff5900] hover:bg-[#e04f00] text-white font-semibold text-sm tracking-[-0.01em] transition-all cursor-pointer flex items-center justify-center gap-2 mt-2"
              >
                {checkoutLoading ? (
                  paymentMethod === "CREDIT_CARD" ? "Gerando checkout seguro..." : "Gerando Pix..."
                ) : (
                  <>
                    <span>
                      {paymentMethod === "CREDIT_CARD"
                        ? `Pagar com Cartão — R$ ${currentPlanPrice.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`
                        : paymentMethod === "PIX_SINGLE"
                        ? `Gerar Pix Avulso de R$ ${currentPlanPrice.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`
                        : `Gerar Pix Recorrente de R$ ${currentPlanPrice.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`}
                      {selectedBilling === "yearly" ? " (Anual: 19% OFF)" : " (Mensal)"}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>

              <p className="text-[11px] text-[#60646c] text-center mt-2.5 leading-relaxed tracking-[-0.01em]">
                {paymentMethod === "CREDIT_CARD"
                  ? "Ao prosseguir para o pagamento, você concorda com nossos "
                  : "Ao gerar o Pix, você concorda com nossos "}
                <button
                  type="button"
                  onClick={() => setIsPrivacyOpen(true)}
                  className="underline text-[#000000] font-medium hover:text-[#ff5900] cursor-pointer"
                >
                  Termos e Política de Privacidade (LGPD)
                </button>.
              </p>
            </form>
          </>
        ) : cardCheckoutUrl ? (
          <div className="text-center py-4 space-y-4">
            <span className="inline-flex items-center gap-1.5 text-xs text-[#60646c] bg-[#f3f3f7] border border-[#b9bbc6] px-3 py-1 rounded-[6px]">
              <span className="w-2 h-2 rounded-full bg-[#ff5900] animate-ping" />
              Aguardando confirmação do Cartão de Crédito...
            </span>
            <h3 className="text-xl font-semibold text-[#000000] tracking-[-0.025em]">
              Finalize no Checkout Seguro Asaas
            </h3>
            <p className="text-xs sm:text-sm text-[#60646c] font-normal tracking-[-0.01em] leading-relaxed">
              Abrimos o ambiente seguro do Asaas (PCI-DSS) para você inserir seu cartão. Assim que o pagamento for aprovado, esta tela libera seu acesso automaticamente.
            </p>
            <a
              href={cardCheckoutUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-3.5 px-4 rounded-[12px] bg-[#ff5900] hover:bg-[#e04f00] text-white font-semibold text-xs uppercase tracking-[-0.01em] transition inline-flex items-center justify-center gap-2"
            >
              <span>Abrir Pagamento com Cartão</span>
              <ExternalLink className="w-4 h-4" />
            </a>
            <PushNotificationToggle
              userId={userId}
              compact
              label="Receber alerta quando o pagamento for aprovado"
            />
          </div>
        ) : pixData ? (
          <div className="text-center py-2">
            <span className="inline-flex items-center gap-1.5 text-xs text-[#60646c] bg-[#f3f3f7] border border-[#b9bbc6] px-3 py-1 rounded-[6px]">
              <span className="w-2 h-2 rounded-full bg-[#ff5900] animate-ping" />
              {paymentMethod === "PIX_SINGLE"
                ? "Aguardando pagamento Pix Avulso..."
                : "Aguardando pagamento Pix Recorrente..."}
            </span>
            <h3 className="text-xl font-semibold text-[#000000] tracking-[-0.025em] mt-3">
              Escaneie o QR Code no seu banco
            </h3>
            <p className="text-xs sm:text-sm text-[#60646c] mt-1 font-normal tracking-[-0.01em]">
              Assim que você pagar, o acesso é liberado em segundos.
            </p>

            <div className="my-5 flex justify-center">
              <div className="p-4 rounded-[12px] bg-[#ffffff] border border-[#b9bbc6]">
                <img
                  src={
                    pixData.qrCodeBase64.startsWith("data:")
                      ? pixData.qrCodeBase64
                      : `data:image/png;base64,${pixData.qrCodeBase64}`
                  }
                  alt="QR Code Pix"
                  className="w-48 h-48 object-contain"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={async () => {
                const copied = await copyToClipboard(pixData.copyPaste);
                if (copied) {
                  setPixCopied(true);
                  setCheckoutError(null);
                  if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
                  copyTimerRef.current = window.setTimeout(() => setPixCopied(false), 3000);
                } else {
                  setCheckoutError("Não foi possível copiar automaticamente. Selecione o código manualmente.");
                }
              }}
              className="w-full py-3 rounded-[12px] bg-[#ff5900] hover:bg-[#e04f00] text-white font-semibold text-xs uppercase tracking-[-0.01em] transition flex items-center justify-center gap-2 cursor-pointer"
            >
              {pixCopied ? (
                <>
                  <Check className="w-4 h-4 text-white" />
                  <span>Código Copiado!</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  <span>Copiar Código Pix Copia e Cola</span>
                </>
              )}
            </button>

            {pixData.invoiceUrl && (
              <a
                href={pixData.invoiceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 inline-flex items-center justify-center gap-1.5 text-xs text-[#60646c] hover:text-[#000000] underline"
              >
                <span>Abrir fatura no Asaas</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
            <PushNotificationToggle
              userId={userId}
              compact
              label="Receber alerta quando o Pix for confirmado"
            />
          </div>
        ) : null}
      </Dialog>

      <PrivacyModal isOpen={isPrivacyOpen} onClose={() => setIsPrivacyOpen(false)} />
    </>
  );
}

export default CheckoutModal;
