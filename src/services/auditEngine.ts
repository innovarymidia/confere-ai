import type { SupabaseClient } from "@supabase/supabase-js";
import { saveLocalAudit } from "../lib/localAuditStorage";
import {
  buildReplyCacheKey,
  getCachedSupportReply,
  matchDeterministicSupportReply,
  setCachedSupportReply,
} from "../lib/replyTemplates";
import { decodeWorkbookBuffer, type DecodedSheet } from "../workers/xlsxDecode";

export type MarketplacePlatform = "mercadolivre" | "shopee" | "amazon";
export type DivergenceType = "frete" | "comissao" | "devolucao";

export interface NormalizedOrderRow {
  orderId: string;
  sku: string;
  status: string;
  quantity?: number;      // Quantidade de unidades vendidas (default 1)
  grossAmount: number;    // Valor bruto da venda (positivo)
  feeAmount: number;      // Comissão + taxa fixa cobrada (valor absoluto positivo)
  shippingAmount: number; // Frete descontado do vendedor (valor absoluto positivo)
  netAmount: number;      // Valor líquido repassado
  listingType?: string;   // Tipo de anúncio ("classico", "premium", "geral")
  buyerRegion?: string;   // Região macro do comprador ("SE_SUL", "NORTE_NE_CO", "GERAL")
  returnReason?: string;  // Motivo da devolução ou cancelamento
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

export interface AuditExecutionResult {
  auditId: string;
  totalOrdersAnalyzed: number;
  totalDivergentOrders: number;
  totalRecoverable: number;
}

// Dicionário de aliases de colunas reais exportadas pelo Mercado Livre, Shopee, Amazon e ERPs (Bling, Tiny, Olist, UpSeller)
export const COLUMN_ALIASES: Record<MarketplacePlatform, Record<keyof NormalizedOrderRow, string[]>> = {
  mercadolivre: {
    orderId: ["n.º de venda", "numero da venda", "id da venda", "codigo da venda", "nº de venda", "operation_id", "order_id", "nº loja", "numero pedido loja", "pedido loja", "id loja", "pedido canal", "numero do pedido no canal", "num pedido", "id pedido plataforma", "order number"],
    sku: ["sku", "codigo universal", "mlb", "n.º de anuncio", "numero do anuncio", "titulo do anuncio", "anuncio", "codigo (sku)", "codigo sku", "cod. produto", "codigo do item", "sku do anuncio", "sku do vendedor", "sku variacao"],
    status: ["estado", "status", "situacao", "estado da venda", "status da venda", "situacao do pedido", "situacao na loja", "order status"],
    quantity: ["quantidade", "unidades", "qtd", "quantidade de produtos", "quantity", "qtde", "quant", "total de itens", "qtd. produtos", "qty"],
    grossAmount: ["receita por produtos (brl)", "valor do produto", "valor bruto", "receita por produtos", "valor total", "total produtos", "valor dos produtos", "valor venda", "preco total", "receita bruta"],
    feeAmount: ["tarifa de venda e impostos (brl)", "tarifa de venda", "custo de gestao", "comissao", "tarifas", "tarifa de venda e impostos", "comissao marketplace", "taxa marketplace", "desconto comissao", "tarifa marketplace", "taxa venda", "comissao do canal", "taxa plataforma", "valor comissao"],
    shippingAmount: ["tarifas de envio (brl)", "custo de envio", "frete", "envio por conta do vendedor", "tarifas de envio", "valor frete", "frete vendedor", "custo frete", "frete loja", "valor do frete", "envio vendedor", "despesa frete", "tarifa frete"],
    netAmount: ["total (brl)", "valor liquido", "recebido", "repasse liquido", "total líquido", "total liquido", "valor a receber", "repasse", "saldo liquido", "liquido pedido", "valor repassado", "net amount", "recebimento liquido"],
    listingType: ["tipo de anuncio", "tipo de publicacao", "tipo de publicacion", "modalidade", "tipo de publicacao (brl)", "listing_type", "modalidade envio", "tipo envio", "logistica", "canal"],
    buyerRegion: ["estado do comprador", "estado de envio", "uf do comprador", "uf de destino", "uf", "cidade do comprador", "destino", "regiao", "uf entrega", "estado entrega", "uf cliente", "estado cliente"],
    returnReason: ["motivo da devolucao", "motivo da reclamacao", "motivo do cancelamento", "tipo de cancelamento", "responsabilidade", "substatus", "justificativa", "ocorrencia", "causa devolucao"],
  },
  shopee: {
    orderId: ["id do pedido", "nº do pedido", "numero do pedido", "order id", "nº loja", "numero pedido loja", "pedido loja", "id loja", "pedido canal", "numero do pedido no canal", "num pedido", "id pedido plataforma", "order number"],
    sku: ["numero de referencia sku", "sku principal", "sku", "codigo do produto", "nome do produto", "referencia sku", "codigo (sku)", "codigo sku", "cod. produto", "codigo do item", "sku do vendedor", "sku variacao"],
    status: ["status do pedido", "status", "status da devolucao / reembolso", "situacao", "situacao do pedido", "situacao na loja", "order status"],
    quantity: ["quantidade", "qtd", "unidades", "quantity", "quantidade do produto", "qtde", "quant", "total de itens", "qtd. produtos", "qty"],
    grossAmount: ["preco original", "subtotal do produto", "valor total do pedido", "preco acordado", "subtotal", "valor total", "total produtos", "valor dos produtos", "valor venda", "preco total", "valor bruto"],
    feeAmount: ["taxa de comissao", "taxa de servico", "taxa de transacao", "total de taxas", "taxas", "comissao marketplace", "taxa marketplace", "desconto comissao", "tarifa marketplace", "taxa venda", "comissao do canal", "taxa plataforma", "valor comissao"],
    shippingAmount: ["taxa de envio paga pelo vendedor", "desconto de frete do vendedor", "taxa de envio", "frete reverso", "frete", "valor frete", "frete vendedor", "custo frete", "frete loja", "valor do frete", "envio vendedor", "despesa frete", "tarifa frete"],
    netAmount: ["valor total liberado", "renda do pedido", "valor liquido", "total liberado", "renda líquida", "total liquido", "valor a receber", "repasse", "saldo liquido", "liquido pedido", "valor repassado", "net amount", "recebimento liquido"],
    listingType: ["tipo de anuncio", "modalidade", "tipo de servico", "modalidade envio", "tipo envio", "logistica", "canal"],
    buyerRegion: ["estado de envio", "uf de envio", "estado do destinatario", "uf", "cidade", "regiao", "uf entrega", "estado entrega", "uf cliente", "estado cliente"],
    returnReason: ["motivo do reembolso", "motivo da devolucao / reembolso", "motivo do cancelamento", "motivo da devolucao", "razao", "justificativa", "ocorrencia", "causa devolucao"],
  },
  amazon: {
    orderId: ["id do pedido", "numero do pedido", "order id", "amazon order id", "nº loja", "numero pedido loja", "pedido loja", "id loja", "pedido canal", "numero do pedido no canal", "num pedido", "order number"],
    sku: ["sku", "seller sku", "seller-sku", "codigo do produto", "asin", "descricao", "description", "codigo (sku)", "codigo sku", "cod. produto", "codigo do item", "sku do vendedor"],
    status: ["tipo", "type", "status", "status do pedido", "situacao", "situacao do pedido", "situacao na loja", "order status"],
    quantity: ["quantidade", "quantity", "qtd", "unidades", "qtde", "quant", "total de itens", "qty"],
    grossAmount: ["vendas de produtos", "product sales", "receita do produto", "preco do produto", "valor bruto", "principal", "valor total", "total produtos", "valor dos produtos", "valor venda", "preco total"],
    feeAmount: ["tarifas de venda", "selling fees", "tarifa de indicacao", "comissao", "tarifas amazon", "taxas", "comissao marketplace", "taxa marketplace", "desconto comissao", "tarifa marketplace", "taxa venda", "taxa plataforma"],
    shippingAmount: ["tarifas do fba", "fba fees", "tarifas de envio", "tarifa dba", "frete", "envio", "valor frete", "frete vendedor", "custo frete", "frete loja", "valor do frete", "despesa frete"],
    netAmount: ["total", "total (brl)", "valor liquido", "repasse liquido", "net proceeds", "total liquido", "valor a receber", "repasse", "saldo liquido", "liquido pedido", "valor repassado", "net amount"],
    listingType: ["atendimento", "fulfillment", "modalidade", "canal", "modalidade envio", "logistica"],
    buyerRegion: ["estado do pedido", "order state", "uf", "regiao", "uf entrega", "estado entrega", "uf cliente", "estado cliente"],
    returnReason: ["motivo do reembolso", "motivo da devolucao", "reason", "observacao", "justificativa", "ocorrencia", "causa devolucao"],
  },
};

/**
 * Converte strings monetárias brasileiras ("-R$ 1.234,56", "(44,90)", "16,79-", "−16,79", "119,90", "119.90") ou números Excel para float seguro
 */
export function parseBRL(raw: unknown): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : 0;
  }
  if (!raw) return 0;

  let str = String(raw).trim();
  // Normaliza sinais negativos Unicode (−, –, —) e remove prefixo de moeda e espaços
  str = str.replace(/[−–—]/g, "-").replace(/R\$/gi, "").replace(/\s+/g, "");
  const hasTrailingMinus = str.endsWith("-") && str.length > 1;
  const isNegative = str.startsWith("-") || hasTrailingMinus || (str.startsWith("(") && str.endsWith(")"));

  // Remove parênteses e sinal negativo à direita
  str = str.replace(/[()]/g, "").replace(/-$/g, "");

  if (str.includes(",") && str.includes(".")) {
    if (str.lastIndexOf(",") > str.lastIndexOf(".")) {
      // 1.234,56 -> 1234.56
      str = str.replace(/\./g, "").replace(",", ".");
    } else {
      // 1,234.56 -> 1234.56
      str = str.replace(/,/g, "");
    }
  } else if (str.includes(",")) {
    if (/^-?\d{1,3}(,\d{3})+$/.test(str)) {
      // 1,234 (separador de milhar en-US sem decimais) -> 1234
      str = str.replace(/,/g, "");
    } else {
      // 119,90 -> 119.90
      str = str.replace(",", ".");
    }
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(str)) {
    // 1.200 ou 1.234.567 (separador de milhar PT-BR sem decimais) -> 1200
    str = str.replace(/\./g, "");
  }

  const parsed = parseFloat(str);
  if (!Number.isFinite(parsed)) return 0;
  return isNegative ? -Math.abs(parsed) : parsed;
}

/**
 * Normaliza texto de cabeçalho (minúsculo, sem acentos e sem espaços duplos)
 */
export function normalizeHeader(text: unknown): string {
  return String(text ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Encontra a linha exata onde começa a tabela (ignora cabeçalhos institucionais no topo do CSV/XLSX)
 */
export function detectHeaderRowIndex(matrix: unknown[][], platform: MarketplacePlatform): number {
  const aliases = COLUMN_ALIASES[platform];
  const orderAliases = aliases.orderId.map(normalizeHeader);
  const allFieldAliasGroups = Object.values(aliases).map((list) => list.map(normalizeHeader));

  for (let i = 0; i < Math.min(matrix.length, 25); i++) {
    const row = matrix[i] || [];
    const normalizedCells = row.map(normalizeHeader).filter(Boolean);
    if (normalizedCells.length < 2) continue;

    const hasOrderCol = normalizedCells.some((cell) =>
      orderAliases.some((alias) => cell === alias || (alias.length >= 6 && cell.includes(alias)))
    );

    if (hasOrderCol) {
      // Conta quantos campos distintos da plataforma aparecem nesta linha (evita linha de título isolada)
      let matchedFields = 0;
      for (const group of allFieldAliasGroups) {
        const hit = normalizedCells.some((cell) =>
          group.some((alias) => cell === alias || (alias.length >= 6 && cell.includes(alias)))
        );
        if (hit) matchedFields++;
      }
      if (matchedFields >= 2) return i;
    }
  }

  // Fallback estrutural: localiza a primeira linha com formato de tabela (>= 3 colunas não vazias)
  for (let i = 0; i < Math.min(matrix.length - 1, 20); i++) {
    const row = matrix[i] || [];
    const nextRow = matrix[i + 1] || [];
    const nonEmpties = row.filter((c) => c !== "" && c !== null && c !== undefined).length;
    const nextNonEmpties = nextRow.filter((c) => c !== "" && c !== null && c !== undefined).length;
    if (nonEmpties >= 3 && nextNonEmpties >= 3) {
      return i;
    }
  }

  return 0;
}

/**
 * Mapeia os índices das colunas com base nos aliases da plataforma (2 passadas: exato primeiro, depois parcial)
 */
export function mapColumnIndices(
  headerRow: unknown[],
  platform: MarketplacePlatform
): Record<keyof NormalizedOrderRow, number> {
  const normalizedHeaders = headerRow.map(normalizeHeader);
  const aliases = COLUMN_ALIASES[platform];
  const fields: (keyof NormalizedOrderRow)[] = [
    "orderId",
    "sku",
    "status",
    "quantity",
    "grossAmount",
    "feeAmount",
    "shippingAmount",
    "netAmount",
    "listingType",
    "buyerRegion",
    "returnReason",
  ];

  const usedIndices = new Set<number>();
  const result = Object.fromEntries(fields.map((f) => [f, -1])) as Record<keyof NormalizedOrderRow, number>;

  // Passada 1: match exato em todos os campos primeiro
  for (const field of fields) {
    for (const candidate of aliases[field]) {
      const normCandidate = normalizeHeader(candidate);
      const exact = normalizedHeaders.findIndex((h, idx) => !usedIndices.has(idx) && h === normCandidate);
      if (exact !== -1) {
        usedIndices.add(exact);
        result[field] = exact;
        break;
      }
    }
  }

  // Passada 2: match parcial apenas para campos não resolvidos e aliases específicos (>= 5 chars)
  for (const field of fields) {
    if (result[field] !== -1) continue;
    for (const candidate of aliases[field]) {
      const normCandidate = normalizeHeader(candidate);
      if (normCandidate.length < 5) continue;
      const partial = normalizedHeaders.findIndex((h, idx) => !usedIndices.has(idx) && h.includes(normCandidate));
      if (partial !== -1) {
        usedIndices.add(partial);
        result[field] = partial;
        break;
      }
    }
  }

  return result;
}

/**
 * Localiza múltiplas colunas de taxa separadas no relatório real da Shopee
 * (Taxa de comissão + Taxa de serviço + Taxa de transação), evitando dupla contagem
 * quando existir uma coluna agregada ("total de taxas").
 */
export function findShopeeFeeColumnIndices(headerRow: unknown[]): number[] {
  const normalizedHeaders = headerRow.map(normalizeHeader);

  const combinedIdx = normalizedHeaders.findIndex(
    (h) => h === "total de taxas" || h.includes("total de taxas")
  );
  if (combinedIdx !== -1) {
    return [combinedIdx];
  }

  const componentAliases = ["taxa de comissao", "taxa de servico", "taxa de transacao"];
  const found: number[] = [];

  for (const alias of componentAliases) {
    const idx = normalizedHeaders.findIndex(
      (h, col) => !found.includes(col) && (h === alias || h.includes(alias))
    );
    if (idx !== -1) {
      found.push(idx);
    }
  }

  return found;
}

/**
 * Normaliza estados ou cidades para macro-regioes de frete no Brasil
 */
export function normalizeMacroRegion(raw: unknown): "SE_SUL" | "NORTE_NE_CO" | "GERAL" {
  if (!raw) return "GERAL";
  const str = String(raw).toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  // Testa Norte/Nordeste/Centro-Oeste primeiro para evitar falso match de "MATO GROSSO DO SUL" na palavra "SUL"
  if (/\b(BA|PE|CE|MA|PA|AM|MT|MS|GO|DF|RN|PB|AL|SE|PI|TO|RO|AC|AP|RR|BAHIA|PERNAMBUCO|CEARA|MARANHAO|PARA|AMAZONAS|MATO GROSSO DO SUL|MATO GROSSO|GOIAS|DISTRITO FEDERAL|RIO GRANDE DO NORTE|PARAIBA|ALAGOAS|SERGIPE|PIAUI|TOCANTINS|RONDONIA|ACRE|AMAPA|RORAIMA|NORTE|NORDESTE|CENTRO-OESTE)\b/.test(str)) {
    return "NORTE_NE_CO";
  }
  if (/\b(SP|RJ|MG|ES|PR|SC|RS|SAO PAULO|RIO DE JANEIRO|MINAS GERAIS|ESPIRITO SANTO|PARANA|SANTA CATARINA|RIO GRANDE DO SUL|SUDESTE|SUL)\b/.test(str)) {
    return "SE_SUL";
  }
  return "GERAL";
}

/**
 * Normaliza modalidade de anuncio para evitar comparacao incorreta de taxas
 */
export function normalizeListingType(raw: unknown): "classico" | "premium" | "geral" {
  if (!raw) return "geral";
  const str = String(raw).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  if (/premium|gold pro|sem juros|parcelamento|destaque/.test(str)) return "premium";
  if (/classico|classica|gold|sem parcelamento|padrao/.test(str)) return "classico";
  return "geral";
}

/**
 * Identifica se a devolucao foi motivada por falha/defeito atribuivel ao vendedor
 */
export function isSellerFaultReturn(reason: unknown): boolean {
  if (!reason) return false;
  const str = String(reason).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return /(defeit|avariad|avaria|quebrad|estragad|danificad|incomplet|faltou|faltand|trocad|errad|diferente|fals|nao funcionou|vendedor nao enviou|nao enviad|atraso no envio|atraso.*vendedor|fora do prazo|reclamacao procedente)/.test(str);
}

/**
 * Inspeciona o conteudo das celulas e aplica conciliacao matematica (Bruto - Tarifa - Frete = Liquido)
 * para identificar colunas mesmo quando os titulos forem desconhecidos, genericos ou em outro idioma.
 */
export function inferColumnsByContent(
  matrix: unknown[][],
  headerIdx: number,
  existingCols: Record<keyof NormalizedOrderRow, number>
): Record<keyof NormalizedOrderRow, number> {
  const result = { ...existingCols };
  const sampleRows = matrix
    .slice(headerIdx + 1, headerIdx + 45)
    .filter((r) => Array.isArray(r) && r.length > 0 && r.some((c) => c !== "" && c !== null));

  if (sampleRows.length === 0) return result;

  const numColumns = Math.max(...sampleRows.map((r) => r.length));
  if (numColumns <= 0) return result;

  // 1. Detecta ID do Pedido pelo formato e unicidade
  if (result.orderId === -1) {
    let bestCol = -1;
    let highestScore = 0;

    for (let c = 0; c < numColumns; c++) {
      if (Object.values(result).includes(c)) continue;
      const values = sampleRows.map((r) => String(r[c] ?? "").trim()).filter(Boolean);
      if (values.length < Math.min(3, sampleRows.length)) continue;

      const uniqueCount = new Set(values).size;
      const uniquenessRatio = uniqueCount / values.length;

      // Padrão de Order ID: 7 a 20 digitos ou alfanumerico com alta cardinalidade
      const matchesPatternCount = values.filter((v) =>
        /^\d{7,20}$/.test(v) || /^[A-Z0-9_-]{7,25}$/i.test(v)
      ).length;
      const patternRatio = matchesPatternCount / values.length;

      const hasCurrencyOrComma = values.some((v) => v.includes("R$") || /,\d{2}$/.test(v));

      if (!hasCurrencyOrComma && uniquenessRatio >= 0.75 && patternRatio >= 0.7) {
        const score = uniquenessRatio * 2 + patternRatio;
        if (score > highestScore) {
          highestScore = score;
          bestCol = c;
        }
      }
    }

    if (bestCol !== -1) {
      result.orderId = bestCol;
    }
  }

  // 2. Detecta Status pelos termos de situacao da venda
  if (result.status === -1) {
    for (let c = 0; c < numColumns; c++) {
      if (Object.values(result).includes(c)) continue;
      const values = sampleRows.map((r) => normalizeHeader(r[c])).filter(Boolean);
      if (values.length === 0) continue;

      const statusMatches = values.filter((v) =>
        /(entregue|concluido|cancelad|devolvid|reembols|mediac|enviado|caminho|pendente|transit|delivered|completed|cancelled|returned)/.test(v)
      ).length;

      if (statusMatches / values.length >= 0.4) {
        result.status = c;
        break;
      }
    }
  }

  // 3. Detecta UF e Regiao de Destino por siglas de estados brasileiros
  if (result.buyerRegion === -1) {
    const UF_REGEX = /\b(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)\b/;
    for (let c = 0; c < numColumns; c++) {
      if (Object.values(result).includes(c)) continue;
      const values = sampleRows.map((r) => String(r[c] ?? "").toUpperCase().trim()).filter(Boolean);
      if (values.length === 0) continue;

      const ufMatches = values.filter((v) => UF_REGEX.test(v) && v.length <= 4).length;
      if (ufMatches / values.length >= 0.4) {
        result.buyerRegion = c;
        break;
      }
    }
  }

  // 4. Detecta Quantidade por inteiros pequenos (1..30)
  if (result.quantity === -1) {
    for (let c = 0; c < numColumns; c++) {
      if (Object.values(result).includes(c)) continue;
      const values = sampleRows.map((r) => r[c]);
      let intCount = 0;
      let validCount = 0;

      for (const val of values) {
        if (val === "" || val === null || val === undefined) continue;
        validCount++;
        const num = Number(val);
        if (Number.isInteger(num) && num >= 1 && num <= 30) {
          intCount++;
        }
      }

      if (validCount >= 3 && intCount / validCount >= 0.8) {
        result.quantity = c;
        break;
      }
    }
  }

  // 5. Detecta SKU por texto de identificacao de produto
  if (result.sku === -1) {
    for (let c = 0; c < numColumns; c++) {
      if (Object.values(result).includes(c)) continue;
      const values = sampleRows.map((r) => String(r[c] ?? "").trim()).filter(Boolean);
      if (values.length === 0) continue;

      const isTextAndNotNum = values.every((v) => v.length >= 2 && v.length <= 60 && isNaN(Number(v)));
      if (isTextAndNotNum) {
        result.sku = c;
        break;
      }
    }
  }

  // 6. Conciliacao Matematica de Colunas Monetarias: Bruto - Tarifa - Frete = Liquido
  const isMissingMoney =
    result.grossAmount === -1 ||
    result.netAmount === -1 ||
    result.feeAmount === -1 ||
    result.shippingAmount === -1;

  if (isMissingMoney) {
    const moneyCols: number[] = [];
    for (let c = 0; c < numColumns; c++) {
      if (c === result.orderId || c === result.status || c === result.sku || c === result.quantity || c === result.buyerRegion) {
        continue;
      }
      let validMoneyCount = 0;
      for (const row of sampleRows) {
        const val = row[c];
        if (val !== "" && val !== null && val !== undefined) {
          const num = parseBRL(val);
          if (Number.isFinite(num) && num !== 0) {
            validMoneyCount++;
          }
        }
      }
      if (validMoneyCount >= Math.min(2, Math.floor(sampleRows.length * 0.35))) {
        moneyCols.push(c);
      }
    }

    // Pré-processa valores numéricos uma única vez e limita a 12 colunas candidatas para evitar O(N^4) pesado
    const cappedMoneyCols = moneyCols.slice(0, 12);
    const parsedMatrix = new Map<number, number[]>();
    for (const c of cappedMoneyCols) {
      parsedMatrix.set(c, sampleRows.map((row) => parseBRL(row[c])));
    }

    // Caso A: 4 colunas monetarias (Gross, Fee, Shipping, Net) onde Gross - Fee - Shipping = Net
    let best4Match: { gross: number; fee: number; ship: number; net: number; hits: number } | null = null;
    const minHitsRequired = Math.min(2, Math.floor(sampleRows.length * 0.4));

    if (cappedMoneyCols.length >= 4) {
      for (const g of cappedMoneyCols) {
        if (result.grossAmount !== -1 && g !== result.grossAmount) continue;
        const gVals = parsedMatrix.get(g)!;
        for (const f of cappedMoneyCols) {
          if (f === g) continue;
          if (result.feeAmount !== -1 && f !== result.feeAmount) continue;
          const fVals = parsedMatrix.get(f)!;
          for (const s of cappedMoneyCols) {
            if (s === g || s === f) continue;
            if (result.shippingAmount !== -1 && s !== result.shippingAmount) continue;
            const sVals = parsedMatrix.get(s)!;
            for (const n of cappedMoneyCols) {
              if (n === g || n === f || n === s) continue;
              if (result.netAmount !== -1 && n !== result.netAmount) continue;
              const nVals = parsedMatrix.get(n)!;

              let hits = 0;
              for (let r = 0; r < sampleRows.length; r++) {
                const grossVal = Math.abs(gVals[r]);
                if (grossVal > 0) {
                  const expectedNet = grossVal - Math.abs(fVals[r]) - Math.abs(sVals[r]);
                  if (Math.abs(expectedNet - nVals[r]) < 0.25) {
                    hits++;
                  }
                }
              }

              if (hits >= minHitsRequired) {
                if (!best4Match || hits > best4Match.hits) {
                  best4Match = { gross: g, fee: f, ship: s, net: n, hits };
                }
              }
            }
          }
        }
      }
    }

    if (best4Match) {
      if (result.grossAmount === -1) result.grossAmount = best4Match.gross;
      if (result.feeAmount === -1) result.feeAmount = best4Match.fee;
      if (result.shippingAmount === -1) result.shippingAmount = best4Match.ship;
      if (result.netAmount === -1) result.netAmount = best4Match.net;
    } else if (cappedMoneyCols.length >= 3) {
      // Caso B: 3 colunas monetarias (Gross, Fee, Net) onde Gross - Fee = Net
      let best3Match: { gross: number; fee: number; net: number; hits: number } | null = null;

      for (const g of cappedMoneyCols) {
        if (result.grossAmount !== -1 && g !== result.grossAmount) continue;
        const gVals = parsedMatrix.get(g)!;
        for (const f of cappedMoneyCols) {
          if (f === g) continue;
          if (result.feeAmount !== -1 && f !== result.feeAmount) continue;
          const fVals = parsedMatrix.get(f)!;
          for (const n of cappedMoneyCols) {
            if (n === g || n === f) continue;
            if (result.netAmount !== -1 && n !== result.netAmount) continue;
            const nVals = parsedMatrix.get(n)!;

            let hits = 0;
            for (let r = 0; r < sampleRows.length; r++) {
              const grossVal = Math.abs(gVals[r]);
              if (grossVal > 0) {
                const expectedNet = grossVal - Math.abs(fVals[r]);
                if (Math.abs(expectedNet - nVals[r]) < 0.25) {
                  hits++;
                }
              }
            }

            if (hits >= minHitsRequired) {
              if (!best3Match || hits > best3Match.hits) {
                best3Match = { gross: g, fee: f, net: n, hits };
              }
            }
          }
        }
      }

      if (best3Match) {
        if (result.grossAmount === -1) result.grossAmount = best3Match.gross;
        if (result.feeAmount === -1) result.feeAmount = best3Match.fee;
        if (result.netAmount === -1) result.netAmount = best3Match.net;
      }
    }
  }

  return result;
}

/**
 * Calcula a mediana de um array numérico (robusta contra outliers)
 */
export function calculateMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function round2(num: number): number {
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Math.sign(num) * Number.EPSILON) * 100) / 100;
}

function toCents(num: number): number {
  return Math.round((Number.isFinite(num) ? num : 0) * 100);
}

function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

export function formatBRL(val: number): string {
  return val.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/**
 * Anonimiza uma célula de amostra antes de eventual envio ao fallback de IA (LGPD)
 */
export function anonymizeSampleCell(raw: unknown): string {
  const str = String(raw ?? "").trim();
  if (!str) return "";
  return str
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "[EMAIL]")
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, "[CPF]")
    .replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, "[CNPJ]")
    .replace(/\b\d{5}-\d{3}\b/g, "[CEP]")
    .replace(/(?:\+?55\s?)?(?:\(?\d{2}\)?\s?)(?:9\d{4}|\d{4})-?\d{4}\b/g, "[TELEFONE]")
    .replace(/\b(?:rua|av\.?|avenida|alameda|travessa|estrada|rodovia)\s+[^,;]+/gi, "[ENDERECO]")
    .slice(0, 40);
}

const COL_MAP_CACHE_KEY = "confereai_col_map_cache_v1";
const MAX_CACHED_COL_MAPS = 50;

function computeLocalHeaderKey(platform: MarketplacePlatform, headers: string[]): string {
  return `${platform}|${headers.map(normalizeHeader).join("|")}`;
}

function getLocalColumnMapping(cacheKey: string): Record<string, number> | null {
  try {
    const raw = localStorage.getItem(COL_MAP_CACHE_KEY);
    if (!raw) return null;
    const store = JSON.parse(raw) as Record<string, Record<string, number>>;
    return store[cacheKey] ?? null;
  } catch {
    return null;
  }
}

function setLocalColumnMapping(cacheKey: string, mapping: Record<string, number>): void {
  try {
    const raw = localStorage.getItem(COL_MAP_CACHE_KEY);
    const store = raw ? (JSON.parse(raw) as Record<string, Record<string, number>>) : {};
    store[cacheKey] = mapping;
    const keys = Object.keys(store);
    if (keys.length > MAX_CACHED_COL_MAPS) {
      for (const oldKey of keys.slice(0, keys.length - MAX_CACHED_COL_MAPS)) {
        delete store[oldKey];
      }
    }
    localStorage.setItem(COL_MAP_CACHE_KEY, JSON.stringify(store));
  } catch {
    // Ignora quota/storage indisponível
  }
}

function mergeAiColumnMapping(
  existingCols: Record<keyof NormalizedOrderRow, number>,
  rawMapping: Record<string, number>,
  headerCount: number
): Record<keyof NormalizedOrderRow, number> {
  const merged = { ...existingCols };
  const used = new Set<number>(Object.values(merged).filter((v) => v !== -1));
  const keys = Object.keys(merged) as (keyof NormalizedOrderRow)[];

  for (const k of keys) {
    if (merged[k] === -1) {
      const aiIdx = Number(rawMapping[k]);
      if (Number.isInteger(aiIdx) && aiIdx >= 0 && aiIdx < headerCount && !used.has(aiIdx)) {
        merged[k] = aiIdx;
        used.add(aiIdx);
      }
    }
  }

  return merged;
}

/**
 * Fallback opcional via Edge Function `ai-assistant` para mapear colunas de planilhas desconhecidas.
 * Usa cache local por assinatura de cabeçalho antes de chamar o servidor (e cache global no Postgres).
 * Envia APENAS cabeçalhos e 3 linhas de amostra anonimizadas. Falha graciosamente se a IA não estiver configurada.
 */
async function mapColumnsWithAiFallback(
  headerRow: unknown[],
  matrix: unknown[][],
  headerIdx: number,
  platform: MarketplacePlatform,
  existingCols: Record<keyof NormalizedOrderRow, number>,
  supabase: SupabaseClient
): Promise<Record<keyof NormalizedOrderRow, number>> {
  try {
    const headers = headerRow.slice(0, 60).map((h) => String(h ?? "").trim().slice(0, 50));
    const cacheKey = computeLocalHeaderKey(platform, headers);
    const cachedMapping = getLocalColumnMapping(cacheKey);
    if (cachedMapping) {
      return mergeAiColumnMapping(existingCols, cachedMapping, headers.length);
    }

    const sampleRows = matrix
      .slice(headerIdx + 1, headerIdx + 4)
      .filter((r) => Array.isArray(r) && r.some((c) => c !== "" && c !== null && c !== undefined))
      .map((row) => row.slice(0, 60).map(anonymizeSampleCell));

    const { data, error } = await supabase.functions.invoke("ai-assistant", {
      body: {
        action: "map_columns",
        platform,
        headers,
        sampleRows,
      },
    });

    if (error || !data?.mapping) {
      return existingCols;
    }

    const mappingObj = data.mapping as Record<string, number>;
    setLocalColumnMapping(cacheKey, mappingObj);
    return mergeAiColumnMapping(existingCols, mappingObj, headers.length);
  } catch {
    return existingCols;
  }
}

/**
 * Gera uma réplica técnica quando o suporte do marketplace recusa o estorno (exclusivo Pro).
 * Prioriza cache local e templates determinísticos antes de consumir tokens de IA.
 */
export async function generateAiSupportReply(
  params: {
    platform: MarketplacePlatform;
    item: {
      order_id: string;
      sku: string;
      error_type: DivergenceType;
      expected_amount: number;
      charged_amount: number;
      recoverable_amount: number;
    };
    supportResponse: string;
    forceAi?: boolean;
  },
  supabase: SupabaseClient
): Promise<string> {
  const cacheKey = buildReplyCacheKey(params);
  if (!params.forceAi) {
    const cached = getCachedSupportReply(cacheKey);
    if (cached) return cached;

    const templateReply = matchDeterministicSupportReply(params);
    if (templateReply) {
      setCachedSupportReply(cacheKey, templateReply);
      return templateReply;
    }
  }

  const { data, error } = await supabase.functions.invoke("ai-assistant", {
    body: {
      action: "generate_reply",
      platform: params.platform,
      item: params.item,
      supportResponse: params.supportResponse,
    },
  });

  if (error) {
    let msg = error.message || "Não foi possível gerar a réplica com IA.";
    const ctx = (error as { context?: { json?: () => Promise<{ error?: string }> } }).context;
    if (ctx?.json) {
      try {
        const errJson = await ctx.json();
        if (errJson?.error) msg = errJson.error;
      } catch {
        // Ignora parse
      }
    }
    throw new Error(msg);
  }

  if (data?.error) {
    throw new Error(data.error);
  }

  if (!data?.reply) {
    throw new Error("A IA não retornou um texto de réplica. Tente novamente.");
  }

  const replyText = String(data.reply);
  setCachedSupportReply(cacheKey, replyText);
  return replyText;
}

/**
 * Decodifica o arquivo CSV/XLSX em Web Worker no navegador para não travar a main thread,
 * com fallback direto em ambientes sem Worker (ex.: testes Vitest/Node).
 */
async function decodeWorkbookOffMainThread(
  buffer: ArrayBuffer,
  fileName?: string
): Promise<DecodedSheet[]> {
  if (typeof Worker === "undefined") {
    return decodeWorkbookBuffer(buffer, fileName);
  }

  return new Promise<DecodedSheet[]>((resolve, reject) => {
    const worker = new Worker(new URL("../workers/xlsxParser.worker.ts", import.meta.url), {
      type: "module",
    });

    const cleanup = () => worker.terminate();

    worker.onmessage = (event: MessageEvent<{ ok: boolean; sheets?: DecodedSheet[]; error?: string }>) => {
      cleanup();
      if (event.data.ok && event.data.sheets) {
        resolve(event.data.sheets);
      } else {
        reject(new Error(event.data.error || "Não foi possível ler a planilha."));
      }
    };

    worker.onerror = (err) => {
      cleanup();
      reject(new Error(err.message || "Falha no processamento em segundo plano da planilha."));
    };

    worker.postMessage({ buffer, fileName }, [buffer]);
  });
}

/**
 * Lê o arquivo CSV/XLSX no navegador e retorna linhas normalizadas
 */
export async function parseMarketplaceFile(
  file: File,
  platform: MarketplacePlatform,
  supabase?: SupabaseClient
): Promise<NormalizedOrderRow[]> {
  // Proteção contra DoS de memória / Arquivos excessivos (OWASP)
  const MAX_FILE_SIZE = 15 * 1024 * 1024; // 15 MB
  if (file.size > MAX_FILE_SIZE) {
    throw new Error("O arquivo excede o limite máximo permitido de 15 MB.");
  }

  const buffer = await file.arrayBuffer();
  const sheets = await decodeWorkbookOffMainThread(buffer, file.name);
  if (sheets.length === 0) {
    throw new Error("A planilha não possui abas válidas.");
  }

  // Seleciona a aba que efetivamente contém o cabeçalho da plataforma (suporta planilhas multi-aba)
  let selectedSheet = sheets[0];
  let matrix = selectedSheet.matrix;
  let headerIdx = detectHeaderRowIndex(matrix, platform);
  let colIdx = matrix[headerIdx] ? mapColumnIndices(matrix[headerIdx], platform) : mapColumnIndices([], platform);

  if (colIdx.orderId === -1 && sheets.length > 1) {
    for (let s = 1; s < sheets.length; s++) {
      const candidateSheet = sheets[s];
      const candidateMatrix = candidateSheet.matrix;
      if (candidateMatrix.length < 2) continue;
      const candidateHeaderIdx = detectHeaderRowIndex(candidateMatrix, platform);
      const candidateCols = mapColumnIndices(candidateMatrix[candidateHeaderIdx] || [], platform);
      if (candidateCols.orderId !== -1) {
        selectedSheet = candidateSheet;
        matrix = candidateMatrix;
        headerIdx = candidateHeaderIdx;
        colIdx = candidateCols;
        break;
      }
    }
  }

  if (matrix.length < 2) {
    throw new Error("A planilha está vazia ou não possui linhas suficientes.");
  }
  if (matrix.length > 100000) {
    throw new Error("A planilha excede o limite máximo de 100.000 linhas por conferência.");
  }

  const headerRow = matrix[headerIdx];
  const shopeeFeeIndices = platform === "shopee" ? findShopeeFeeColumnIndices(headerRow) : [];

  // Fallback Inteligente: se colunas essenciais faltarem pelos titulos, infere por conteudo e equacao matematica
  if (
    colIdx.orderId === -1 ||
    colIdx.grossAmount === -1 ||
    colIdx.feeAmount === -1 ||
    colIdx.shippingAmount === -1 ||
    colIdx.netAmount === -1 ||
    colIdx.status === -1
  ) {
    colIdx = inferColumnsByContent(matrix, headerIdx, colIdx);
  }

  // Fallback Híbrido com IA (apenas se ainda faltarem colunas críticas após o motor local)
  const stillMissingCritical =
    colIdx.orderId === -1 ||
    (colIdx.grossAmount === -1 && colIdx.feeAmount === -1 && colIdx.shippingAmount === -1);

  if (stillMissingCritical && supabase) {
    colIdx = await mapColumnsWithAiFallback(headerRow, matrix, headerIdx, platform, colIdx, supabase);
  }

  if (colIdx.orderId === -1) {
    const label =
      platform === "mercadolivre"
        ? "Mercado Livre"
        : platform === "shopee"
          ? "Shopee"
          : "Amazon";
    throw new Error(
      `Não encontramos a coluna de ID do pedido para ${label}. Verifique se selecionou a plataforma correta.`
    );
  }

  const ordersById = new Map<string, NormalizedOrderRow>();

  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!row || row.length === 0) continue;

    // Preserva precisão de IDs numéricos longos (> 2^53) lendo cell.w extraído no worker
    const formattedId = selectedSheet.formattedIds[`${r}:${colIdx.orderId}`];
    const rawOrderId = String(formattedId ?? row[colIdx.orderId] ?? "").trim();
    if (!rawOrderId || rawOrderId.toLowerCase().startsWith("total")) continue;

    const rawSku = colIdx.sku !== -1 ? String(row[colIdx.sku] ?? "").trim() : "SKU-GERAL";
    const rawStatus = colIdx.status !== -1 ? normalizeHeader(row[colIdx.status]) : "concluido";

    const gross = colIdx.grossAmount !== -1 ? Math.abs(parseBRL(row[colIdx.grossAmount])) : 0;
    const fee =
      shopeeFeeIndices.length > 0
        ? round2(shopeeFeeIndices.reduce((acc, idx) => acc + Math.abs(parseBRL(row[idx])), 0))
        : colIdx.feeAmount !== -1
          ? Math.abs(parseBRL(row[colIdx.feeAmount]))
          : 0;
    const shipping = colIdx.shippingAmount !== -1 ? Math.abs(parseBRL(row[colIdx.shippingAmount])) : 0;
    const net = colIdx.netAmount !== -1 ? parseBRL(row[colIdx.netAmount]) : round2(gross - fee - shipping);
    const rawQty = colIdx.quantity !== -1 ? Math.round(parseBRL(row[colIdx.quantity])) : 1;
    const quantity = Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 1;

    const rawListing = colIdx.listingType !== -1 ? normalizeListingType(row[colIdx.listingType]) : undefined;
    const rawRegion = colIdx.buyerRegion !== -1 ? normalizeMacroRegion(row[colIdx.buyerRegion]) : undefined;
    const rawReason = colIdx.returnReason !== -1 ? String(row[colIdx.returnReason] ?? "").trim() : undefined;

    const existing = ordersById.get(rawOrderId);
    if (existing) {
      // Consolida pedidos multi-item (packs) sem duplicar frete/repasse de nível de pedido
      existing.quantity = (existing.quantity ?? 1) + quantity;
      existing.grossAmount = round2(existing.grossAmount + gross);
      // Se a taxa variar por linha, soma; se for idêntica ao pedido repetido, evita duplicar
      if (fee > 0 && Math.abs(fee - existing.feeAmount) > 0.01) {
        existing.feeAmount = round2(existing.feeAmount + fee);
      }
      if (shipping > existing.shippingAmount) {
        existing.shippingAmount = shipping;
      }
      if (existing.netAmount === 0 && net !== 0) {
        existing.netAmount = net;
      }
    } else {
      ordersById.set(rawOrderId, {
        orderId: rawOrderId,
        sku: rawSku || "SKU-NAO-INFORMADO",
        status: rawStatus,
        quantity,
        grossAmount: gross,
        feeAmount: fee,
        shippingAmount: shipping,
        netAmount: net,
        listingType: rawListing,
        buyerRegion: rawRegion,
        returnReason: rawReason,
      });
    }
  }

  return Array.from(ordersById.values());
}

/**
 * Motor matemático: aplica as 3 regras de detecção de divergência financeira
 */
export function analyzeOrdersForDivergences(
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

  // Separa pedidos concluídos vs. devolvidos/cancelados
  const isCanceledOrReturned = (status: string) =>
    /(cancelad|devolvid|reembols|mediac|estorn|returned|cancelled|refund)/.test(status);

  const validOrders = orders.filter((o) => !isCanceledOrReturned(o.status));
  const returnedOrders = orders.filter((o) => isCanceledOrReturned(o.status));

  // 1. Agrupa pedidos válidos por SKU, Região e Modalidade de Anúncio (guardando orderId para baseline leave-one-out)
  const isRealSku = (sku: string) => Boolean(sku) && sku !== "SKU-GERAL" && sku !== "SKU-NAO-INFORMADO";

  const skuShippingMap = new Map<string, { orderId: string; val: number }[]>();
  const skuRegionShippingMap = new Map<string, { orderId: string; val: number }[]>();
  const skuFeeRateMap = new Map<string, { orderId: string; val: number }[]>();
  const skuListingFeeRateMap = new Map<string, { orderId: string; val: number }[]>();

  for (const order of validOrders) {
    if (!isRealSku(order.sku)) continue;
    const qty = Math.max(1, order.quantity ?? 1);
    if (order.shippingAmount > 0) {
      const unitShipping = qty === 1 ? order.shippingAmount : order.shippingAmount / (1 + (qty - 1) * 0.45);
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

  // Helpers leave-one-out: excluem o pedido atual e exigem >= 2 pares comparáveis (n >= 3 total)
  const getLeaveOneOutP35 = (entries: { orderId: string; val: number }[] | undefined, excludeOrderId: string): number | undefined => {
    if (!entries || entries.length < 3) return undefined;
    const others = entries.filter((e) => e.orderId !== excludeOrderId).map((e) => e.val);
    if (others.length < 2) return undefined;
    const sorted = others.sort((a, b) => a - b);
    const p35Index = Math.floor(sorted.length * 0.35);
    return sorted[p35Index];
  };

  const getLeaveOneOutMedian = (entries: { orderId: string; val: number }[] | undefined, excludeOrderId: string): number | undefined => {
    if (!entries || entries.length < 3) return undefined;
    const others = entries.filter((e) => e.orderId !== excludeOrderId).map((e) => e.val);
    if (others.length < 2) return undefined;
    return calculateMedian(others);
  };

  // REGRA 1 E REGRA 2: Audita pedidos concluídos
  for (const order of validOrders) {
    const qty = Math.max(1, order.quantity ?? 1);
    const unitPrice = order.grossAmount > 0 ? order.grossAmount / qty : 0;

    // REGRA 1: Frete e Cubagem com inteligência geográfica e proteção regional (somente com SKU real)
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

    // REGRA 2: Comissão e Tarifas com proteção Clássico vs. Premium e Cauda Longa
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
        // Cauda Longa / Sem baseline suficiente: avalia contra o teto regulamentar por preço unitário
        let maxRegulatoryFee = 0;
        if (platform === "mercadolivre") {
          const fixedFee = unitPrice < 79 ? 6.75 * qty : 0;
          maxRegulatoryFee = round2(order.grossAmount * 0.195 + fixedFee);
        } else if (platform === "shopee") {
          // Tabela oficial Shopee 2026/2027 por faixa de preço unitário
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

  // REGRA 3: Audita pedidos devolvidos/cancelados sem culpa do lojista
  for (const order of returnedOrders) {
    // Se a devolução comprovadamente ocorreu por falha ou defeito do vendedor, a retenção é legal
    if (isSellerFaultReturn(order.returnReason)) {
      continue;
    }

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

  // Ordena do maior valor recuperável para o menor e atribui row_rank (1..N)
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

export interface AuditItemExplanation {
  sourceData: string;
  officialRule: string;
  divergenceReason: string;
  recommendedAction: string;
  verificationPath: string;
  officialSourceLabel: string;
  officialSourceUrl: string;
}

/**
 * Gera o detalhamento, memória de cálculo oficial e caminho rastreável no painel de cada marketplace
 */
export function getAuditItemExplanation(
  item: {
    order_id: string;
    sku: string;
    error_type: DivergenceType;
    expected_amount: number;
    charged_amount: number;
    recoverable_amount: number;
  },
  platform: MarketplacePlatform
): AuditItemExplanation {
  const platformName =
    platform === "mercadolivre"
      ? "Mercado Livre"
      : platform === "shopee"
        ? "Shopee"
        : "Amazon";

  if (item.error_type === "frete") {
    const verificationPath =
      platform === "mercadolivre"
        ? `Painel do Vendedor > Vendas > Pedido #${item.order_id} > Tarifas de envio. Regra: Central de Ajuda > Custos de envio (Mercado Envios).`
        : platform === "shopee"
          ? `Seller Centre > Finanças > Minha Renda > Pedido #${item.order_id} > Detalhes de Envio (Taxa de envio real cobrada vs. paga pelo comprador). Regra: Central de Educação do Vendedor > Frete e Cubagem.`
          : `Seller Central > Pagamentos > Visualização de Transações > Buscar pedido #${item.order_id} > Tarifas do FBA ou Tarifa DBA. Regra: Seller Central > Ajuda > Tarifas de Logística da Amazon (FBA) e Delivery by Amazon (DBA).`;

    const officialSource =
      platform === "mercadolivre"
        ? {
            label: "Consultar tabela oficial de envio no Mercado Livre",
            url: "https://www.mercadolivre.com.br/ajuda/Custos-de-envio_1339",
          }
        : platform === "shopee"
          ? {
              label: "Consultar regras oficiais na Central do Vendedor Shopee",
              url: "https://seller.shopee.com.br/edu/home",
            }
          : {
              label: "Consultar tabela oficial FBA e logística na Amazon Brasil",
              url: "https://venda.amazon.com.br/logistica-da-amazon",
            };

    const officialRule =
      platform === "amazon"
        ? `Tabela Oficial de Frete e Cubagem 2026 (Amazon). No DBA abaixo de R$ 79 aplicam se tarifas fixas (R$ 4,50 ate R$ 30; R$ 6,50 ate R$ 49,99; R$ 6,75 ate R$ 78,99) e acima de R$ 79 ou no FBA segue peso real, cubagem e regiao cadastrados na ficha do ASIN.`
        : `Tabela Oficial de Frete e Cubagem 2026 (${platformName}). A cobrança de frete deve seguir estritamente o peso real e a cubagem cadastrados na ficha técnica do produto.`;

    return {
      sourceData: `Extrato financeiro oficial do ${platformName}, pedido #${item.order_id}, anúncio com SKU ${item.sku}.`,
      officialRule,
      divergenceReason: `O marketplace cobrou ${formatBRL(item.charged_amount)} de frete quando o valor correto para este anúncio é ${formatBRL(item.expected_amount)}. Essa diferença de ${formatBRL(item.recoverable_amount)} cobrada a mais decorre de cubagem errada apontada na esteira de triagem da transportadora.`,
      recommendedAction: `1. Envie o texto pronto de contestação no suporte do ${platformName} solicitando o estorno. 2. Acesse a ficha técnica deste anúncio no painel e revise o peso e as medidas da embalagem para estancar cobranças indevidas nos próximos envios.`,
      verificationPath,
      officialSourceLabel: officialSource.label,
      officialSourceUrl: officialSource.url,
    };
  }

  if (item.error_type === "comissao") {
    const verificationPath =
      platform === "mercadolivre"
        ? `Painel do Vendedor > Vendas > Pedido #${item.order_id} > Tarifa de venda. Regra: Central de Ajuda > Quanto custa vender um produto.`
        : platform === "shopee"
          ? `Seller Centre > Finanças > Minha Renda > Pedido #${item.order_id} > Detalhamento de Taxas (Taxa de comissão, Taxa de serviço e Taxa de transação). Regra: Central de Educação do Vendedor > Política de Comissões e Taxas por Faixa de Preço.`
          : `Seller Central > Pagamentos > Visualização de Transações > Buscar pedido #${item.order_id} > Tarifas de venda (Tarifa de Indicação). Regra: Seller Central > Ajuda > Tabela de Tarifas de Indicação por Categoria.`;

    const officialSource =
      platform === "mercadolivre"
        ? {
            label: "Consultar tabela oficial de tarifas no Mercado Livre",
            url: "https://www.mercadolivre.com.br/ajuda/Quanto-custa-vender-um-produto_1338",
          }
        : platform === "shopee"
          ? {
              label: "Consultar tabela oficial na Central do Vendedor Shopee",
              url: "https://seller.shopee.com.br/edu/home",
            }
          : {
              label: "Consultar tarifas oficiais de venda na Amazon Brasil",
              url: "https://venda.amazon.com.br/precos",
            };

    const officialRule =
      platform === "shopee"
        ? `Tabela Oficial de Tarifas de Venda 2026 (Shopee). Faixas oficiais CNPJ: 20% mais R$ 4,50 ate R$ 79,99; 14% mais taxa fixa de R$ 16,00 (R$ 80 a R$ 99,99), R$ 20,00 (R$ 100 a R$ 199,99) ou R$ 26,00 (a partir de R$ 200).`
        : platform === "amazon"
          ? `Tabela Oficial de Tarifas de Venda 2026 (Amazon). A tarifa de indicacao varia de 10% a 15% conforme a categoria cadastrada, sem cobrança avulsa de R$ 2,00 por item no plano Profissional.`
          : `Tabela Oficial de Tarifas de Venda 2026 (Mercado Livre). Anuncio Classico de 10% a 14% e Premium de 15% a 19% conforme categoria, sem custo fixo unitario a partir de R$ 79.`;

    return {
      sourceData: `Extrato de tarifas e repasses do ${platformName}, pedido #${item.order_id}, anúncio com SKU ${item.sku}.`,
      officialRule,
      divergenceReason: `Foi descontado ${formatBRL(item.charged_amount)} de comissão, enquanto o valor esperado para a categoria é ${formatBRL(item.expected_amount)}. Houve aplicação de taxa superior, gerando ${formatBRL(item.recoverable_amount)} retidos a mais.`,
      recommendedAction: `1. Solicite no suporte a revisão da taxa cobrada com o texto pronto de contestação. 2. Verifique no painel do ${platformName} se o anúncio não foi enquadrado em modalidade com taxa mais alta.`,
      verificationPath,
      officialSourceLabel: officialSource.label,
      officialSourceUrl: officialSource.url,
    };
  }

  // devolucao
  const verificationPath =
    platform === "mercadolivre"
      ? `Painel do Vendedor > Faturamento > Liberações e Estornos > Buscar pedido #${item.order_id}. Regra: Central de Ajuda > Devoluções e mediações.`
      : platform === "shopee"
        ? `Seller Centre > Pedidos > Devolução e Reembolso > Pedido #${item.order_id} e Finanças > Minha Renda (lançamentos de ajuste). Regra: Central de Educação do Vendedor > Política de Devolução e Reembolso.`
        : `Seller Central > Pagamentos > Visualização de Transações > Filtrar por Reembolso > Pedido #${item.order_id}. Regra: Seller Central > Ajuda > Política de Reembolsos e Estorno de Tarifas.`;

  const officialSource =
    platform === "mercadolivre"
      ? {
          label: "Consultar política oficial no Mercado Livre",
          url: "https://www.mercadolivre.com.br/ajuda/Quanto-custa-vender-um-produto_1338",
        }
      : platform === "shopee"
        ? {
            label: "Consultar política oficial na Central do Vendedor Shopee",
            url: "https://seller.shopee.com.br/edu/home",
          }
        : {
            label: "Consultar política oficial na Amazon Brasil",
            url: "https://venda.amazon.com.br/precos",
          };

  return {
    sourceData: `Relatório de devoluções e cancelamentos do ${platformName}, pedido #${item.order_id}, anúncio com SKU ${item.sku}.`,
    officialRule: `Política Oficial de Cancelamento e Devolução 2026 (${platformName}). Vendas devolvidas ou canceladas sem culpa do vendedor não devem gerar saldo líquido negativo ou retenção de tarifa e frete reverso.`,
    divergenceReason: `O pedido consta como cancelado ou devolvido, mas o marketplace reteve ${formatBRL(item.recoverable_amount)} na sua conta (frete reverso ou comissão não estornada).`,
    recommendedAction: `1. Abra chamado no suporte anexando o ID da venda e solicite o crédito integral do valor retido. 2. Acompanhe a liberação do crédito nos próximos lançamentos da sua conta.`,
    verificationPath,
    officialSourceLabel: officialSource.label,
    officialSourceUrl: officialSource.url,
  };
}

function compactOrdersForUpload(orders: NormalizedOrderRow[]): Partial<NormalizedOrderRow>[] {
  return orders.map((order) => {
    const compact: Partial<NormalizedOrderRow> = {
      orderId: order.orderId,
      sku: order.sku,
      status: order.status,
      grossAmount: order.grossAmount,
      feeAmount: order.feeAmount,
      shippingAmount: order.shippingAmount,
      netAmount: order.netAmount,
    };
    if (order.quantity && order.quantity !== 1) compact.quantity = order.quantity;
    if (order.listingType) compact.listingType = order.listingType;
    if (order.buyerRegion) compact.buyerRegion = order.buyerRegion;
    if (order.returnReason) compact.returnReason = order.returnReason;
    return compact;
  });
}

async function invokeRunAudit(
  platform: MarketplacePlatform,
  orders: NormalizedOrderRow[],
  supabase: SupabaseClient
): Promise<{ data: Record<string, unknown> | null; error: unknown }> {
  const compactOrders = compactOrdersForUpload(orders);
  const jsonPayload = JSON.stringify({ platform, orders: compactOrders });
  const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? "").trim();

  if (
    typeof CompressionStream !== "undefined" &&
    jsonPayload.length > 16384 &&
    supabaseUrl &&
    supabaseAnonKey
  ) {
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const token = session?.access_token || supabaseAnonKey;
      const stream = new Blob([jsonPayload])
        .stream()
        .pipeThrough(new CompressionStream("gzip"));
      const compressed = await new Response(stream).arrayBuffer();

      const res = await fetch(`${supabaseUrl}/functions/v1/run-audit`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Encoding": "gzip",
          apikey: supabaseAnonKey,
          Authorization: `Bearer ${token}`,
        },
        body: compressed,
      });

      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok) {
        return { data: null, error: new Error(String(data?.error ?? `HTTP ${res.status}`)) };
      }
      return { data, error: null };
    } catch {
      // Fallback para invoke padrão caso o ambiente/proxy rejeite Content-Encoding: gzip
    }
  }

  return supabase.functions.invoke("run-audit", {
    body: { platform, orders: compactOrders },
  });
}

/**
 * Orquestra o parse no Web Worker, envia os pedidos normalizados (compactados + gzip quando suportado)
 * para cálculo e gravação server-side via Edge Function `run-audit` (paywall real no backend),
 * com fallback automático para modo demo local apenas quando anônimo/offline.
 */
export async function runMarketplaceAuditAndSave(
  file: File,
  platform: MarketplacePlatform,
  supabase: SupabaseClient
): Promise<AuditExecutionResult> {
  // 1. Parse em Web Worker (não trava a main thread)
  const orders = await parseMarketplaceFile(file, platform, supabase);
  if (orders.length === 0) {
    throw new Error("Nenhum pedido válido foi encontrado na planilha enviada.");
  }

  // 2. Envia pedidos normalizados para a Edge Function server-side (itens 3..N nunca ficam na memória do cliente Free)
  let loggedInUserId: string | null = null;
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    loggedInUserId = user?.id ?? null;

    const { data: fnData, error: fnError } = await invokeRunAudit(platform, orders, supabase);

    if (!fnError && fnData?.auditId) {
      const savedAuditId = String(fnData.auditId);
      const savedClaimToken = fnData.claimToken ? String(fnData.claimToken) : null;
      const totalDivergentOrders = Number(fnData.totalDivergentOrders ?? 0);
      const totalRecoverable = Number(fnData.totalRecoverable ?? 0);

      saveLocalAudit({
        id: savedAuditId,
        user_id: loggedInUserId,
        claim_token: savedClaimToken,
        platform,
        total_orders_analyzed: orders.length,
        total_divergent_orders: totalDivergentOrders,
        total_recoverable: totalRecoverable,
        frete_recoverable: Number(fnData.freteRecoverable ?? 0),
        comissao_recoverable: Number(fnData.comissaoRecoverable ?? 0),
        devolucao_recoverable: Number(fnData.devolucaoRecoverable ?? 0),
        blurred_preview_amounts: Array.isArray(fnData.blurredPreviewAmounts)
          ? fnData.blurredPreviewAmounts
          : [],
        created_at: new Date().toISOString(),
        file_name: file.name,
        is_sample: file.name.startsWith("exemplo-"),
      });

      return {
        auditId: savedAuditId,
        totalOrdersAnalyzed: orders.length,
        totalDivergentOrders,
        totalRecoverable,
      };
    }

    if (fnError) {
      throw fnError;
    }
    throw new Error("Resposta inválida do servidor de auditoria.");
  } catch (err) {
    if (loggedInUserId) {
      console.error("Erro ao processar auditoria server-side:", err);
      throw new Error(
        "Não foi possível processar e salvar sua auditoria na nuvem. Verifique sua conexão e tente novamente."
      );
    }
    console.warn("Edge Function run-audit indisponível em modo anônimo offline. Utilizando modo demo local:", err);
  }

  // Fallback local caso Supabase ainda não tenha sido conectado (Zero-Setup Demo Mode)
  const { items, summary } = analyzeOrdersForDivergences(orders, platform);
  const blurredPreviewAmounts = items.slice(2).map((item) => item.recoverable_amount);
  const localAuditId = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const localAudit = {
    id: localAuditId,
    user_id: null,
    platform,
    total_orders_analyzed: orders.length,
    total_divergent_orders: items.length,
    total_recoverable: summary.totalRecoverable,
    frete_recoverable: summary.freteRecoverable,
    comissao_recoverable: summary.comissaoRecoverable,
    devolucao_recoverable: summary.devolucaoRecoverable,
    blurred_preview_amounts: blurredPreviewAmounts,
    created_at: createdAt,
    file_name: file.name,
    is_sample: file.name.startsWith("exemplo-"),
  };

  // No modo offline/demo, persiste apenas os 2 itens gratuitos para nunca vazar itens 3..N
  const localPreviewItems = items.slice(0, 2).map((item) => ({
    audit_id: localAuditId,
    id: crypto.randomUUID(),
    is_contested: false,
    is_refunded: false,
    ...item,
  }));

  saveLocalAudit(localAudit, localPreviewItems);

  return {
    auditId: localAuditId,
    totalOrdersAnalyzed: orders.length,
    totalDivergentOrders: items.length,
    totalRecoverable: summary.totalRecoverable,
  };
}


/**
 * Gera um arquivo CSV realista em memória para demonstração instantânea ou gravação de anúncio
 */
export function buildSampleCsvFile(platform: MarketplacePlatform): File {
  if (platform === "mercadolivre") {
    const rows = [
      "Relatório de Liberações Financeiras: Mercado Livre",
      "Período: Últimos 30 dias",
      "",
      "N.º de venda;SKU;Estado;Receita por produtos (BRL);Tarifa de venda e impostos (BRL);Tarifas de envio (BRL);Total (BRL)",
      "200000918401;KIT-ORGANIZADOR-3P;Entregue;119,90;-16,79;-19,90;83,21",
      "200000918402;KIT-ORGANIZADOR-3P;Entregue;119,90;-16,79;-19,90;83,21",
      "200000918403;KIT-ORGANIZADOR-3P;Entregue;119,90;-16,79;-20,50;82,61",
      "200000918404;KIT-ORGANIZADOR-3P;Entregue;119,90;-16,79;-54,90;48,21",
      "200000918405;KIT-ORGANIZADOR-3P;Entregue;119,90;-16,79;-48,90;54,21",
      "200000918406;SUPORTE-ARTICULADO-PRO;Entregue;189,00;-30,24;-23,45;135,31",
      "200000918407;SUPORTE-ARTICULADO-PRO;Entregue;189,00;-30,24;-23,45;135,31",
      "200000918408;SUPORTE-ARTICULADO-PRO;Entregue;189,00;-30,24;-62,80;95,96",
      "200000918409;SUPORTE-ARTICULADO-PRO;Entregue;189,00;-45,36;-23,45;120,19",
      "200000918410;GARRAFA-TERMICA-1L;Entregue;89,90;-12,59;-18,90;58,41",
      "200000918411;GARRAFA-TERMICA-1L;Entregue;89,90;-12,59;-18,90;58,41",
      "200000918412;GARRAFA-TERMICA-1L;Entregue;89,90;-12,59;-41,20;36,11",
      "200000918413;GARRAFA-TERMICA-1L;Entregue;89,90;-21,58;-18,90;49,42",
      "200000918414;KIT-ORGANIZADOR-3P;Devolvido;0,00;0,00;-24,90;-24,90",
      "200000918415;SUPORTE-ARTICULADO-PRO;Cancelado;0,00;-15,00;-19,90;-34,90",
    ];
    return new File([rows.join("\n")], "exemplo-repasses-mercadolivre-2026.csv", {
      type: "text/csv;charset=utf-8;",
    });
  }

  if (platform === "amazon") {
    const amazonRows = [
      "Relatório de Transações Financeiras: Amazon Brasil",
      "",
      "ID do pedido;SKU;Tipo;Vendas de produtos;Tarifas de venda;Tarifas do FBA;Total",
      "701-1002001-0001;CAFETEIRA-INOX-PRO;Pedido;199,90;-29,99;-21,50;148,41",
      "701-1002001-0002;CAFETEIRA-INOX-PRO;Pedido;199,90;-29,99;-21,50;148,41",
      "701-1002001-0003;CAFETEIRA-INOX-PRO;Pedido;199,90;-29,99;-58,90;111,01",
      "701-1002001-0004;CAFETEIRA-INOX-PRO;Pedido;199,90;-44,98;-21,50;133,42",
      "701-1002001-0005;FONE-BT-ANC;Pedido;149,90;-22,49;-16,90;110,51",
      "701-1002001-0006;FONE-BT-ANC;Pedido;149,90;-22,49;-16,90;110,51",
      "701-1002001-0007;FONE-BT-ANC;Pedido;149,90;-22,49;-45,80;81,61",
      "701-1002001-0008;CAFETEIRA-INOX-PRO;Reembolso;0,00;-12,00;-21,50;-33,50",
    ];
    return new File([amazonRows.join("\n")], "exemplo-transacoes-amazon-2026.csv", {
      type: "text/csv;charset=utf-8;",
    });
  }

  const shopeeRows = [
    "Relatório de Renda do Vendedor: Shopee Brasil",
    "",
    "ID do pedido;Número de referência SKU;Status do pedido;Preço original;Taxa de comissão;Taxa de envio paga pelo vendedor;Valor total liberado",
    "261108A9X101;LUMINARIA-LED-MESA;Concluído;109,90;-15,39;-14,00;80,51",
    "261108A9X102;LUMINARIA-LED-MESA;Concluído;109,90;-15,39;-14,00;80,51",
    "261108A9X103;LUMINARIA-LED-MESA;Concluído;109,90;-15,39;-39,50;55,01",
    "261108A9X104;LUMINARIA-LED-MESA;Concluído;109,90;-15,39;-44,00;50,51",
    "261108A9X105;MOCHILA-IMPERMEAVEL-30L;Concluído;149,90;-20,99;-18,50;110,41",
    "261108A9X106;MOCHILA-IMPERMEAVEL-30L;Concluído;149,90;-20,99;-18,50;110,41",
    "261108A9X107;MOCHILA-IMPERMEAVEL-30L;Concluído;149,90;-20,99;-52,90;76,01",
    "261108A9X108;MOCHILA-IMPERMEAVEL-30L;Concluído;149,90;-34,48;-18,50;96,92",
    "261108A9X109;LUMINARIA-LED-MESA;Devolvido / Reembolsado;0,00;-15,00;-14,00;-29,00",
    "261108A9X110;MOCHILA-IMPERMEAVEL-30L;Devolvido / Reembolsado;0,00;-15,00;-18,50;-33,50",
  ];

  return new File([shopeeRows.join("\n")], "exemplo-renda-shopee-2026.csv", {
    type: "text/csv;charset=utf-8;",
  });
}
