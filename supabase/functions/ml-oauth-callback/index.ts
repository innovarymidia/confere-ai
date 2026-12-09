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
        JSON.stringify({ error: "Sessão inválida. Faça login novamente para concluir a conexão." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const token = authHeader.replace("Bearer ", "").trim();
    const body = await req.json();
    const code = typeof body?.code === "string" ? body.code.trim() : "";
    const state = typeof body?.state === "string" ? body.state.trim() : "";

    if (!code || !state) {
      return new Response(
        JSON.stringify({ error: "Parâmetros code e state são obrigatórios." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const clientId = (Deno.env.get("ML_CLIENT_ID") ?? "").trim();
    const clientSecret = (Deno.env.get("ML_CLIENT_SECRET") ?? "").trim();

    if (!clientId || !clientSecret) {
      return new Response(
        JSON.stringify({ error: "Credenciais ML_CLIENT_ID / ML_CLIENT_SECRET não configuradas no Supabase." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);
    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token);
    if (userErr || !userData?.user) {
      return new Response(
        JSON.stringify({ error: "Sessão expirada. Faça login novamente." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const userId = userData.user.id;

    // 1. Valida state anti-CSRF (pertence ao usuário atual e não expirou)
    const { data: stateRecord, error: stateErr } = await supabaseAdmin
      .from("oauth_states")
      .select("state, user_id, redirect_uri, expires_at")
      .eq("state", state)
      .eq("user_id", userId)
      .eq("platform", "mercadolivre")
      .maybeSingle();

    if (stateErr || !stateRecord) {
      return new Response(
        JSON.stringify({ error: "Solicitação de autorização inválida ou expirada. Tente conectar novamente." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Consome o state imediatamente (uso único)
    await supabaseAdmin.from("oauth_states").delete().eq("state", state);

    if (new Date(stateRecord.expires_at).getTime() < Date.now()) {
      return new Response(
        JSON.stringify({ error: "O tempo para autorizar expirou. Clique em Conectar Mercado Livre novamente." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 2. Troca authorization code por access_token e refresh_token
    const tokenParams = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: stateRecord.redirect_uri,
    });

    const tokenRes = await fetch("https://api.mercadolibre.com/oauth/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: tokenParams.toString(),
    });

    const tokenJson = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenJson?.access_token || !tokenJson?.refresh_token) {
      const msg =
        tokenJson?.message ||
        tokenJson?.error_description ||
        "O Mercado Livre recusou a troca do código de autorização.";
      return new Response(
        JSON.stringify({ error: msg }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const accessToken = String(tokenJson.access_token);
    const refreshToken = String(tokenJson.refresh_token);
    const expiresInSec = Number(tokenJson.expires_in) || 21600;
    const expiresAt = new Date(Date.now() + expiresInSec * 1000).toISOString();

    // 3. Busca dados básicos da loja conectada (/users/me)
    const meRes = await fetch("https://api.mercadolibre.com/users/me", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const meJson = await meRes.json().catch(() => ({}));
    const sellerId = String(meJson?.id || tokenJson?.user_id || "");
    const sellerNickname = String(meJson?.nickname || `Loja #${sellerId}`);

    if (!sellerId) {
      return new Response(
        JSON.stringify({ error: "Não foi possível identificar o ID do vendedor no Mercado Livre." }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 4. Valida limite de lojas do plano (Pro/Free: 1 loja; Operação Escala: até 5 lojas)
    const [{ data: profile }, { data: existingConnections }] = await Promise.all([
      supabaseAdmin.from("profiles").select("plan_id").eq("id", userId).maybeSingle(),
      supabaseAdmin
        .from("marketplace_connections")
        .select("seller_id")
        .eq("user_id", userId)
        .eq("platform", "mercadolivre"),
    ]);

    const maxStores = profile?.plan_id === "escala" ? 5 : 1;
    const alreadyConnected = (existingConnections ?? []).some((c) => c.seller_id === sellerId);

    if (!alreadyConnected && (existingConnections?.length ?? 0) >= maxStores) {
      return new Response(
        JSON.stringify({
          error:
            maxStores === 1
              ? "Seu plano atual permite conectar 1 conta do Mercado Livre. Faça upgrade para Operação Escala para conectar até 5 lojas."
              : "Limite máximo de 5 contas conectadas atingido.",
        }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 5. Salva ou atualiza conexão no banco (tokens acessíveis apenas via service_role)
    const { error: upsertErr } = await supabaseAdmin
      .from("marketplace_connections")
      .upsert(
        {
          user_id: userId,
          platform: "mercadolivre",
          seller_id: sellerId,
          seller_nickname: sellerNickname,
          access_token: accessToken,
          refresh_token: refreshToken,
          expires_at: expiresAt,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,platform,seller_id" }
      );

    if (upsertErr) {
      throw upsertErr;
    }

    return new Response(
      JSON.stringify({
        connected: true,
        sellerId,
        sellerNickname,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("Erro ml-oauth-callback:", err);
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : "Erro interno ao finalizar conexão com o Mercado Livre.",
      }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
