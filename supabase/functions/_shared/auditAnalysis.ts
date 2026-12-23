export type MarketplacePlatform = "mercadolivre" | "shopee" | "amazon";
export type DivergenceType = "frete" | "comissao" | "devolucao";

export interface NormalizedOrderRow {
  orderId: string;
  sku: string;
  status: string;
  quantity?: number;
  grossAmount: number;
  feeAmount: number;
  shippingAmount: number;
  netAmount: number;
  listingType?: "classico" | "premium" | "geral";
  buyerRegion?: "SE_SUL" | "NORTE_NE_CO" | "GERAL";
  returnReason?: string;
}

export interface DivergentItemPayload {
  row_rank: number;
  order_id: string;
  sku: string;
  error_type: DivergenceType;
  expected_amount: number;
  charged_amount: number;
  recoverable_amount: number;
  dispute_text: string;
}

function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function isSellerFaultReturn(reason: string | undefined): boolean {
  if (!reason) return false;
  const norm = normalizeText(reason);
  return /(defeit|avariad|avaria|quebrad|estragad|danificad|incomplet|faltou|faltand|trocad|errad|diferente|fals|nao funcionou|vendedor nao enviou|nao enviad|atraso no envio|atraso.*vendedor|fora do prazo|reclamacao procedente)/.test(
    norm
  );
}

function calculateMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function round2(num: number): number {
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Math.sign(num) * Number.EPSILON) * 100) / 100;
}

function toCents(num: number): number {
  return Math.round((Number.isFinite(num) ? num : 0) * 100);
}

function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

function formatBRL(val: number): string {
  return val.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function analyzeOrdersServerSide(
  orders: NormalizedOrderRow[],
  platform: MarketplacePlatform
): {
  items: DivergentItemPayload[];
  summary: {
    totalRecoverable: number;
    freteRecoverable: number;
    comissaoRecoverable: number;
    devolucaoRecoverable: number;
  };
} {
  const platformLabel =
    platform === "mercadolivre"
      ? "Mercado Livre"
      : platform === "shopee"
        ? "Shopee"
        : "Amazon";
  const rawDivergences: Omit<DivergentItemPayload, "row_rank">[] = [];

  const isCanceledOrReturned = (status: string) =>
    /(cancelad|devolvid|reembols|mediac|estorn|returned|cancelled|refund)/.test(status);

  const validOrders = orders.filter((o) => !isCanceledOrReturned(o.status));
  const returnedOrders = orders.filter((o) => isCanceledOrReturned(o.status));

  const isRealSku = (sku: string) =>
    Boolean(sku) && sku !== "SKU-GERAL" && sku !== "SKU-NAO-INFORMADO";

  const skuShippingMap = new Map<string, { orderId: string; val: number }[]>();
  const skuRegionShippingMap = new Map<string, { orderId: string; val: number }[]>();
  const skuFeeRateMap = new Map<string, { orderId: string; val: number }[]>();
  const skuListingFeeRateMap = new Map<string, { orderId: string; val: number }[]>();

  for (const order of validOrders) {
    if (!isRealSku(order.sku)) continue;
    const qty = Math.max(1, order.quantity ?? 1);
    if (order.shippingAmount > 0) {
      const unitShipping =
        qty === 1 ? order.shippingAmount : order.shippingAmount / (1 + (qty - 1) * 0.45);
      const list = skuShippingMap.get(order.sku) ?? [];
      list.push({ orderId: order.orderId, val: unitShipping });
      skuShippingMap.set(order.sku, list);

      if (order.buyerRegion && order.buyerRegion !== "GERAL") {
        const regKey = `${order.sku}__${order.buyerRegion}`;
        const regList = skuRegionShippingMap.get(regKey) ?? [];
        regList.push({ orderId: order.orderId, val: unitShipping });
        skuRegionShippingMap.set(regKey, regList);
      }
    }
    if (order.grossAmount > 0 && order.feeAmount > 0) {
      const rate = order.feeAmount / order.grossAmount;
      const rates = skuFeeRateMap.get(order.sku) ?? [];
      rates.push({ orderId: order.orderId, val: rate });
      skuFeeRateMap.set(order.sku, rates);

      if (order.listingType && order.listingType !== "geral") {
        const listingKey = `${order.sku}__${order.listingType}`;
        const listingRates = skuListingFeeRateMap.get(listingKey) ?? [];
        listingRates.push({ orderId: order.orderId, val: rate });
        skuListingFeeRateMap.set(listingKey, listingRates);
      }
    }
  }

  const getLeaveOneOutP35 = (
    entries: { orderId: string; val: number }[] | undefined,
    excludeOrderId: string
  ): number | undefined => {
    if (!entries || entries.length < 3) return undefined;
    const others = entries.filter((e) => e.orderId !== excludeOrderId).map((e) => e.val);
    if (others.length < 2) return undefined;
    const sorted = others.sort((a, b) => a - b);
    const p35Index = Math.floor(sorted.length * 0.35);
    return sorted[p35Index];
  };

  const getLeaveOneOutMedian = (
    entries: { orderId: string; val: number }[] | undefined,
    excludeOrderId: string
  ): number | undefined => {
    if (!entries || entries.length < 3) return undefined;
    const others = entries.filter((e) => e.orderId !== excludeOrderId).map((e) => e.val);
    if (others.length < 2) return undefined;
    return calculateMedian(others);
  };

  for (const order of validOrders) {
    const qty = Math.max(1, order.quantity ?? 1);
    const unitPrice = order.grossAmount > 0 ? order.grossAmount / qty : 0;

    if (order.shippingAmount > 0 && isRealSku(order.sku)) {
      const regionKey = `${order.sku}__${order.buyerRegion || "GERAL"}`;
      const regionalBase = getLeaveOneOutP35(skuRegionShippingMap.get(regionKey), order.orderId);
      const generalBase = getLeaveOneOutP35(skuShippingMap.get(order.sku), order.orderId);

      let baseUnitShipping: number | undefined;
      let thresholdRatio = 1.25;
      let minDiff = 4.0;

      if (regionalBase) {
        baseUnitShipping = regionalBase;
        thresholdRatio = 1.22;
        minDiff = 3.5;
      } else if (generalBase) {
        baseUnitShipping = generalBase;
        if (order.buyerRegion === "NORTE_NE_CO") {
          thresholdRatio = 1.45;
          minDiff = 8.0;
        } else {
          thresholdRatio = 1.28;
          minDiff = 5.0;
        }
      }

      if (baseUnitShipping) {
        const expectedShipping = round2(
          qty === 1 ? baseUnitShipping : baseUnitShipping * (1 + (qty - 1) * 0.45)
        );
        if (order.shippingAmount > expectedShipping * thresholdRatio) {
          const diff = fromCents(toCents(order.shippingAmount) - toCents(expectedShipping));
          if (diff >= minDiff) {
            rawDivergences.push({
              order_id: order.orderId,
              sku: order.sku,
              error_type: "frete",
              expected_amount: expectedShipping,
              charged_amount: round2(order.shippingAmount),
              recoverable_amount: diff,
              dispute_text: `Olá, solicito revisão da tarifa de envio cobrada no pedido #${order.orderId} (SKU: ${order.sku}, Qtd: ${qty}). O custo padrão de peso e cubagem deste anúncio no ${platformLabel} para ${qty} unidade(s) é de ${formatBRL(expectedShipping)}, porém foi descontado ${formatBRL(order.shippingAmount)} (cobrança a maior de ${formatBRL(diff)}). Peço a conferência da cubagem e o estorno da diferença.`,
            });
          }
        }
      }
    }

    if (order.grossAmount > 0 && order.feeAmount > 0) {
      const listingKey = `${order.sku}__${order.listingType || "geral"}`;
      const listingBaseRate = isRealSku(order.sku)
        ? getLeaveOneOutMedian(skuListingFeeRateMap.get(listingKey), order.orderId)
        : undefined;
      const generalBaseRate = isRealSku(order.sku)
        ? getLeaveOneOutMedian(skuFeeRateMap.get(order.sku), order.orderId)
        : undefined;
      const effectiveRate = order.feeAmount / order.grossAmount;
      const expectedRate = listingBaseRate ?? generalBaseRate;

      const isLikelyPremiumMismatch =
        platform === "mercadolivre" &&
        !order.listingType &&
        expectedRate !== undefined &&
        effectiveRate >= 0.16 &&
        effectiveRate <= 0.195 &&
        expectedRate <= 0.145;

      if (expectedRate && !isLikelyPremiumMismatch) {
        const expectedFee = round2(order.grossAmount * expectedRate);
        if (order.feeAmount > expectedFee * 1.12) {
          const diff = fromCents(toCents(order.feeAmount) - toCents(expectedFee));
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
      } else if (!expectedRate && (!isRealSku(order.sku) || (skuFeeRateMap.get(order.sku)?.length ?? 0) <= 2)) {
        let maxRegulatoryFee = 0;
        if (platform === "mercadolivre") {
          const fixedFee = unitPrice < 79 ? 6.75 * qty : 0;
          maxRegulatoryFee = round2(order.grossAmount * 0.195 + fixedFee);
        } else if (platform === "shopee") {
          let shopeeRate = 0.14;
          let shopeeFixed = 26.0;
          if (unitPrice < 80) {
            shopeeRate = 0.20;
            shopeeFixed = 4.5;
          } else if (unitPrice < 100) {
            shopeeFixed = 16.0;
          } else if (unitPrice < 200) {
            shopeeFixed = 20.0;
          }
          maxRegulatoryFee = round2(order.grossAmount * shopeeRate + shopeeFixed * qty);
        } else {
          maxRegulatoryFee = round2(order.grossAmount * 0.18 + 5.5 * qty);
        }

        if (maxRegulatoryFee > 0 && order.feeAmount > maxRegulatoryFee * 1.15) {
          const diff = fromCents(toCents(order.feeAmount) - toCents(maxRegulatoryFee));
          if (diff >= 4.0) {
            rawDivergences.push({
              order_id: order.orderId,
              sku: order.sku,
              error_type: "comissao",
              expected_amount: maxRegulatoryFee,
              charged_amount: round2(order.feeAmount),
              recoverable_amount: diff,
              dispute_text: `Olá, solicito revisão da tarifa de venda cobrada no pedido #${order.orderId} (SKU: ${order.sku}). O valor cobrado de ${formatBRL(order.feeAmount)} ultrapassa o teto máximo oficial do ${platformLabel} para esta categoria (${formatBRL(maxRegulatoryFee)}). Solicito o ajuste e estorno de ${formatBRL(diff)}.`,
            });
          }
        }
      }
    }
  }

  for (const order of returnedOrders) {
    if (isSellerFaultReturn(order.returnReason)) continue;
    if (order.netAmount < -2.0) {
      const loss = round2(Math.abs(order.netAmount));
      rawDivergences.push({
        order_id: order.orderId,
        sku: order.sku,
        error_type: "devolucao",
        expected_amount: 0,
        charged_amount: loss,
        recoverable_amount: loss,
        dispute_text: `Olá, o pedido #${order.orderId} (SKU: ${order.sku}) consta como cancelado ou devolvido sem culpa do vendedor, porém gerou um desconto líquido indevido de ${formatBRL(loss)} na minha conta (tarifa ou frete reverso não estornado). Solicito o reembolso integral deste lançamento.`,
      });
    }
  }

  rawDivergences.sort((a, b) => b.recoverable_amount - a.recoverable_amount);

  const rankedItems: DivergentItemPayload[] = rawDivergences.map((item, idx) => ({
    ...item,
    row_rank: idx + 1,
  }));

  const freteCents = rankedItems
    .filter((i) => i.error_type === "frete")
    .reduce((acc, i) => acc + toCents(i.recoverable_amount), 0);
  const comissaoCents = rankedItems
    .filter((i) => i.error_type === "comissao")
    .reduce((acc, i) => acc + toCents(i.recoverable_amount), 0);
  const devolucaoCents = rankedItems
    .filter((i) => i.error_type === "devolucao")
    .reduce((acc, i) => acc + toCents(i.recoverable_amount), 0);

  return {
    items: rankedItems,
    summary: {
      totalRecoverable: fromCents(freteCents + comissaoCents + devolucaoCents),
      freteRecoverable: fromCents(freteCents),
      comissaoRecoverable: fromCents(comissaoCents),
      devolucaoRecoverable: fromCents(devolucaoCents),
    },
  };
}
