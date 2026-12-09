import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface NormalizedOrder {
  orderId: string;
  sku: string;
  status: string;
  quantity: number;
  grossAmount: number;
  feeAmount: number;
  shippingAmount: number;
  netAmount: number;
  listingType: "classico" | "premium" | "geral";
  buyerRegion: "SE_SUL" | "NORTE_NE_CO" | "GERAL";
}

interface DivergentItem {
  row_rank: number;
  order_id: string;
  sku: string;
  error_type: "frete" | "comissao" | "devolucao";
  expected_amount: number;
  charged_amount: number;
  recoverable_amount: number;
  dispute_text: string;
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function formatBRL(val: number): string {
  return val.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function mapStateToMacroRegion(stateId?: string): "SE_SUL" | "NORTE_NE_CO" | "GERAL" {
  if (!stateId) return "GERAL";
  const uf = stateId.replace(/^BR-/i, "").toUpperCase().trim();
  if (["SP", "RJ", "MG", "ES", "PR", "SC", "RS"].includes(uf)) return "SE_SUL";
  if (["BA", "PE", "CE", "MA", "PA", "AM", "MT", "MS", "GO", "DF", "RN", "PB", "AL", "SE", "PI", "TO", "RO", "AC", "AP", "RR"].includes(uf)) {
    return "NORTE_NE_CO";
  }
  return "GERAL";
}

function mapMlListingType(raw?: string): "classico" | "premium" | "geral" {
  const val = String(raw || "").toLowerCase();
  if (val.includes("gold_pro")) return "premium";
  if (val.includes("gold_special") || val.includes("gold")) return "classico";
  return "geral";
}

function analyzeMlOrders(orders: NormalizedOrder[]) {
  const isCanceledOrReturned = (s: string) => /(cancelad|devolvid|reembols|cancelled|returned)/.test(s);
  const validOrders = orders.filter((o) => !isCanceledOrReturned(o.status));
  const returnedOrders = orders.filter((o) => isCanceledOrReturned(o.status));

  const skuShippingMap = new Map<string, number[]>();
  const skuRegionShippingMap = new Map<string, number[]>();
  const skuFeeRateMap = new Map<string, number[]>();
  const skuListingFeeRateMap = new Map<string, number[]>();

  for (const order of validOrders) {
    const qty = Math.max(1, order.quantity);
    if (order.shippingAmount > 0) {
      const unitShipping = qty === 1 ? order.shippingAmount : order.shippingAmount / (1 + (qty - 1) * 0.45);
      const list = skuShippingMap.get(order.sku) ?? [];
      list.push(unitShipping);
      skuShippingMap.set(order.sku, list);

      if (order.buyerRegion !== "GERAL") {
        const regKey = `${order.sku}__${order.buyerRegion}`;
        const regList = skuRegionShippingMap.get(regKey) ?? [];
        regList.push(unitShipping);
        skuRegionShippingMap.set(regKey, regList);
      }
    }
    if (order.grossAmount > 0 && order.feeAmount > 0) {
      const rate = order.feeAmount / order.grossAmount;
      const rates = skuFeeRateMap.get(order.sku) ?? [];
      rates.push(rate);
      skuFeeRateMap.set(order.sku, rates);

      if (order.listingType !== "geral") {
        const listingKey = `${order.sku}__${order.listingType}`;
        const listingRates = skuListingFeeRateMap.get(listingKey) ?? [];
        listingRates.push(rate);
        skuListingFeeRateMap.set(listingKey, listingRates);
      }
    }
  }

  const baselineShippingBySku = new Map<string, number>();
  for (const [sku, values] of skuShippingMap.entries()) {
    if (values.length >= 2) {
      const sorted = [...values].sort((a, b) => a - b);
      baselineShippingBySku.set(sku, sorted[Math.floor(sorted.length * 0.35)]);
    }
  }

  const baselineShippingByRegion = new Map<string, number>();
  for (const [key, values] of skuRegionShippingMap.entries()) {
    if (values.length >= 2) {
      const sorted = [...values].sort((a, b) => a - b);
      baselineShippingByRegion.set(key, sorted[Math.floor(sorted.length * 0.35)]);
    }
  }

  const baselineFeeRateBySku = new Map<string, number>();
  for (const [sku, rates] of skuFeeRateMap.entries()) {
    if (rates.length >= 2) baselineFeeRateBySku.set(sku, median(rates));
  }

  const baselineFeeRateByListing = new Map<string, number>();
  for (const [key, rates] of skuListingFeeRateMap.entries()) {
    if (rates.length >= 2) baselineFeeRateByListing.set(key, median(rates));
  }

  const rawDivergences: Omit<DivergentItem, "row_rank">[] = [];

  for (const order of validOrders) {
    const qty = Math.max(1, order.quantity);

    // Regra 1: Frete e cubagem
    if (order.shippingAmount > 0) {
      const regionalBase = baselineShippingByRegion.get(`${order.sku}__${order.buyerRegion}`);
      const generalBase = baselineShippingBySku.get(order.sku);

      let baseUnit: number | undefined;
      let thresholdRatio = 1.25;
      let minDiff = 4.0;

      if (regionalBase) {
        baseUnit = regionalBase;
        thresholdRatio = 1.22;
        minDiff = 3.5;
      } else if (generalBase) {
        baseUnit = generalBase;
        if (order.buyerRegion === "NORTE_NE_CO") {
          thresholdRatio = 1.45;
          minDiff = 8.0;
        } else {
          thresholdRatio = 1.28;
          minDiff = 5.0;
        }
      }

      if (baseUnit) {
        const expectedShipping = round2(qty === 1 ? baseUnit : baseUnit * (1 + (qty - 1) * 0.45));
        if (order.shippingAmount > expectedShipping * thresholdRatio) {
          const diff = round2(order.shippingAmount - expectedShipping);
          if (diff >= minDiff) {
            rawDivergences.push({
              order_id: order.orderId,
              sku: order.sku,
              error_type: "frete",
              expected_amount: expectedShipping,
              charged_amount: round2(order.shippingAmount),
              recoverable_amount: diff,
              dispute_text: `Olá, solicito revisão da tarifa de envio cobrada no pedido #${order.orderId} (SKU: ${order.sku}, Qtd: ${qty}). O custo padrão de peso e cubagem deste anúncio no Mercado Livre para ${qty} unidade(s) é de ${formatBRL(expectedShipping)}, porém foi descontado ${formatBRL(order.shippingAmount)} (cobrança a maior de ${formatBRL(diff)}). Peço a conferência da cubagem e o estorno da diferença.`,
            });
          }
        }
      } else if (order.grossAmount > 0 && order.grossAmount < 79 && order.shippingAmount > 25.0) {
        const diff = round2(order.shippingAmount);
        rawDivergences.push({
          order_id: order.orderId,
          sku: order.sku,
          error_type: "frete",
          expected_amount: 0,
          charged_amount: diff,
          recoverable_amount: diff,
          dispute_text: `Olá, solicito revisão do frete debitado no pedido #${order.orderId} (SKU: ${order.sku}). O produto foi vendido por ${formatBRL(order.grossAmount)} (abaixo de R$ 79,00), onde a regra oficial não obriga o vendedor a arcar com frete grátis. Solicito o estorno integral de ${formatBRL(diff)}.`,
        });
      }
    }

    // Regra 2: Comissão
    if (order.grossAmount > 0 && order.feeAmount > 0) {
      const listingBaseRate = baselineFeeRateByListing.get(`${order.sku}__${order.listingType}`);
      const generalBaseRate = baselineFeeRateBySku.get(order.sku);
      const expectedRate = listingBaseRate ?? generalBaseRate;

      if (expectedRate) {
        const expectedFee = round2(order.grossAmount * expectedRate);
        if (order.feeAmount > expectedFee * 1.12) {
          const diff = round2(order.feeAmount - expectedFee);
          if (diff >= 3.0) {
            rawDivergences.push({
              order_id: order.orderId,
              sku: order.sku,
              error_type: "comissao",
              expected_amount: expectedFee,
              charged_amount: round2(order.feeAmount),
              recoverable_amount: diff,
              dispute_text: `Olá, solicito revisão da tarifa de venda descontada no pedido #${order.orderId} (SKU: ${order.sku}). Para este anúncio, a tarifa aplicada historicamente é de ${formatBRL(expectedFee)}, mas foi cobrado ${formatBRL(order.feeAmount)} (diferença de ${formatBRL(diff)}). Favor verificar a alíquota aplicada e estornar o valor excedente.`,
            });
          }
        }
      } else {
        const fixedFee = order.grossAmount < 79 ? 6.75 * qty : 0;
        const maxRegulatoryFee = round2(order.grossAmount * 0.195 + fixedFee);
        if (maxRegulatoryFee > 0 && order.feeAmount > maxRegulatoryFee * 1.15) {
          const diff = round2(order.feeAmount - maxRegulatoryFee);
          if (diff >= 4.0) {
            rawDivergences.push({
              order_id: order.orderId,
              sku: order.sku,
              error_type: "comissao",
              expected_amount: maxRegulatoryFee,
              charged_amount: round2(order.feeAmount),
              recoverable_amount: diff,
              dispute_text: `Olá, solicito revisão da tarifa de venda cobrada no pedido #${order.orderId} (SKU: ${order.sku}). O valor cobrado de ${formatBRL(order.feeAmount)} ultrapassa o teto máximo oficial do Mercado Livre (${formatBRL(maxRegulatoryFee)}). Solicito o ajuste e estorno de ${formatBRL(diff)}.`,
            });
          }
        }
      }
    }
  }

  // Regra 3: Devoluções/cancelamentos com saldo negativo
  for (const order of returnedOrders) {
    if (order.netAmount < -2.0) {
      const loss = round2(Math.abs(order.netAmount));
      rawDivergences.push({
        order_id: order.orderId,
        sku: order.sku,
        error_type: "devolucao",
        expected_amount: 0,
        charged_amount: loss,
        recoverable_amount: loss,
        dispute_text: `Olá, o pedido #${order.orderId} (SKU: ${order.sku}) consta como cancelado ou devolvido, porém gerou um desconto líquido indevido de ${formatBRL(loss)} na minha conta (tarifa ou frete reverso não estornado). Solicito o reembolso integral deste lançamento.`,
      });
    }
  }

  rawDivergences.sort((a, b) => b.recoverable_amount - a.recoverable_amount);
  const items: DivergentItem[] = rawDivergences.map((item, idx) => ({
    ...item,
    row_rank: idx + 1,
  }));

  const freteRecoverable = round2(items.filter((i) => i.error_type === "frete").reduce((a, i) => a + i.recoverable_amount, 0));
  const comissaoRecoverable = round2(items.filter((i) => i.error_type === "comissao").reduce((a, i) => a + i.recoverable_amount, 0));
  const devolucaoRecoverable = round2(items.filter((i) => i.error_type === "devolucao").reduce((a, i) => a + i.recoverable_amount, 0));

  return {
    items,
    summary: {
      totalRecoverable: round2(freteRecoverable + comissaoRecoverable + devolucaoRecoverable),
      freteRecoverable,
      comissaoRecoverable,
      devolucaoRecoverable,
    },
  };
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return new Response(
        JSON.stringify({ error: "Faça login para sincronizar sua conta do Mercado Livre." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const token = authHeader.replace("Bearer ", "").trim();
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const clientId = (Deno.env.get("ML_CLIENT_ID") ?? "").trim();
    const clientSecret = (Deno.env.get("ML_CLIENT_SECRET") ?? "").trim();

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);
    const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token);
    if (userErr || !userData?.user) {
      return new Response(
        JSON.stringify({ error: "Sessão expirada. Faça login novamente." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const userId = userData.user.id;
    let connectionId: string | undefined;
    let days = 30;
    try {
      const body = await req.json();
      if (typeof body?.connectionId === "string") connectionId = body.connectionId.trim();
      if (typeof body?.days === "number" && Number.isFinite(body.days)) {
        days = Math.min(90, Math.max(7, Math.round(body.days)));
      }
    } catch {
      // Corpo opcional
    }

    // 1. Busca conexão Mercado Livre do usuário
    let connQuery = supabaseAdmin
      .from("marketplace_connections")
      .select("*")
      .eq("user_id", userId)
      .eq("platform", "mercadolivre");

    if (connectionId) {
      connQuery = connQuery.eq("id", connectionId);
    } else {
      connQuery = connQuery.order("created_at", { ascending: false }).limit(1);
    }

    const { data: conn, error: connErr } = await connQuery.maybeSingle();
    if (connErr || !conn) {
      return new Response(
        JSON.stringify({ error: "Nenhuma conta do Mercado Livre conectada." }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    let accessToken = String(conn.access_token);
    const expiresAtMs = new Date(conn.expires_at).getTime();

    // 2. Renova access_token automaticamente se estiver expirado ou a menos de 5 minutos de expirar
    if (expiresAtMs - Date.now() < 5 * 60 * 1000) {
      if (!clientId || !clientSecret) {
        return new Response(
          JSON.stringify({ error: "Credenciais do Mercado Livre não configuradas para renovar token." }),
          { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const refreshParams = new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: String(conn.refresh_token),
      });

      const refreshRes = await fetch("https://api.mercadolibre.com/oauth/token", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: refreshParams.toString(),
      });

      const refreshJson = await refreshRes.json().catch(() => ({}));
      if (!refreshRes.ok || !refreshJson?.access_token) {
        return new Response(
          JSON.stringify({
            error: "Sua autorização com o Mercado Livre expirou. Clique em Conectar Mercado Livre novamente.",
          }),
          { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      accessToken = String(refreshJson.access_token);
      const newRefreshToken = String(refreshJson.refresh_token || conn.refresh_token);
      const newExpiresAt = new Date(Date.now() + (Number(refreshJson.expires_in) || 21600) * 1000).toISOString();

      await supabaseAdmin
        .from("marketplace_connections")
        .update({
          access_token: accessToken,
          refresh_token: newRefreshToken,
          expires_at: newExpiresAt,
          updated_at: new Date().toISOString(),
        })
        .eq("id", conn.id);
    }

    // 3. Busca pedidos recentes do vendedor (até 150 pedidos / 3 páginas de 50)
    const fromDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const rawOrders: Record<string, any>[] = [];

    for (let page = 0; page < 3; page++) {
      const offset = page * 50;
      const url = `https://api.mercadolibre.com/orders/search?seller=${encodeURIComponent(
        conn.seller_id
      )}&order.date_created.from=${encodeURIComponent(fromDate)}&sort=date_desc&limit=50&offset=${offset}`;

      const ordersRes = await fetch(url, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });

      if (!ordersRes.ok) {
        const errText = await ordersRes.text();
        throw new Error(`Falha ao consultar pedidos no Mercado Livre (HTTP ${ordersRes.status}): ${errText.slice(0, 120)}`);
      }

      const ordersJson = await ordersRes.json();
      const results = Array.isArray(ordersJson?.results) ? ordersJson.results : [];
      rawOrders.push(...results);

      if (results.length < 50) break;
    }

    if (rawOrders.length === 0) {
      return new Response(
        JSON.stringify({
          error: `Nenhum pedido encontrado nos últimos ${days} dias para a loja ${conn.seller_nickname || conn.seller_id}.`,
        }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 4. Consulta custos reais de frete e UF de destino por shipment_id (em lotes de 8)
    const uniqueShippingIds = Array.from(
      new Set(
        rawOrders
          .map((o) => o?.shipping?.id)
          .filter((id): id is number | string => id !== null && id !== undefined)
          .map(String)
      )
    );

    const shippingInfoMap = new Map<string, { sellerCost: number; region: "SE_SUL" | "NORTE_NE_CO" | "GERAL" }>();
    const CONCURRENCY = 8;

    for (let i = 0; i < uniqueShippingIds.length; i += CONCURRENCY) {
      const slice = uniqueShippingIds.slice(i, i + CONCURRENCY);
      await Promise.all(
        slice.map(async (shipId) => {
          try {
            const [costRes, detailRes] = await Promise.all([
              fetch(`https://api.mercadolibre.com/shipments/${shipId}/costs`, {
                headers: { Authorization: `Bearer ${accessToken}` },
              }),
              fetch(`https://api.mercadolibre.com/shipments/${shipId}`, {
                headers: { Authorization: `Bearer ${accessToken}` },
              }),
            ]);

            let sellerCost = 0;
            if (costRes.ok) {
              const costJson = await costRes.json().catch(() => ({}));
              const senderCost = Number(costJson?.senders?.[0]?.cost ?? 0);
              if (Number.isFinite(senderCost) && senderCost > 0) {
                sellerCost = senderCost;
              }
            }

            let region: "SE_SUL" | "NORTE_NE_CO" | "GERAL" = "GERAL";
            if (detailRes.ok) {
              const detailJson = await detailRes.json().catch(() => ({}));
              region = mapStateToMacroRegion(detailJson?.receiver_address?.state?.id);
            }

            shippingInfoMap.set(shipId, { sellerCost, region });
          } catch {
            // Ignora falha pontual de um envio específico
          }
        })
      );
    }

    // 5. Normaliza pedidos e executa motor de auditoria
    const normalizedOrders: NormalizedOrder[] = rawOrders.map((order) => {
      const firstItem = Array.isArray(order.order_items) ? order.order_items[0] : null;
      const qty = Math.max(1, Number(firstItem?.quantity ?? 1));
      const unitPrice = Number(firstItem?.unit_price ?? 0);
      const grossAmount = round2(unitPrice > 0 ? unitPrice * qty : Number(order.total_amount ?? 0));
      const saleFeeUnit = Number(firstItem?.sale_fee ?? 0);
      const feeAmount = round2(Math.max(0, saleFeeUnit * qty));

      const shipId = order?.shipping?.id ? String(order.shipping.id) : null;
      const shipInfo = shipId ? shippingInfoMap.get(shipId) : undefined;
      const shippingAmount = round2(shipInfo?.sellerCost ?? 0);
      const isCancelled = String(order.status || "").toLowerCase() === "cancelled";

      const netAmount = isCancelled
        ? round2(-(shippingAmount + feeAmount))
        : round2(grossAmount - feeAmount - shippingAmount);

      return {
        orderId: String(order.id),
        sku: String(firstItem?.item?.seller_sku || firstItem?.item?.id || "SKU-ML"),
        status: isCancelled ? "cancelado" : "entregue",
        quantity: qty,
        grossAmount: isCancelled ? 0 : grossAmount,
        feeAmount,
        shippingAmount,
        netAmount,
        listingType: mapMlListingType(firstItem?.listing_type_id),
        buyerRegion: shipInfo?.region ?? "GERAL",
      };
    });

    const { items, summary } = analyzeMlOrders(normalizedOrders);
    const blurredPreviewAmounts = items.slice(2).map((item) => item.recoverable_amount);
    const auditId = crypto.randomUUID();

    // 6. Grava auditoria e itens no Supabase (respeita paywall Free/Pro existente)
    const { error: auditErr } = await supabaseAdmin.from("audits").insert({
      id: auditId,
      user_id: userId,
      platform: "mercadolivre",
      total_orders_analyzed: normalizedOrders.length,
      total_divergent_orders: items.length,
      total_recoverable: summary.totalRecoverable,
      frete_recoverable: summary.freteRecoverable,
      comissao_recoverable: summary.comissaoRecoverable,
      devolucao_recoverable: summary.devolucaoRecoverable,
      blurred_preview_amounts: blurredPreviewAmounts,
    });

    if (auditErr) {
      throw auditErr;
    }

    if (items.length > 0) {
      const rowsToInsert = items.map((item) => ({
        audit_id: auditId,
        ...item,
      }));
      const { error: itemsErr } = await supabaseAdmin.from("audit_items").insert(rowsToInsert);
      if (itemsErr) {
        throw itemsErr;
      }
    }

    await supabaseAdmin
      .from("marketplace_connections")
      .update({ last_synced_at: new Date().toISOString() })
      .eq("id", conn.id);

    return new Response(
      JSON.stringify({
        auditId,
        sellerNickname: conn.seller_nickname || conn.seller_id,
        totalOrdersAnalyzed: normalizedOrders.length,
        totalDivergentOrders: items.length,
        totalRecoverable: summary.totalRecoverable,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("Erro ml-sync-audit:", err);
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : "Erro interno ao sincronizar vendas do Mercado Livre.",
      }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
