import { useEffect, useState } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { supabase } from "../lib/supabaseClient";

const PLATFORM_LABELS: Record<string, string> = {
  mercadolivre: "Mercado Livre",
  shopee: "Shopee",
  amazon: "Amazon",
};

export function OAuthCallbackPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState("Conectando sua conta de marketplace...");

  useEffect(() => {
    let active = true;

    async function completeOAuth() {
      const oauthError = searchParams.get("error");
      // Mercado Livre / Shopee usam `code`; Amazon SP-API usa `spapi_oauth_code`
      const code = searchParams.get("code") || searchParams.get("spapi_oauth_code");
      const state = searchParams.get("state");
      const shopId = searchParams.get("shop_id") || undefined;
      const sellingPartnerId = searchParams.get("selling_partner_id") || undefined;

      if (oauthError) {
        if (!active) return;
        setStatus("error");
        setMessage("A autorização foi cancelada no marketplace.");
        return;
      }

      if (!code || !state) {
        if (!active) return;
        setStatus("error");
        setMessage("Parâmetros de autorização ausentes. Tente conectar novamente pelo painel.");
        return;
      }

      try {
        const { data, error } = await supabase.functions.invoke("marketplace-oauth-callback", {
          body: { code, state, shopId, sellingPartnerId },
        });

        if (!active) return;

        if (error) {
          let errMsg = error.message || "Não foi possível concluir a conexão com o marketplace.";
          const ctx = (error as { context?: { json?: () => Promise<{ error?: string }> } }).context;
          if (ctx?.json) {
            try {
              const errJson = await ctx.json();
              if (errJson?.error) errMsg = errJson.error;
            } catch {
              // Mantém mensagem padrão
            }
          }
          setStatus("error");
          setMessage(errMsg);
          return;
        }

        if (data?.error) {
          setStatus("error");
          setMessage(data.error);
          return;
        }

        const platformLabel = PLATFORM_LABELS[data?.platform] || "Marketplace";
        setStatus("success");
        setMessage(
          `Conta ${data?.sellerNickname || platformLabel} (${platformLabel}) conectada com sucesso! Redirecionando...`
        );
        setTimeout(() => {
          navigate(`/historico?connected=${encodeURIComponent(data?.platform || "ok")}`, { replace: true });
        }, 1200);
      } catch {
        if (!active) return;
        setStatus("error");
        setMessage("Erro de comunicação ao conectar sua conta. Tente novamente.");
      }
    }

    completeOAuth();
    return () => {
      active = false;
    };
  }, [searchParams, navigate]);

  return (
    <div className="min-h-screen bg-[#ffffff] text-[#000000] flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-[12px] border border-[#b9bbc6] bg-[#ffffff] p-8 text-center space-y-4">
        {status === "loading" && (
          <>
            <div className="w-8 h-8 border-2 border-[#000000] border-t-transparent rounded-full animate-spin mx-auto" />
            <h1 className="text-lg font-semibold tracking-[-0.01em]">Validando autorização</h1>
            <p className="text-xs text-[#60646c] leading-relaxed">{message}</p>
          </>
        )}

        {status === "success" && (
          <>
            <CheckCircle2 className="w-10 h-10 text-[#ff5900] mx-auto" />
            <h1 className="text-lg font-semibold tracking-[-0.01em]">Conexão concluída</h1>
            <p className="text-xs text-[#60646c] leading-relaxed">{message}</p>
          </>
        )}

        {status === "error" && (
          <>
            <AlertCircle className="w-10 h-10 text-red-600 mx-auto" />
            <h1 className="text-lg font-semibold tracking-[-0.01em]">Não foi possível conectar</h1>
            <p className="text-xs text-[#60646c] leading-relaxed">{message}</p>
            <Link
              to="/historico"
              className="inline-flex items-center justify-center px-5 py-2.5 rounded-[12px] bg-[#000000] hover:bg-[#15191e] text-white text-xs font-semibold uppercase tracking-[-0.01em] transition"
            >
              Voltar para Minha Conta
            </Link>
          </>
        )}
      </div>
    </div>
  );
}

export default OAuthCallbackPage;
