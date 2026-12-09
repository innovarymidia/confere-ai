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
        JSON.stringify({ error: "Faça login para conectar sua conta do Mercado Livre." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const token = authHeader.replace("Bearer ", "").trim();
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const clientId = (Deno.env.get("ML_CLIENT_ID") ?? "").trim();
    const configuredRedirectUri = (Deno.env.get("ML_REDIRECT_URI") ?? "").trim();

    if (!clientId) {
      return new Response(
        JSON.stringify({
          error: "Integração Mercado Livre ainda não configurada (ML_CLIENT_ID ausente nas secrets do Supabase).",
        }),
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

    let bodyRedirectUri = "";
    try {
      const body = await req.json();
      if (typeof body?.redirectUri === "string") {
        bodyRedirectUri = body.redirectUri.trim();
      }
    } catch {
      // Corpo opcional
    }

    // Prioriza a URI configurada nas secrets; usa fallback do frontend apenas em ambiente de desenvolvimento
    const redirectUri = configuredRedirectUri || bodyRedirectUri;
    if (!redirectUri) {
      return new Response(
        JSON.stringify({ error: "ML_REDIRECT_URI não configurado." }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Gera state criptográfico anti-CSRF válido por 15 minutos
    const randomBytes = new Uint8Array(24);
    crypto.getRandomValues(randomBytes);
    const state = Array.from(randomBytes, (b) => b.toString(16).padStart(2, "0")).join("");
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

    // Limpa states expirados do usuário
    await supabaseAdmin
      .from("oauth_states")
      .delete()
      .eq("user_id", userData.user.id)
      .lt("expires_at", new Date().toISOString());

    const { error: insertErr } = await supabaseAdmin.from("oauth_states").insert({
      state,
      user_id: userData.user.id,
      platform: "mercadolivre",
      redirect_uri: redirectUri,
      expires_at: expiresAt,
    });

    if (insertErr) {
      throw insertErr;
    }

    const params = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      state,
    });

    const authUrl = `https://auth.mercadolivre.com.br/authorization?${params.toString()}`;

    return new Response(
      JSON.stringify({ authUrl }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("Erro ml-oauth-start:", err);
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : "Erro interno ao iniciar conexão com o Mercado Livre.",
      }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
