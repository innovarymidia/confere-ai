import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return new Response(
        JSON.stringify({ error: "Sessão inválida. Faça login novamente para cancelar sua assinatura." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const token = authHeader.replace("Bearer ", "").trim();
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    let asaasApiKey = (Deno.env.get("ASAAS_API_KEY") ?? "").trim();
    const asaasEnv = (Deno.env.get("ASAAS_ENV") ?? "").trim().toLowerCase();

    if (asaasApiKey.includes("$aact_")) {
      const match = asaasApiKey.match(/\$aact_[A-Za-z0-9+/=_-]+/);
      if (match) {
        asaasApiKey = match[0];
      }
    }

    const asaasBaseUrl =
      asaasEnv === "production" || asaasEnv === "prod"
        ? "https://api.asaas.com/v3"
        : "https://sandbox.asaas.com/api/v3";

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);

    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token);
    if (userErr || !userData?.user) {
      return new Response(
        JSON.stringify({ error: "Não foi possível validar sua sessão. Faça login novamente." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const userId = userData.user.id;

    const { data: profile, error: profileErr } = await supabaseAdmin
      .from("profiles")
      .select("id, asaas_subscription_id, subscription_status, is_pro, pro_expires_at")
      .eq("id", userId)
      .maybeSingle();

    if (profileErr || !profile) {
      return new Response(
        JSON.stringify({ error: "Perfil de assinatura não encontrado." }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const subscriptionId = profile.asaas_subscription_id as string | null;

    if (subscriptionId) {
      if (!asaasApiKey || !asaasApiKey.startsWith("$aact_")) {
        return new Response(
          JSON.stringify({ error: "Configuração do gateway Asaas indisponível no momento." }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const cancelRes = await fetch(`${asaasBaseUrl}/subscriptions/${subscriptionId}`, {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          access_token: asaasApiKey,
        },
      });

      // 404 significa que a assinatura já foi removida no Asaas (idempotente)
      if (!cancelRes.ok && cancelRes.status !== 404) {
        const errText = await cancelRes.text();
        let errMsg = "Não foi possível cancelar a assinatura no Asaas.";
        try {
          const errJson = JSON.parse(errText);
          if (errJson?.errors?.[0]?.description) {
            errMsg = errJson.errors[0].description;
          }
        } catch {
          // Mantém mensagem padrão
        }
        return new Response(
          JSON.stringify({ error: errMsg }),
          { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
    }

    // Mantém acesso Pro até o fim do período já pago (pro_expires_at), mas marca como cancelada
    // para impedir renovações futuras e exibir o status correto no painel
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

    return new Response(
      JSON.stringify({
        canceled: true,
        subscriptionStatus: "canceled",
        proExpiresAt: hasRemainingPaidPeriod ? profile.pro_expires_at : null,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("Erro cancel-subscription:", err);
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : "Erro interno ao cancelar assinatura.",
      }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
