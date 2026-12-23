import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { getCorsHeaders, jsonResponse } from "../_shared/cors.ts";
import {
  analyzeOrdersServerSide,
  type MarketplacePlatform,
  type NormalizedOrderRow,
} from "../_shared/auditAnalysis.ts";

const VALID_PLATFORMS = new Set<MarketplacePlatform>(["mercadolivre", "shopee", "amazon"]);
const MAX_ORDERS = 100000;

function sanitizeNumber(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) ? num : 0;
}

function sanitizeOrder(raw: unknown): NormalizedOrderRow | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const orderId = String(rec.orderId ?? "").trim().slice(0, 80);
  if (!orderId) return null;

  const listingType =
    rec.listingType === "classico" || rec.listingType === "premium" || rec.listingType === "geral"
      ? rec.listingType
      : undefined;
  const buyerRegion =
    rec.buyerRegion === "SE_SUL" || rec.buyerRegion === "SUL_SUDESTE"
      ? "SE_SUL"
      : rec.buyerRegion === "NORTE_NE_CO" || rec.buyerRegion === "GERAL"
        ? rec.buyerRegion
        : undefined;

  const qtyRaw = Math.round(sanitizeNumber(rec.quantity ?? 1));

  return {
    orderId,
    sku: String(rec.sku ?? "SKU-NAO-INFORMADO").trim().slice(0, 120) || "SKU-NAO-INFORMADO",
    status: String(rec.status ?? "concluido").trim().slice(0, 80),
    quantity: qtyRaw > 0 ? qtyRaw : 1,
    grossAmount: Math.abs(sanitizeNumber(rec.grossAmount)),
    feeAmount: Math.abs(sanitizeNumber(rec.feeAmount)),
    shippingAmount: Math.abs(sanitizeNumber(rec.shippingAmount)),
    netAmount: sanitizeNumber(rec.netAmount),
    listingType,
    buyerRegion,
    returnReason: rec.returnReason ? String(rec.returnReason).trim().slice(0, 200) : undefined,
  };
}

serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    let body: { platform?: unknown; orders?: unknown } | null = null;
    const contentEncoding = (req.headers.get("content-encoding") ?? "").toLowerCase();

    if (contentEncoding.includes("gzip") && req.body) {
      try {
        const decompressedStream = req.body.pipeThrough(new DecompressionStream("gzip"));
        body = (await new Response(decompressedStream).json()) as {
          platform?: unknown;
          orders?: unknown;
        };
      } catch {
        return jsonResponse({ error: "Falha ao descompactar payload gzip." }, 400, corsHeaders);
      }
    } else {
      body = (await req.json().catch(() => null)) as {
        platform?: unknown;
        orders?: unknown;
      } | null;
    }

    if (!body || typeof body.platform !== "string" || !VALID_PLATFORMS.has(body.platform as MarketplacePlatform)) {
      return jsonResponse({ error: "Plataforma inválida." }, 400, corsHeaders);
    }

    if (!Array.isArray(body.orders) || body.orders.length === 0) {
      return jsonResponse({ error: "Nenhum pedido válido enviado para auditoria." }, 400, corsHeaders);
    }

    if (body.orders.length > MAX_ORDERS) {
      return jsonResponse(
        { error: `Limite máximo de ${MAX_ORDERS.toLocaleString("pt-BR")} pedidos por auditoria excedido.` },
        413,
        corsHeaders
      );
    }

    const platform = body.platform as MarketplacePlatform;
    const sanitizedOrders: NormalizedOrderRow[] = [];
    for (const raw of body.orders) {
      const order = sanitizeOrder(raw);
      if (order) sanitizedOrders.push(order);
    }

    if (sanitizedOrders.length === 0) {
      return jsonResponse({ error: "Nenhum pedido válido foi encontrado no payload." }, 400, corsHeaders);
    }

    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    );

    // Associa ao usuário autenticado quando houver JWT válido (permite auditoria anônima sem JWT)
    let userId: string | null = null;
    const authHeader = req.headers.get("authorization") ?? "";
    if (authHeader.startsWith("Bearer ")) {
      const token = authHeader.replace(/^Bearer\s+/i, "").trim();
      if (token && token !== (Deno.env.get("SUPABASE_ANON_KEY") ?? "")) {
        const { data: userData } = await supabaseAdmin.auth.getUser(token);
        if (userData?.user?.id) {
          userId = userData.user.id;
        }
      }
    }

    // Rate limiting por usuário autenticado (30 req / 10 min) ou IP anônimo (10 req / 10 min)
    const clientIp = (
      req.headers.get("cf-connecting-ip") ??
      req.headers.get("x-forwarded-for")?.split(",")[0] ??
      req.headers.get("x-real-ip") ??
      "unknown"
    ).trim().slice(0, 64);
    const rateKey = userId ? `audit:user:${userId}` : `audit:ip:${clientIp}`;
    const maxRequests = userId ? 30 : 10;

    const { data: allowed } = await supabaseAdmin.rpc("check_ai_rate_limit", {
      p_rate_key: rateKey,
      p_max_requests: maxRequests,
      p_window_seconds: 600,
    });

    if (allowed === false) {
      return jsonResponse(
        {
          error: "Limite temporário de auditorias atingido. Aguarde alguns minutos e tente novamente.",
          code: "RATE_LIMITED",
        },
        429,
        corsHeaders
      );
    }

    // Cálculo 100% server-side: itens 3..N jamais trafegam para a memória do cliente Free
    const { items, summary } = analyzeOrdersServerSide(sanitizedOrders, platform);
    const blurredPreviewAmounts = items.slice(2).map((item) => item.recoverable_amount);

    const { data: savedRows, error: saveError } = await supabaseAdmin.rpc("save_audit_with_items", {
      p_audit: {
        user_id: userId,
        platform,
        total_orders_analyzed: sanitizedOrders.length,
        total_divergent_orders: items.length,
        total_recoverable: summary.totalRecoverable,
        frete_recoverable: summary.freteRecoverable,
        comissao_recoverable: summary.comissaoRecoverable,
        devolucao_recoverable: summary.devolucaoRecoverable,
        blurred_preview_amounts: blurredPreviewAmounts,
      },
      p_items: items,
    });

    const insertedAudit = Array.isArray(savedRows) ? savedRows[0] : savedRows;

    if (saveError || !insertedAudit?.id) {
      console.error("Erro ao salvar auditoria via RPC save_audit_with_items:", saveError);
      return jsonResponse({ error: "Erro ao salvar auditoria." }, 500, corsHeaders);
    }

    return jsonResponse(
      {
        auditId: insertedAudit.id,
        claimToken: insertedAudit.claim_token ?? null,
        totalOrdersAnalyzed: sanitizedOrders.length,
        totalDivergentOrders: items.length,
        totalRecoverable: summary.totalRecoverable,
        freteRecoverable: summary.freteRecoverable,
        comissaoRecoverable: summary.comissaoRecoverable,
        devolucaoRecoverable: summary.devolucaoRecoverable,
        blurredPreviewAmounts,
      },
      200,
      corsHeaders
    );
  } catch (err) {
    console.error("Erro interno em run-audit:", err);
    return jsonResponse({ error: "Erro interno ao processar auditoria." }, 500, corsHeaders);
  }
});
