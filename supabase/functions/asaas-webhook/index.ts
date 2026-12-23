import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { sendPushToUser } from "../_shared/webPush.ts";

const jsonHeaders = { "Content-Type": "application/json" };

async function timingSafeTokenEqual(expected: string, received: string): Promise<boolean> {
  if (!expected || !received) return false;
  const encoder = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
    crypto.subtle.digest("SHA-256", encoder.encode(received)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i++) {
    diff |= bytesA[i] ^ bytesB[i];
  }
  return diff === 0;
}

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
  if (req.method !== "POST") {
    return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
      status: 405,
      headers: jsonHeaders,
    });
  }

  try {
    // 1. Validação em tempo constante via SHA-256 (sem vazar comprimento do token)
    const expectedToken = Deno.env.get("ASAAS_WEBHOOK_TOKEN") || "";
    const receivedToken = req.headers.get("asaas-access-token") || "";

    const isAuthorized = await timingSafeTokenEqual(expectedToken, receivedToken);
    if (!isAuthorized) {
      console.error("Tentativa de acesso não autorizado no webhook Asaas.");
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: jsonHeaders,
      });
    }

    const payload = await req.json();
    const event = payload?.event as string;
    const payment = payload?.payment;

    if (!event || !payment?.id) {
      return new Response(JSON.stringify({ received: true, ignored: "Invalid payload" }), {
        status: 200,
        headers: jsonHeaders,
      });
    }

    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    );

    // 2. Deduplicação idempotente de eventos
    const eventKey = `${payment.id}:${event}`;
    const { error: dedupeErr } = await supabaseAdmin
      .from("asaas_processed_events")
      .insert({ event_key: eventKey, payment_id: String(payment.id), event_type: event });

    if (dedupeErr?.code === "23505") {
      return new Response(JSON.stringify({ received: true, deduplicated: true }), {
        status: 200,
        headers: jsonHeaders,
      });
    }

    const customerId = payment.customer as string | undefined;
    const subscriptionId = payment.subscription as string | undefined;
    const externalRef = payment.externalReference as string | undefined;

    let userIdFromRef: string | null = null;
    let billingFromRef: string | null = null;
    let planIdFromRef: string | null = null;

    if (externalRef && externalRef.includes(":")) {
      const parts = externalRef.split(":");
      userIdFromRef = parts[0] || null;
      billingFromRef = parts[2] || null;
      planIdFromRef = parts[3] || null;
    } else if (externalRef) {
      userIdFromRef = externalRef;
    }

    // 3. Pagamento Confirmado / Recebido (Pix ou Cartão)
    if (event === "PAYMENT_CONFIRMED" || event === "PAYMENT_RECEIVED") {
      // Garante que PAYMENT_CONFIRMED + PAYMENT_RECEIVED para o mesmo payment.id só estenda 1 vez
      const activateKey = `activate:${payment.id}`;
      const { error: actErr } = await supabaseAdmin
        .from("asaas_processed_events")
        .insert({ event_key: activateKey, payment_id: String(payment.id), event_type: "ACTIVATE" });

      if (actErr?.code === "23505") {
        return new Response(JSON.stringify({ received: true, deduplicated: true }), {
          status: 200,
          headers: jsonHeaders,
        });
      }

      let targetUserId = userIdFromRef;
      if (!targetUserId && customerId) {
        const { data: profileByCustomer } = await supabaseAdmin
          .from("profiles")
          .select("id")
          .eq("asaas_customer_id", customerId)
          .maybeSingle();
        targetUserId = profileByCustomer?.id ?? null;
      }

      if (!targetUserId) {
        console.error("Usuário não encontrado para o pagamento:", payment.id);
        return new Response(JSON.stringify({ received: true, warning: "User not found" }), {
          status: 200,
          headers: jsonHeaders,
        });
      }

      const { data: currentProfile } = await supabaseAdmin
        .from("profiles")
        .select("pro_expires_at, asaas_subscription_id")
        .eq("id", targetUserId)
        .maybeSingle();

      const isYearly =
        billingFromRef === "yearly" ||
        payment?.subscriptionCycle === "YEARLY" ||
        payment?.cycle === "YEARLY";
      const daysToAdd = isYearly ? 366 : 32;

      // Estende a partir de max(expiração atual, agora) para nunca perder dias pagos
      const currentExpiryMs = currentProfile?.pro_expires_at
        ? new Date(currentProfile.pro_expires_at).getTime()
        : 0;
      const baseMs = Math.max(Number.isFinite(currentExpiryMs) ? currentExpiryMs : 0, Date.now());
      const expiresAt = new Date(baseMs + daysToAdd * 24 * 60 * 60 * 1000);

      const resolvedPlanId =
        planIdFromRef === "escala" ||
        String(payment?.description || "").toLowerCase().includes("escala")
          ? "escala"
          : "pro";

      // Em caso de upgrade com nova assinatura, cancela a assinatura antiga no Asaas (best-effort)
      const oldSubId = currentProfile?.asaas_subscription_id as string | null;
      if (subscriptionId && oldSubId && oldSubId !== subscriptionId) {
        const { asaasApiKey, asaasBaseUrl } = resolveAsaasConfig();
        if (asaasApiKey && asaasApiKey.startsWith("$aact_")) {
          await fetch(`${asaasBaseUrl}/subscriptions/${encodeURIComponent(oldSubId)}`, {
            method: "DELETE",
            headers: { "Content-Type": "application/json", access_token: asaasApiKey },
          }).catch((err) => console.error("asaas-webhook: erro ao cancelar assinatura anterior no upgrade:", err));
        }
      }

      const { error: updateError } = await supabaseAdmin
        .from("profiles")
        .update({
          is_pro: true,
          plan_id: resolvedPlanId,
          subscription_status: "active",
          asaas_customer_id: customerId ?? undefined,
          asaas_subscription_id: subscriptionId ?? undefined,
          pro_expires_at: expiresAt.toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", targetUserId);

      if (updateError) {
        throw updateError;
      }

      console.log(`Acesso ${resolvedPlanId.toUpperCase()} liberado para ${targetUserId}`);

      // Disparo best-effort de Web Push (ex.: confirmação de Pix/Cartão)
      const planLabel = resolvedPlanId === "escala" ? "Operação Escala" : "Pro Seller";
      await sendPushToUser(supabaseAdmin, targetUserId, {
        title: "Pagamento confirmado!",
        body: `Seu plano ${planLabel} já está ativo no ConfereAI.`,
        url: "/historico",
        tag: `payment-${payment.id}`,
      }).catch((err) => console.error("asaas-webhook: erro ao enviar web push:", err));
    }

    // 4. Estorno, Chargeback ou Pagamento Deletado -> revoga acesso imediatamente
    if (
      event === "PAYMENT_REFUNDED" ||
      event === "PAYMENT_CHARGEBACK_REQUESTED" ||
      event === "PAYMENT_DELETED"
    ) {
      if (customerId) {
        const { data: currentProfile } = await supabaseAdmin
          .from("profiles")
          .select("id, asaas_subscription_id")
          .eq("asaas_customer_id", customerId)
          .maybeSingle();

        const matchesSub =
          !subscriptionId ||
          !currentProfile?.asaas_subscription_id ||
          currentProfile.asaas_subscription_id === subscriptionId;

        if (currentProfile?.id && matchesSub) {
          const status =
            event === "PAYMENT_REFUNDED"
              ? "refunded"
              : event === "PAYMENT_CHARGEBACK_REQUESTED"
                ? "chargeback"
                : "canceled";

          await supabaseAdmin
            .from("profiles")
            .update({
              is_pro: false,
              plan_id: "free",
              subscription_status: status,
              pro_expires_at: null,
              updated_at: new Date().toISOString(),
            })
            .eq("id", currentProfile.id);
        }
      }
    }

    // 5. Inadimplência ou Cancelamento de Assinatura
    if (
      event === "PAYMENT_OVERDUE" ||
      event === "SUBSCRIPTION_INACTIVATED" ||
      event === "SUBSCRIPTION_DELETED"
    ) {
      if (customerId) {
        const { data: currentProfile } = await supabaseAdmin
          .from("profiles")
          .select("id, is_pro, plan_id, pro_expires_at, asaas_subscription_id")
          .eq("asaas_customer_id", customerId)
          .maybeSingle();

        if (currentProfile?.id) {
          // Ignora eventos atrasados de assinaturas antigas/substituídas
          const matchesSubscription =
            !subscriptionId ||
            !currentProfile.asaas_subscription_id ||
            currentProfile.asaas_subscription_id === subscriptionId;

          if (matchesSubscription) {
            const stillWithinPaidPeriod =
              Boolean(currentProfile.is_pro) &&
              Boolean(currentProfile.pro_expires_at) &&
              new Date(currentProfile.pro_expires_at).getTime() > Date.now();

            await supabaseAdmin
              .from("profiles")
              .update({
                is_pro: stillWithinPaidPeriod,
                plan_id: stillWithinPaidPeriod ? (currentProfile.plan_id || "pro") : "free",
                subscription_status: event === "PAYMENT_OVERDUE" ? "overdue" : "canceled",
                updated_at: new Date().toISOString(),
              })
              .eq("id", currentProfile.id);
          }
        }
      }
    }

    return new Response(JSON.stringify({ received: true, event }), {
      status: 200,
      headers: jsonHeaders,
    });
  } catch (err) {
    console.error("Erro interno no webhook Asaas:", err);
    return new Response(JSON.stringify({ error: "Internal Server Error" }), {
      status: 500,
      headers: jsonHeaders,
    });
  }
});
