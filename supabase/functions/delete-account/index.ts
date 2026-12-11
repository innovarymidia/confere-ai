import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { getCorsHeaders, jsonResponse } from "../_shared/cors.ts";

function resolveAsaasConfig() {
  let asaasApiKey = (Deno.env.get("ASAAS_API_KEY") ?? "").trim();
  const asaasEnv = (Deno.env.get("ASAAS_ENV") ?? "").trim().toLowerCase();

  if (asaasApiKey.includes("$aact_")) {
    const match = asaasApiKey.match(/\$aact_[A-Za-z0-9+/=_-]+/);
    if (match) asaasApiKey = match[0];
  }

  const asaasBaseUrl =
    asaasEnv === "production" || asaasEnv === "prod"
      ? "https://api.asaas.com/v3"
      : "https://sandbox.asaas.com/api/v3";

  return { asaasApiKey, asaasBaseUrl };
}

serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) {
      return jsonResponse(
        { error: "Sessão inválida. Faça login novamente para excluir sua conta.", code: "UNAUTHORIZED" },
        401,
        corsHeaders
      );
    }

    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    );

    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token);
    if (userErr || !userData?.user) {
      return jsonResponse(
        { error: "Sessão expirada. Faça login novamente.", code: "UNAUTHORIZED" },
        401,
        corsHeaders
      );
    }

    const userId = userData.user.id;

    // 1. Verifica se há assinatura ativa/pendente no Asaas e cancela antes de remover a conta
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("asaas_subscription_id")
      .eq("id", userId)
      .maybeSingle();

    const subscriptionId = profile?.asaas_subscription_id as string | null;
    if (subscriptionId) {
      const { asaasApiKey, asaasBaseUrl } = resolveAsaasConfig();
      if (!asaasApiKey || !asaasApiKey.startsWith("$aact_")) {
        console.error("delete-account: ASAAS_API_KEY ausente ou inválida");
        return jsonResponse(
          { error: "Não foi possível cancelar sua assinatura antes da exclusão. Tente novamente mais tarde.", code: "GATEWAY_UNAVAILABLE" },
          503,
          corsHeaders
        );
      }

      const cancelRes = await fetch(`${asaasBaseUrl}/subscriptions/${encodeURIComponent(subscriptionId)}`, {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          access_token: asaasApiKey,
        },
      });

      if (!cancelRes.ok && cancelRes.status !== 404) {
        const errText = await cancelRes.text();
        console.error("delete-account: erro ao cancelar assinatura no Asaas:", cancelRes.status, errText.slice(0, 300));
        return jsonResponse(
          { error: "Não foi possível cancelar sua assinatura ativa no gateway de pagamentos. Sua conta não foi excluída.", code: "SUBSCRIPTION_CANCEL_FAILED" },
          502,
          corsHeaders
        );
      }
    }

    // 2. Exclui dados do usuário (audits, profile e auth.users)
    const { error: deleteErr } = await supabaseAdmin.rpc("delete_user_account_by_id", {
      p_user_id: userId,
    });

    if (deleteErr) {
      console.error("delete-account: erro na RPC delete_user_account_by_id:", deleteErr);
      // Fallback explícito usando API admin do Auth após limpar tabelas
      await supabaseAdmin.from("audits").delete().eq("user_id", userId);
      await supabaseAdmin.from("profiles").delete().eq("id", userId);
      const { error: authDelErr } = await supabaseAdmin.auth.admin.deleteUser(userId);
      if (authDelErr) {
        console.error("delete-account: erro ao deletar usuário no Auth:", authDelErr);
        return jsonResponse(
          { error: "Não foi possível concluir a exclusão da conta. Entre em contato com o suporte.", code: "DELETE_FAILED" },
          500,
          corsHeaders
        );
      }
    }

    return jsonResponse({ deleted: true }, 200, corsHeaders);
  } catch (err) {
    console.error("Erro delete-account:", err);
    return jsonResponse(
      { error: "Erro interno ao excluir conta.", code: "INTERNAL_ERROR" },
      500,
      corsHeaders
    );
  }
});
