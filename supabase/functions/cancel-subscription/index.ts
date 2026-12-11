import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { getCorsHeaders, jsonResponse } from "../_shared/cors.ts";

serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return jsonResponse(
        { error: "Sessão inválida. Faça login novamente para cancelar sua assinatura.", code: "UNAUTHORIZED" },
        401,
        corsHeaders
      );
    }

    const token = authHeader.replace("Bearer ", "").trim();
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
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

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);

    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token);
    if (userErr || !userData?.user) {
      return jsonResponse(
        { error: "Não foi possível validar sua sessão. Faça login novamente.", code: "UNAUTHORIZED" },
        401,
        corsHeaders
      );
    }

    const userId = userData.user.id;

    const { data: profile, error: profileErr } = await supabaseAdmin
      .from("profiles")
      .select("id, asaas_subscription_id, subscription_status, is_pro, pro_expires_at")
      .eq("id", userId)
      .maybeSingle();

    if (profileErr || !profile) {
      return jsonResponse(
        { error: "Perfil de assinatura não encontrado.", code: "NOT_FOUND" },
        404,
        corsHeaders
      );
    }

    const subscriptionId = profile.asaas_subscription_id as string | null;

    if (subscriptionId) {
      if (!asaasApiKey || !asaasApiKey.startsWith("$aact_")) {
        console.error("cancel-subscription: ASAAS_API_KEY indisponível.");
        return jsonResponse(
          { error: "Configuração do gateway indisponível no momento.", code: "GATEWAY_UNAVAILABLE" },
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
        console.error("cancel-subscription: erro Asaas:", cancelRes.status, errText.slice(0, 300));
        return jsonResponse(
          { error: "Não foi possível cancelar a assinatura no gateway. Tente novamente.", code: "CANCEL_FAILED" },
          502,
          corsHeaders
        );
      }
    }

    const hasRemainingPaidPeriod =
      Boolean(profile.is_pro) &&
      Boolean(profile.pro_expires_at) &&
      new Date(profile.pro_expires_at).getTime() > Date.now();

    const { error: updateErr } = await supabaseAdmin
      .from("profiles")
      .update({
        subscription_status: "canceled",
        is_pro: hasRemainingPaidPeriod,
        updated_at: new Date().toISOString(),
      })
      .eq("id", userId);

    if (updateErr) {
      throw updateErr;
    }

    return jsonResponse(
      {
        canceled: true,
        subscriptionStatus: "canceled",
        proExpiresAt: hasRemainingPaidPeriod ? profile.pro_expires_at : null,
      },
      200,
      corsHeaders
    );
  } catch (err) {
    console.error("Erro cancel-subscription:", err);
    return jsonResponse(
      { error: "Erro interno ao cancelar assinatura.", code: "INTERNAL_ERROR" },
      500,
      corsHeaders
    );
  }
});
