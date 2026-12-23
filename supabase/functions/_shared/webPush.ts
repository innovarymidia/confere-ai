import webpush from "npm:web-push@3.6.7";
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

export interface PushSendResult {
  sent: number;
  removed: number;
  failed: number;
  configured: boolean;
}

interface StoredSubscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

function getVapidConfig() {
  const publicKey = (Deno.env.get("VAPID_PUBLIC_KEY") ?? "").trim();
  const privateKey = (Deno.env.get("VAPID_PRIVATE_KEY") ?? "").trim();
  const subject = (Deno.env.get("VAPID_SUBJECT") ?? "mailto:contato@confereai.com.br").trim();
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject };
}

function sanitizeRelativeUrl(url?: string): string {
  if (!url || !url.startsWith("/") || url.startsWith("//")) return "/";
  return url;
}

export async function sendPushToUser(
  supabaseAdmin: SupabaseClient,
  userId: string,
  payload: PushPayload
): Promise<PushSendResult> {
  const vapid = getVapidConfig();
  if (!vapid) {
    return { sent: 0, removed: 0, failed: 0, configured: false };
  }

  webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);

  const { data: subscriptions, error } = await supabaseAdmin
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth")
    .eq("user_id", userId);

  if (error || !subscriptions || subscriptions.length === 0) {
    return { sent: 0, removed: 0, failed: error ? 1 : 0, configured: true };
  }

  const serializedPayload = JSON.stringify({
    title: payload.title.slice(0, 120),
    body: payload.body.slice(0, 300),
    url: sanitizeRelativeUrl(payload.url),
    tag: (payload.tag ?? "confereai-general").slice(0, 64),
  });

  let sent = 0;
  let removed = 0;
  let failed = 0;
  const expiredIds: string[] = [];

  await Promise.all(
    (subscriptions as StoredSubscription[]).map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          serializedPayload
        );
        sent += 1;
      } catch (err) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          expiredIds.push(sub.id);
        } else {
          failed += 1;
          console.error("webPush: erro ao enviar notificação:", statusCode ?? err);
        }
      }
    })
  );

  if (expiredIds.length > 0) {
    const { error: deleteErr } = await supabaseAdmin
      .from("push_subscriptions")
      .delete()
      .in("id", expiredIds);
    if (!deleteErr) removed = expiredIds.length;
  }

  return { sent, removed, failed, configured: true };
}
