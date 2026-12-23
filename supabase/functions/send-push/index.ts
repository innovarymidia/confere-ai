import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { getCorsHeaders, jsonResponse } from "../_shared/cors.ts";
import { sendPushToUser } from "../_shared/webPush.ts";

async function timingSafeEqual(expected: string, received: string): Promise<boolean> {
  if (!expected || !received) return false;
  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
    crypto.subtle.digest("SHA-256", encoder.encode(received)),
  ]);
  const a = new Uint8Array(hashA);
  const b = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method Not Allowed" }, 405, corsHeaders);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const authHeader = req.headers.get("authorization") ?? "";
    const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";

    if (!bearer) {
      return jsonResponse({ error: "Unauthorized" }, 401, corsHeaders);
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);
    const body = await req.json().catch(() => null);

    if (!body || typeof body !== "object") {
      return jsonResponse({ error: "Invalid JSON payload" }, 400, corsHeaders);
    }

    const isServiceRole = await timingSafeEqual(serviceRoleKey, bearer);
    let targetUserId: string | null = null;

    if (isServiceRole) {
      targetUserId = typeof body.userId === "string" && body.userId ? body.userId : null;
      if (!targetUserId) {
        return jsonResponse({ error: "userId é obrigatório" }, 400, corsHeaders);
      }
    } else {
      const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(bearer);
      if (userErr || !userData?.user?.id) {
        return jsonResponse({ error: "Unauthorized" }, 401, corsHeaders);
      }
      targetUserId = userData.user.id;
    }

    const title =
      typeof body.title === "string" && body.title.trim()
        ? body.title.trim()
        : "ConfereAI";
    const message =
      typeof body.body === "string" && body.body.trim()
        ? body.body.trim()
        : "Notificações ativas neste dispositivo.";
    const url = typeof body.url === "string" ? body.url : "/historico";
    const tag = typeof body.tag === "string" ? body.tag : "confereai-alert";

    const result = await sendPushToUser(supabaseAdmin, targetUserId, {
      title,
      body: message,
      url,
      tag,
    });

    if (!result.configured) {
      return jsonResponse(
        { error: "Chaves VAPID não configuradas no servidor." },
        503,
        corsHeaders
      );
    }

    return jsonResponse({ ok: true, ...result }, 200, corsHeaders);
  } catch (err) {
    console.error("send-push: erro inesperado:", err);
    return jsonResponse({ error: "Internal Server Error" }, 500, corsHeaders);
  }
});
