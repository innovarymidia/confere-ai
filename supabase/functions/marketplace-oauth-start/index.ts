import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

type SupportedPlatform = "mercadolivre" | "shopee" | "amazon";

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
        JSON.stringify({ error: "Faça login para conectar sua conta de marketplace." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const token = authHeader.replace("Bearer ", "").trim();
    const body = await req.json().catch(() => ({}));
    const rawPlatform = typeof body?.platform === "string" ? body.platform.trim().toLowerCase() : "mercadolivre";
    const platform: SupportedPlatform | null =
      rawPlatform === "mercadolivre" || rawPlatform === "shopee" || rawPlatform === "amazon"
        ? rawPlatform
        : null;

    if (!platform) {
      return new Response(
        JSON.stringify({ error: "Plataforma inválida. Use mercadolivre, shopee ou amazon." }),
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

    const configuredRedirectUri = (
      Deno.env.get("OAUTH_REDIRECT_URI") ||
      Deno.env.get("ML_REDIRECT_URI") ||
      ""
    ).trim();
    const bodyRedirectUri = typeof body?.redirectUri === "string" ? body.redirectUri.trim() : "";
    const baseRedirectUri = configuredRedirectUri || bodyRedirectUri;

    if (!baseRedirectUri) {
      return new Response(
        JSON.stringify({ error: "OAUTH_REDIRECT_URI não configurado nas secrets do Supabase." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Gera state criptográfico anti-CSRF válido por 15 minutos
    const randomBytes = new Uint8Array(24);
    crypto.getRandomValues(randomBytes);
    const state = Array.from(randomBytes, (b) => b.toString(16).padStart(2, "0")).join("");
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    await supabaseAdmin
      .from("oauth_states")
      .delete()
      .eq("user_id", userData.user.id)
      .lt("expires_at", new Date().toISOString());

    const { error: insertErr } = await supabaseAdmin.from("oauth_states").insert({
      state,
      user_id: userData.user.id,
      platform,
      redirect_uri: baseRedirectUri,
      expires_at: expiresAt,
    });

    if (insertErr) {
      throw insertErr;
    }

    let authUrl = "";

    if (platform === "mercadolivre") {
      const clientId = (Deno.env.get("ML_CLIENT_ID") ?? "").trim();
      if (!clientId) {
        return new Response(
          JSON.stringify({
            error: "Integração Mercado Livre ainda não configurada (ML_CLIENT_ID ausente nas secrets do Supabase).",
          }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const params = new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: baseRedirectUri,
        state,
      });
      authUrl = `https://auth.mercadolivre.com.br/authorization?${params.toString()}`;
    } else if (platform === "shopee") {
      const partnerId = (Deno.env.get("SHOPEE_PARTNER_ID") ?? "").trim();
      const partnerKey = (Deno.env.get("SHOPEE_PARTNER_KEY") ?? "").trim();
      const shopeeEnv = (Deno.env.get("SHOPEE_ENV") ?? "production").trim().toLowerCase();

      if (!partnerId || !partnerKey) {
        return new Response(
          JSON.stringify({
            error: "Integração Shopee ainda não configurada (SHOPEE_PARTNER_ID / SHOPEE_PARTNER_KEY ausentes nas secrets).",
          }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const host =
        shopeeEnv === "sandbox"
          ? "https://partner.test-stable.shopeemobile.com"
          : "https://partner.shopeemobile.com";
      const path = "/api/v2/shop/auth_partner";
      const timestamp = Math.floor(Date.now() / 1000);
      const sign = await hmacSha256Hex(partnerKey, `${partnerId}${path}${timestamp}`);

      // Shopee não retorna `state` nativamente, então enviamos state e platform na URL de callback
      const redirectWithState = `${baseRedirectUri}${baseRedirectUri.includes("?") ? "&" : "?"}platform=shopee&state=${encodeURIComponent(state)}`;
      const params = new URLSearchParams({
        partner_id: partnerId,
        timestamp: String(timestamp),
        sign,
        redirect: redirectWithState,
      });
      authUrl = `${host}${path}?${params.toString()}`;
    } else {
      // Amazon SP-API Brasil (Seller Central)
      const appId = (Deno.env.get("AMAZON_APP_ID") ?? "").trim();
      const amazonEnv = (Deno.env.get("AMAZON_ENV") ?? "production").trim().toLowerCase();

      if (!appId) {
        return new Response(
          JSON.stringify({
            error: "Integração Amazon SP-API ainda não configurada (AMAZON_APP_ID ausente nas secrets do Supabase).",
          }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const params = new URLSearchParams({
        application_id: appId,
        state,
      });
      if (amazonEnv === "sandbox" || amazonEnv === "beta") {
        params.set("version", "beta");
      }
      authUrl = `https://sellercentral.amazon.com.br/apps/authorize/consent?${params.toString()}`;
    }

    return new Response(
      JSON.stringify({ authUrl, platform }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("Erro marketplace-oauth-start:", err);
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : "Erro interno ao iniciar conexão OAuth.",
      }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
