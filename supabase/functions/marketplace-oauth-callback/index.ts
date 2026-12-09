import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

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
    const shopId = typeof body?.shopId === "string" ? body.shopId.trim() : "";
    const sellingPartnerId = typeof body?.sellingPartnerId === "string" ? body.sellingPartnerId.trim() : "";

    if (!code || !state) {
      return new Response(
        JSON.stringify({ error: "Parâmetros code e state são obrigatórios." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);

    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token);
    if (userErr || !userData?.user) {
      return new Response(
        JSON.stringify({ error: "Sessão expirada. Faça login novamente." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const userId = userData.user.id;

    // 1. Valida state anti-CSRF e descobre a plataforma autorizada
    const { data: stateRecord, error: stateErr } = await supabaseAdmin
      .from("oauth_states")
      .select("state, user_id, platform, redirect_uri, expires_at")
      .eq("state", state)
      .eq("user_id", userId)
      .maybeSingle();

    if (stateErr || !stateRecord) {
      return new Response(
        JSON.stringify({ error: "Solicitação de autorização inválida ou expirada. Tente conectar novamente." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    await supabaseAdmin.from("oauth_states").delete().eq("state", state);

    if (new Date(stateRecord.expires_at).getTime() < Date.now()) {
      return new Response(
        JSON.stringify({ error: "O tempo para autorizar expirou. Clique em conectar novamente." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const platform = stateRecord.platform as "mercadolivre" | "shopee" | "amazon";

    let accessToken = "";
    let refreshToken = "";
    let expiresAt = "";
    let sellerId = "";
    let sellerNickname = "";
    let extraMetadata: Record<string, unknown> = {};

    // 2. Troca authorization code por tokens conforme o marketplace
    if (platform === "mercadolivre") {
      const clientId = (Deno.env.get("ML_CLIENT_ID") ?? "").trim();
      const clientSecret = (Deno.env.get("ML_CLIENT_SECRET") ?? "").trim();
      if (!clientId || !clientSecret) {
        return new Response(
          JSON.stringify({ error: "Credenciais ML_CLIENT_ID / ML_CLIENT_SECRET não configuradas." }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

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
        return new Response(
          JSON.stringify({
            error: tokenJson?.message || tokenJson?.error_description || "O Mercado Livre recusou a autorização.",
          }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      accessToken = String(tokenJson.access_token);
      refreshToken = String(tokenJson.refresh_token);
      expiresAt = new Date(Date.now() + (Number(tokenJson.expires_in) || 21600) * 1000).toISOString();

      const meRes = await fetch("https://api.mercadolibre.com/users/me", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      const meJson = await meRes.json().catch(() => ({}));
      sellerId = String(meJson?.id || tokenJson?.user_id || "");
      sellerNickname = String(meJson?.nickname || `Mercado Livre #${sellerId}`);
    } else if (platform === "shopee") {
      const partnerId = Number((Deno.env.get("SHOPEE_PARTNER_ID") ?? "").trim());
      const partnerKey = (Deno.env.get("SHOPEE_PARTNER_KEY") ?? "").trim();
      const shopeeEnv = (Deno.env.get("SHOPEE_ENV") ?? "production").trim().toLowerCase();

      if (!partnerId || !partnerKey) {
        return new Response(
          JSON.stringify({ error: "Credenciais SHOPEE_PARTNER_ID / SHOPEE_PARTNER_KEY não configuradas." }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }
      if (!shopId) {
        return new Response(
          JSON.stringify({ error: "shop_id não retornado pela Shopee na autorização." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const host =
        shopeeEnv === "sandbox"
          ? "https://partner.test-stable.shopeemobile.com"
          : "https://partner.shopeemobile.com";
      const path = "/api/v2/auth/token/get";
      const timestamp = Math.floor(Date.now() / 1000);
      const sign = await hmacSha256Hex(partnerKey, `${partnerId}${path}${timestamp}`);

      const tokenRes = await fetch(
        `${host}${path}?partner_id=${partnerId}&timestamp=${timestamp}&sign=${sign}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            code,
            shop_id: Number(shopId),
            partner_id: partnerId,
          }),
        }
      );

      const tokenJson = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenJson?.access_token || !tokenJson?.refresh_token) {
        return new Response(
          JSON.stringify({
            error: tokenJson?.message || tokenJson?.error || "A Shopee recusou a troca do código de autorização.",
          }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      accessToken = String(tokenJson.access_token);
      refreshToken = String(tokenJson.refresh_token);
      expiresAt = new Date(Date.now() + (Number(tokenJson.expire_in) || 14400) * 1000).toISOString();
      sellerId = shopId;
      sellerNickname = `Shopee #${shopId}`;
      extraMetadata = { shop_id: Number(shopId) };

      // Tenta buscar o nome oficial da loja na Shopee
      try {
        const infoPath = "/api/v2/shop/get_shop_info";
        const infoTs = Math.floor(Date.now() / 1000);
        const infoSign = await hmacSha256Hex(
          partnerKey,
          `${partnerId}${infoPath}${infoTs}${accessToken}${shopId}`
        );
        const infoRes = await fetch(
          `${host}${infoPath}?partner_id=${partnerId}&timestamp=${infoTs}&access_token=${encodeURIComponent(accessToken)}&shop_id=${shopId}&sign=${infoSign}`
        );
        const infoJson = await infoRes.json().catch(() => ({}));
        if (infoJson?.shop_name) {
          sellerNickname = String(infoJson.shop_name);
        }
      } catch {
        // Mantém nome fallback
      }
    } else {
      // Amazon SP-API (LWA - Login with Amazon)
      const clientId = (Deno.env.get("AMAZON_CLIENT_ID") ?? "").trim();
      const clientSecret = (Deno.env.get("AMAZON_CLIENT_SECRET") ?? "").trim();

      if (!clientId || !clientSecret) {
        return new Response(
          JSON.stringify({ error: "Credenciais AMAZON_CLIENT_ID / AMAZON_CLIENT_SECRET não configuradas." }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const tokenParams = new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: clientId,
        client_secret: clientSecret,
      });

      const tokenRes = await fetch("https://api.amazon.com/auth/o2/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: tokenParams.toString(),
      });

      const tokenJson = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenJson?.access_token || !tokenJson?.refresh_token) {
        return new Response(
          JSON.stringify({
            error: tokenJson?.error_description || tokenJson?.error || "A Amazon recusou a troca do código LWA.",
          }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      accessToken = String(tokenJson.access_token);
      refreshToken = String(tokenJson.refresh_token);
      expiresAt = new Date(Date.now() + (Number(tokenJson.expires_in) || 3600) * 1000).toISOString();
      sellerId = sellingPartnerId || `AMZ-${crypto.randomUUID().slice(0, 8)}`;
      sellerNickname = sellingPartnerId ? `Amazon Seller (${sellingPartnerId})` : "Loja Amazon Brasil";
      extraMetadata = { marketplace_id: "A2Q3Y263D00KWC", region: "na" };
    }

    if (!sellerId) {
      return new Response(
        JSON.stringify({ error: "Não foi possível identificar o ID da loja conectada." }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 3. Valida limite de lojas do plano (Free/Pro: 1 loja; Operação Escala: até 5 lojas)
    const [{ data: profile }, { data: existingConnections }] = await Promise.all([
      supabaseAdmin.from("profiles").select("plan_id").eq("id", userId).maybeSingle(),
      supabaseAdmin
        .from("marketplace_connections")
        .select("platform, seller_id")
        .eq("user_id", userId),
    ]);

    const maxStores = profile?.plan_id === "escala" ? 5 : 1;
    const alreadyConnected = (existingConnections ?? []).some(
      (c) => c.platform === platform && c.seller_id === sellerId
    );

    if (!alreadyConnected && (existingConnections?.length ?? 0) >= maxStores) {
      return new Response(
        JSON.stringify({
          error:
            maxStores === 1
              ? "Seu plano atual permite conectar 1 loja. Faça upgrade para Operação Escala para conectar até 5 lojas (Mercado Livre, Shopee e Amazon)."
              : "Limite máximo de 5 lojas conectadas atingido.",
        }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 4. Persiste conexão no banco (tokens restritos à service_role)
    const { error: upsertErr } = await supabaseAdmin
      .from("marketplace_connections")
      .upsert(
        {
          user_id: userId,
          platform,
          seller_id: sellerId,
          seller_nickname: sellerNickname,
          access_token: accessToken,
          refresh_token: refreshToken,
          expires_at: expiresAt,
          extra_metadata: extraMetadata,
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
        platform,
        sellerId,
        sellerNickname,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("Erro marketplace-oauth-callback:", err);
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : "Erro interno ao finalizar conexão OAuth.",
      }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
