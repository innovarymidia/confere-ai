export type ReplyPlatform = "mercadolivre" | "shopee" | "amazon";
export type ReplyErrorType = "frete" | "comissao" | "devolucao";

export interface DeterministicReplyParams {
  platform: ReplyPlatform;
  item: {
    order_id: string;
    sku: string;
    error_type: ReplyErrorType;
    expected_amount: number;
    charged_amount: number;
    recoverable_amount: number;
  };
  supportResponse: string;
}

const PLATFORM_LABELS: Record<ReplyPlatform, string> = {
  mercadolivre: "Mercado Livre",
  shopee: "Shopee",
  amazon: "Amazon",
};

function fmtBRL(value: number): string {
  return Number(value || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const REFUSAL_PATTERNS = {
  freightWeight:
    /\b(peso|cubad|dimens|medida|embalag|pacote|tabela|correios|transportadora|afericao|coleta)\b/,
  commissionRule:
    /\b(comiss|tarifa|categoria|percentual|aliquota|classico|premium|taxa fixa|taxa de venda|servico)\b/,
  returnPolicy:
    /\b(devolu|reembols|cancel|arrepend|comprador|reclama|reversa|avaria|mediacao)\b/,
  genericRejection:
    /\b(padrao|sistema|automatic|corret[oa]|procede|nao e possivel|politica|termos|encerrad|conforme tabela)\b/,
};

/**
 * Seleciona um template determinístico de réplica quando a resposta do suporte
 * corresponde a recusas padrão conhecidas. Retorna null para objeções atípicas
 * que realmente se beneficiam de geração via IA.
 */
export function matchDeterministicSupportReply(
  params: DeterministicReplyParams
): string | null {
  const normalized = normalizeText(params.supportResponse);
  if (normalized.length < 10) return null;

  const platformName = PLATFORM_LABELS[params.platform];
  const orderId = params.item.order_id.trim();
  const skuLabel = params.item.sku ? ` (SKU ${params.item.sku.trim()})` : "";
  const expected = fmtBRL(params.item.expected_amount);
  const charged = fmtBRL(params.item.charged_amount);
  const recoverable = fmtBRL(params.item.recoverable_amount);

  if (
    params.item.error_type === "frete" &&
    REFUSAL_PATTERNS.freightWeight.test(normalized)
  ) {
    return (
      `Obrigado pelo retorno, mas discordo da justificativa para o pedido #${orderId}${skuLabel}. ` +
      `O frete correto pela tabela vigente do ${platformName} para as dimensões reais cadastradas é ${expected}, ` +
      `porém houve cobrança de ${charged} (diferença de ${recoverable}).\n\n` +
      `Solicito a revisão manual da aferição de peso/cubagem junto ao setor de auditoria de envios ` +
      `e o estorno da diferença de ${recoverable}. Caso necessário, posso enviar fotos da embalagem na balança e com trena.`
    );
  }

  if (
    params.item.error_type === "comissao" &&
    REFUSAL_PATTERNS.commissionRule.test(normalized)
  ) {
    return (
      `Agradeço o retorno, porém os valores do pedido #${orderId}${skuLabel} continuam divergentes da categoria e modalidade contratadas. ` +
      `A tarifa esperada para esta venda é ${expected}, enquanto o sistema descontou ${charged}, gerando cobrança excedente de ${recoverable}.\n\n` +
      `Peço, por gentileza, que encaminhem este chamado para a equipe financeira/auditoria de tarifas do ${platformName} ` +
      `conferir o percentual aplicado e regularizar o estorno de ${recoverable}.`
    );
  }

  if (
    params.item.error_type === "devolucao" &&
    REFUSAL_PATTERNS.returnPolicy.test(normalized)
  ) {
    return (
      `Compreendo a política geral, mas no pedido #${orderId}${skuLabel} a devolução/cancelamento não decorreu de falha minha. ` +
      `Mesmo assim, foi retido o valor de ${charged} quando o custo esperado sob minha responsabilidade seria ${expected} (diferença de ${recoverable}).\n\n` +
      `Solicito o escalonamento para análise financeira manual do ${platformName}, pois não é devido repassar esse custo ao vendedor em casos sem culpa comprovada. ` +
      `Aguardo a regularização e o estorno de ${recoverable}.`
    );
  }

  if (REFUSAL_PATTERNS.genericRejection.test(normalized)) {
    return (
      `Agradeço a atenção, mas a resposta padrão não esclarece a divergência numérica identificada no pedido #${orderId}${skuLabel}. ` +
      `Conferindo o extrato do ${platformName}, o valor esperado era ${expected}, o valor cobrado foi ${charged} e resta uma diferença a estornar de ${recoverable}.\n\n` +
      `Solicito o escalonamento deste atendimento para a área de auditoria financeira conferir o lançamento manualmente e confirmar o reembolso de ${recoverable}.`
    );
  }

  return null;
}

const REPLY_CACHE_KEY = "confereai_ai_replies_v1";
const MAX_CACHED_REPLIES = 100;

export function buildReplyCacheKey(params: DeterministicReplyParams): string {
  const normResp = normalizeText(params.supportResponse).slice(0, 300);
  return `${params.platform}|${params.item.order_id}|${params.item.error_type}|${params.item.recoverable_amount}|${normResp}`;
}

export function getCachedSupportReply(cacheKey: string): string | null {
  try {
    const raw = localStorage.getItem(REPLY_CACHE_KEY);
    if (!raw) return null;
    const store = JSON.parse(raw) as Record<string, string>;
    return typeof store[cacheKey] === "string" ? store[cacheKey] : null;
  } catch {
    return null;
  }
}

export function setCachedSupportReply(cacheKey: string, reply: string): void {
  try {
    const raw = localStorage.getItem(REPLY_CACHE_KEY);
    const store = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    store[cacheKey] = reply;

    const keys = Object.keys(store);
    if (keys.length > MAX_CACHED_REPLIES) {
      for (const oldKey of keys.slice(0, keys.length - MAX_CACHED_REPLIES)) {
        delete store[oldKey];
      }
    }
    localStorage.setItem(REPLY_CACHE_KEY, JSON.stringify(store));
  } catch {
    // Ignora quota/storage indisponível
  }
}
