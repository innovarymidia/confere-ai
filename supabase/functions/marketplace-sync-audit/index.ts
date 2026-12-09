import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

type SupportedPlatform = "mercadolivre" | "shopee" | "amazon";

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

const PLATFORM_LABELS: Record<SupportedPlatform, string> = {
  mercadolivre: "Mercado Livre",
  shopee: "Shopee",
  amazon: "Amazon",
};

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

function analyzeOrders(orders: NormalizedOrder[], platform: SupportedPlatform) {
  const platformLabel = PLATFORM_LABELS[platform];
  const isCanceledOrReturned = (s: string) => /(cancelad|devolvid|reembols|cancelled|returned|refund)/.test(s);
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
              dispute_text: `Olá, solicito revisão da tarifa de envio cobrada no pedido #${order.orderId} (SKU: ${order.sku}, Qtd: ${qty}). O custo padrão de peso e cubagem deste anúncio na ${platformLabel} para ${qty} unidade(s) é de ${formatBRL(expectedShipping)}, porém foi descontado ${formatBRL(order.shippingAmount)} (cobrança a maior de ${formatBRL(diff)}). Peço a conferência da cubagem e o estorno da diferença.`,
            });
          }
        }
      } else if (platform === "mercadolivre" && order.grossAmount > 0 && order.grossAmount < 79 && order.shippingAmount > 25.0) {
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
              dispute_text: `Olá, solicito revisão da tarifa de venda descontada no pedido #${order.orderId} (SKU: ${order.sku}). Para este anúncio, a tarifa aplicada historicamente é de ${formatBRL(expectedFee)}, mas foi cobrado ${formatBRL(order.feeAmount)} (diferença de ${formatBRL(diff)}). Favor verificar a alíquota aplicada na ${platformLabel} e estornar o valor excedente.`,
            });
          }
        }
      } else {
        let maxRegulatoryFee = 0;
        if (platform === "mercadolivre") {
          const fixedFee = order.grossAmount < 79 ? 6.75 * qty : 0;
          maxRegulatoryFee = round2(order.grossAmount * 0.195 + fixedFee);
        } else if (platform === "shopee") {
          let shopeeFixed = 26.0;
          if (order.grossAmount < 80) shopeeFixed = 4.5;
          else if (order.grossAmount < 100) shopeeFixed = 16.0;
          else if (order.grossAmount < 200) shopeeFixed = 20.0;
          maxRegulatoryFee = round2(order.grossAmount * 0.20 + shopeeFixed * qty);
        } else {
          // Amazon Brasil: teto de referência (~16% comissão + taxa fixa/DBA)
          maxRegulatoryFee = round2(order.grossAmount * 0.18 + 5.5 * qty);
        }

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
              dispute_text: `Olá, solicito revisão da tarifa de venda cobrada no pedido #${order.orderId} (SKU: ${order.sku}). O valor cobrado de ${formatBRL(order.feeAmount)} ultrapassa o teto máximo oficial da ${platformLabel} (${formatBRL(maxRegulatoryFee)}). Solicito o ajuste e estorno de ${formatBRL(diff)}.`,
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
        dispute_text: `Olá, o pedido #${order.orderId} (SKU: ${order.sku}) consta como cancelado ou devolvido na ${platformLabel}, porém gerou um desconto líquido indevido de ${formatBRL(loss)} na minha conta (tarifa ou frete reverso não estornado). Solicito o reembolso integral deste lançamento.`,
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

async function fetchMercadoLivreOrders(
  accessToken: string,
  sellerId: string,
  days: number
): Promise<NormalizedOrder[]> {
  const fromDate = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const rawOrders: Record<string, any>[] = [];

  for (let page = 0; page < 3; page++) {
    const offset = page * 50;
    const url = `https://api.mercadolibre.com/orders/search?seller=${encodeURIComponent(
      sellerId
    )}&order.date_created.from=${encodeURIComponent(fromDate)}&sort=date_desc&limit=50&offset=${offset}`;

    const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Falha ao consultar pedidos no Mercado Livre (HTTP ${res.status}): ${txt.slice(0, 120)}`);
    }

    const json = await res.json();
    const results = Array.isArray(json?.results) ? json.results : [];
    rawOrders.push(...results);
    if (results.length < 50) break;
  }

  const uniqueShippingIds = Array.from(
    new Set(
      rawOrders
        .map((o) => o?.shipping?.id)
        .filter((id): id is number | string => id !== null && id !== undefined)
        .map(String)
    )
  );

  const shippingMap = new Map<string, { sellerCost: number; region: "SE_SUL" | "NORTE_NE_CO" | "GERAL" }>();
  for (let i = 0; i < uniqueShippingIds.length; i += 8) {
    await Promise.all(
      uniqueShippingIds.slice(i, i + 8).map(async (shipId) => {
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
            if (Number.isFinite(senderCost) && senderCost > 0) sellerCost = senderCost;
          }
          let region: "SE_SUL" | "NORTE_NE_CO" | "GERAL" = "GERAL";
          if (detailRes.ok) {
            const detailJson = await detailRes.json().catch(() => ({}));
            region = mapStateToMacroRegion(detailJson?.receiver_address?.state?.id);
          }
          shippingMap.set(shipId, { sellerCost, region });
        } catch {
          // Ignora falha pontual
        }
      })
    );
  }

  return rawOrders.map((order) => {
    const firstItem = Array.isArray(order.order_items) ? order.order_items[0] : null;
    const qty = Math.max(1, Number(firstItem?.quantity ?? 1));
    const unitPrice = Number(firstItem?.unit_price ?? 0);
    const grossAmount = round2(unitPrice > 0 ? unitPrice * qty : Number(order.total_amount ?? 0));
    const feeAmount = round2(Math.max(0, Number(firstItem?.sale_fee ?? 0) * qty));
    const shipId = order?.shipping?.id ? String(order.shipping.id) : null;
    const shipInfo = shipId ? shippingMap.get(shipId) : undefined;
    const shippingAmount = round2(shipInfo?.sellerCost ?? 0);
    const isCancelled = String(order.status || "").toLowerCase() === "cancelled";

    return {
      orderId: String(order.id),
      sku: String(firstItem?.item?.seller_sku || firstItem?.item?.id || "SKU-ML"),
      status: isCancelled ? "cancelado" : "entregue",
      quantity: qty,
      grossAmount: isCancelled ? 0 : grossAmount,
      feeAmount,
      shippingAmount,
      netAmount: isCancelled ? round2(-(shippingAmount + feeAmount)) : round2(grossAmount - feeAmount - shippingAmount),
      listingType: mapMlListingType(firstItem?.listing_type_id),
      buyerRegion: shipInfo?.region ?? "GERAL",
    };
  });
}

async function fetchShopeeOrders(
  accessToken: string,
  shopId: string,
  days: number
): Promise<NormalizedOrder[]> {
  const partnerId = Number((Deno.env.get("SHOPEE_PARTNER_ID") ?? "").trim());
  const partnerKey = (Deno.env.get("SHOPEE_PARTNER_KEY") ?? "").trim();
  const shopeeEnv = (Deno.env.get("SHOPEE_ENV") ?? "production").trim().toLowerCase();
  const host =
    shopeeEnv === "sandbox"
      ? "https://partner.test-stable.shopeemobile.com"
      : "https://partner.shopeemobile.com";

  // Shopee limita get_order_list a janelas de até 15 dias por requisição
  const nowSec = Math.floor(Date.now() / 1000);
  const windowSec = 14 * 24 * 60 * 60;
  const startSec = nowSec - days * 24 * 60 * 60;
  const orderSns: string[] = [];

  for (let from = startSec; from < nowSec && orderSns.length < 120; from += windowSec) {
    const to = Math.min(nowSec, from + windowSec);
    const path = "/api/v2/order/get_order_list";
    const ts = Math.floor(Date.now() / 1000);
    const sign = await hmacSha256Hex(partnerKey, `${partnerId}${path}${ts}${accessToken}${shopId}`);
    const url = `${host}${path}?partner_id=${partnerId}&timestamp=${ts}&access_token=${encodeURIComponent(
      accessToken
    )}&shop_id=${shopId}&sign=${sign}&time_range_field=create_time&time_from=${from}&time_to=${to}&page_size=50`;

    const res = await fetch(url);
    if (!res.ok) continue;
    const json = await res.json().catch(() => ({}));
    const list = Array.isArray(json?.response?.order_list) ? json.response.order_list : [];
    for (const entry of list) {
      if (entry?.order_sn) orderSns.push(String(entry.order_sn));
    }
  }

  const uniqueSns = Array.from(new Set(orderSns)).slice(0, 100);
  const normalized: NormalizedOrder[] = [];

  for (let i = 0; i < uniqueSns.length; i += 6) {
    await Promise.all(
      uniqueSns.slice(i, i + 6).map(async (orderSn) => {
        try {
          const path = "/api/v2/payment/get_escrow_detail";
          const ts = Math.floor(Date.now() / 1000);
          const sign = await hmacSha256Hex(partnerKey, `${partnerId}${path}${ts}${accessToken}${shopId}`);
          const url = `${host}${path}?partner_id=${partnerId}&timestamp=${ts}&access_token=${encodeURIComponent(
            accessToken
          )}&shop_id=${shopId}&sign=${sign}&order_sn=${encodeURIComponent(orderSn)}`;

          const res = await fetch(url);
          if (!res.ok) return;
          const json = await res.json().catch(() => ({}));
          const resp = json?.response;
          const income = resp?.order_income;
          if (!income) return;

          const firstItem = Array.isArray(income.items) ? income.items[0] : null;
          const qty = Math.max(1, Number(firstItem?.quantity_purchased ?? 1));
          const grossAmount = round2(Math.abs(Number(income.cost_of_goods_sold ?? income.order_original_price ?? 0)));
          const commissionFee = Math.abs(Number(income.commission_fee ?? 0));
          const serviceFee = Math.abs(Number(income.service_fee ?? 0));
          const transactionFee = Math.abs(Number(income.seller_transaction_fee ?? 0));
          const feeAmount = round2(commissionFee + serviceFee + transactionFee);
          const shippingAmount = round2(
            Math.abs(Number(income.actual_shipping_fee ?? 0)) - Math.abs(Number(income.buyer_paid_shipping_fee ?? 0))
          );
          const sellerShipping = shippingAmount > 0 ? shippingAmount : 0;
          const returnRefund = Math.abs(Number(income.seller_return_refund ?? 0));
          const escrowAmount = round2(Number(income.escrow_amount ?? grossAmount - feeAmount - sellerShipping));

          normalized.push({
            orderId: orderSn,
            sku: String(firstItem?.model_sku || firstItem?.item_sku || firstItem?.item_id || "SKU-SHOPEE"),
            status: returnRefund > 0 ? "devolvido" : "concluido",
            quantity: qty,
            grossAmount: returnRefund > 0 ? 0 : grossAmount,
            feeAmount,
            shippingAmount: sellerShipping,
            netAmount: escrowAmount,
            listingType: "geral",
            buyerRegion: "GERAL",
          });
        } catch {
          // Ignora erro pontual de pedido
        }
      })
    );
  }

  return normalized;
}

async function fetchAmazonOrders(
  accessToken: string,
  days: number
): Promise<NormalizedOrder[]> {
  // Brasil pertence ao endpoint SP-API North America (NA)
  const amazonEnv = (Deno.env.get("AMAZON_ENV") ?? "production").trim().toLowerCase();
  const baseUrl =
    amazonEnv === "sandbox"
      ? "https://sandbox.sellingpartnerapi-na.amazon.com"
      : "https://sellingpartnerapi-na.amazon.com";

  const postedAfter = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const url = `${baseUrl}/finances/v0/financialEvents?PostedAfter=${encodeURIComponent(postedAfter)}&MaxResultsPerPage=100`;

  const res = await fetch(url, {
    headers: {
      "x-amz-access-token": accessToken,
      Accept: "application/json",
    },
  });

  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Falha ao consultar eventos financeiros na Amazon SP-API (HTTP ${res.status}): ${txt.slice(0, 120)}`);
  }

  const json = await res.json().catch(() => ({}));
  const events = json?.payload?.FinancialEvents ?? {};
  const shipments = Array.isArray(events.ShipmentEventList) ? events.ShipmentEventList : [];
  const refunds = Array.isArray(events.RefundEventList) ? events.RefundEventList : [];

  const normalized: NormalizedOrder[] = [];

  for (const ev of shipments) {
    const orderId = String(ev?.AmazonOrderId || "");
    if (!orderId) continue;
    const itemList = Array.isArray(ev?.ShipmentItemList) ? ev.ShipmentItemList : [];

    for (const item of itemList) {
      const sku = String(item?.SellerSKU || "SKU-AMAZON");
      const qty = Math.max(1, Number(item?.QuantityShipped ?? 1));
      const charges = Array.isArray(item?.ItemChargeList) ? item.ItemChargeList : [];
      const fees = Array.isArray(item?.ItemFeeList) ? item.ItemFeeList : [];

      let gross = 0;
      for (const ch of charges) {
        if (ch?.ChargeType === "Principal") {
          gross += Math.abs(Number(ch?.ChargeAmount?.CurrencyAmount ?? 0));
        }
      }

      let commissionFee = 0;
      let shippingFee = 0;
      for (const fee of fees) {
        const type = String(fee?.FeeType || "").toLowerCase();
        const val = Math.abs(Number(fee?.FeeAmount?.CurrencyAmount ?? 0));
        if (type.includes("fba") || type.includes("shipping") || type.includes("transportation") || type.includes("delivery")) {
          shippingFee += val;
        } else {
          commissionFee += val;
        }
      }

      normalized.push({
        orderId,
        sku,
        status: "entregue",
        quantity: qty,
        grossAmount: round2(gross),
        feeAmount: round2(commissionFee),
        shippingAmount: round2(shippingFee),
        netAmount: round2(gross - commissionFee - shippingFee),
        listingType: "geral",
        buyerRegion: "GERAL",
      });
    }
  }

  for (const ev of refunds) {
    const orderId = String(ev?.AmazonOrderId || "");
    if (!orderId) continue;
    const itemList = Array.isArray(ev?.ShipmentItemAdjustmentList) ? ev.ShipmentItemAdjustmentList : [];

    for (const item of itemList) {
      const sku = String(item?.SellerSKU || "SKU-AMAZON");
      const fees = Array.isArray(item?.ItemFeeAdjustmentList) ? item.ItemFeeAdjustmentList : [];
      let netFeeImpact = 0;
      for (const fee of fees) {
        netFeeImpact += Number(fee?.FeeAmount?.CurrencyAmount ?? 0);
      }

      normalized.push({
        orderId,
        sku,
        status: "devolvido",
        quantity: Math.max(1, Number(item?.QuantityShipped ?? 1)),
        grossAmount: 0,
        feeAmount: round2(Math.abs(netFeeImpact)),
        shippingAmount: 0,
        netAmount: round2(netFeeImpact),
        listingType: "geral",
        buyerRegion: "GERAL",
      });
    }
  }

  return normalized;
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return new Response(
        JSON.stringify({ error: "Faça login para sincronizar sua conta de marketplace." }),
        { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const token = authHeader.replace("Bearer ", "").trim();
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

    // 1. Busca conexão do usuário
    let connQuery = supabaseAdmin
      .from("marketplace_connections")
      .select("*")
      .eq("user_id", userId);

    if (connectionId) {
      connQuery = connQuery.eq("id", connectionId);
    } else {
      connQuery = connQuery.order("created_at", { ascending: false }).limit(1);
    }

    const { data: conn, error: connErr } = await connQuery.maybeSingle();
    if (connErr || !conn) {
      return new Response(
        JSON.stringify({ error: "Nenhuma conta de marketplace conectada." }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const platform = conn.platform as SupportedPlatform;
    let accessToken = String(conn.access_token);
    const expiresAtMs = new Date(conn.expires_at).getTime();

    // 2. Renovação automática do access_token conforme o marketplace
    if (expiresAtMs - Date.now() < 5 * 60 * 1000) {
      let newAccessToken = "";
      let newRefreshToken = String(conn.refresh_token);
      let newExpiresInSec = 3600;

      if (platform === "mercadolivre") {
        const clientId = (Deno.env.get("ML_CLIENT_ID") ?? "").trim();
        const clientSecret = (Deno.env.get("ML_CLIENT_SECRET") ?? "").trim();
        const res = await fetch("https://api.mercadolibre.com/oauth/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
          body: new URLSearchParams({
            grant_type: "refresh_token",
            client_id: clientId,
            client_secret: clientSecret,
            refresh_token: String(conn.refresh_token),
          }).toString(),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.access_token) {
          return new Response(
            JSON.stringify({ error: "Autorização do Mercado Livre expirou. Reconecte sua conta." }),
            { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        newAccessToken = String(json.access_token);
        newRefreshToken = String(json.refresh_token || conn.refresh_token);
        newExpiresInSec = Number(json.expires_in) || 21600;
      } else if (platform === "shopee") {
        const partnerId = Number((Deno.env.get("SHOPEE_PARTNER_ID") ?? "").trim());
        const partnerKey = (Deno.env.get("SHOPEE_PARTNER_KEY") ?? "").trim();
        const shopeeEnv = (Deno.env.get("SHOPEE_ENV") ?? "production").trim().toLowerCase();
        const host =
          shopeeEnv === "sandbox"
            ? "https://partner.test-stable.shopeemobile.com"
            : "https://partner.shopeemobile.com";
        const path = "/api/v2/auth/access_token/get";
        const ts = Math.floor(Date.now() / 1000);
        const sign = await hmacSha256Hex(partnerKey, `${partnerId}${path}${ts}`);

        const res = await fetch(`${host}${path}?partner_id=${partnerId}&timestamp=${ts}&sign=${sign}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            refresh_token: String(conn.refresh_token),
            partner_id: partnerId,
            shop_id: Number(conn.seller_id),
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.access_token) {
          return new Response(
            JSON.stringify({ error: "Autorização da Shopee expirou. Reconecte sua loja." }),
            { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        newAccessToken = String(json.access_token);
        newRefreshToken = String(json.refresh_token || conn.refresh_token);
        newExpiresInSec = Number(json.expire_in) || 14400;
      } else {
        const clientId = (Deno.env.get("AMAZON_CLIENT_ID") ?? "").trim();
        const clientSecret = (Deno.env.get("AMAZON_CLIENT_SECRET") ?? "").trim();
        const res = await fetch("https://api.amazon.com/auth/o2/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            grant_type: "refresh_token",
            refresh_token: String(conn.refresh_token),
            client_id: clientId,
            client_secret: clientSecret,
          }).toString(),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.access_token) {
          return new Response(
            JSON.stringify({ error: "Autorização da Amazon expirou. Reconecte sua conta." }),
            { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
        newAccessToken = String(json.access_token);
        newRefreshToken = String(json.refresh_token || conn.refresh_token);
        newExpiresInSec = Number(json.expires_in) || 3600;
      }

      accessToken = newAccessToken;
      await supabaseAdmin
        .from("marketplace_connections")
        .update({
          access_token: newAccessToken,
          refresh_token: newRefreshToken,
          expires_at: new Date(Date.now() + newExpiresInSec * 1000).toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("id", conn.id);
    }

    // 3. Coleta pedidos/eventos financeiros reais da API oficial
    let normalizedOrders: NormalizedOrder[] = [];
    if (platform === "mercadolivre") {
      normalizedOrders = await fetchMercadoLivreOrders(accessToken, String(conn.seller_id), days);
    } else if (platform === "shopee") {
      normalizedOrders = await fetchShopeeOrders(accessToken, String(conn.seller_id), days);
    } else {
      normalizedOrders = await fetchAmazonOrders(accessToken, days);
    }

    if (normalizedOrders.length === 0) {
      return new Response(
        JSON.stringify({
          error: `Nenhum pedido encontrado nos últimos ${days} dias na conta ${conn.seller_nickname || conn.seller_id}.`,
        }),
        { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 4. Analisa divergências e salva auditoria no Supabase
    const { items, summary } = analyzeOrders(normalizedOrders, platform);
    const blurredPreviewAmounts = items.slice(2).map((item) => item.recoverable_amount);
    const auditId = crypto.randomUUID();

    const { error: auditErr } = await supabaseAdmin.from("audits").insert({
      id: auditId,
      user_id: userId,
      platform,
      total_orders_analyzed: normalizedOrders.length,
      total_divergent_orders: items.length,
      total_recoverable: summary.totalRecoverable,
      frete_recoverable: summary.freteRecoverable,
      comissao_recoverable: summary.comissaoRecoverable,
      devolucao_recoverable: summary.devolucaoRecoverable,
      blurred_preview_amounts: blurredPreviewAmounts,
    });

    if (auditErr) throw auditErr;

    if (items.length > 0) {
      const rowsToInsert = items.map((item) => ({ audit_id: auditId, ...item }));
      const { error: itemsErr } = await supabaseAdmin.from("audit_items").insert(rowsToInsert);
      if (itemsErr) throw itemsErr;
    }

    await supabaseAdmin
      .from("marketplace_connections")
      .update({ last_synced_at: new Date().toISOString() })
      .eq("id", conn.id);

    return new Response(
      JSON.stringify({
        auditId,
        platform,
        sellerNickname: conn.seller_nickname || conn.seller_id,
        totalOrdersAnalyzed: normalizedOrders.length,
        totalDivergentOrders: items.length,
        totalRecoverable: summary.totalRecoverable,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("Erro marketplace-sync-audit:", err);
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : "Erro interno ao sincronizar vendas do marketplace.",
      }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
