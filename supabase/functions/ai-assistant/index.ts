import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

type AiAction = "map_columns" | "generate_reply";

interface MapColumnsPayload {
  action: "map_columns";
  platform: "mercadolivre" | "shopee";
  headers: string[];
  sampleRows: string[][];
}

interface GenerateReplyPayload {
  action: "generate_reply";
  platform: "mercadolivre" | "shopee";
  item: {
    order_id: string;
    sku: string;
    error_type: "frete" | "comissao" | "devolucao";
    expected_amount: number;
    charged_amount: number;
    recoverable_amount: number;
  };
  supportResponse: string;
}

type AiRequestBody = MapColumnsPayload | GenerateReplyPayload;

interface ProviderConfig {
  provider: "gemini" | "groq" | "openrouter" | "openai_compatible";
  apiKey: string;
  model: string;
  baseUrl?: string;
}

/**
 * Resolve o provedor gratuito configurado nos Secrets do Supabase.
 * Ordem de detecção automática:
 * 1. GEMINI_API_KEY (Google AI Studio - gratuito sem cartão)
 * 2. GROQ_API_KEY (Groq Cloud - gratuito sem cartão)
 * 3. OPENROUTER_API_KEY (OpenRouter :free - gratuito sem cartão)
 * 4. AI_API_KEY + AI_PROVIDER + AI_BASE_URL (genérico OpenAI-compatible)
 */
function resolveProvider(): ProviderConfig | null {
  const explicitProvider = (Deno.env.get("AI_PROVIDER") ?? "").trim().toLowerCase();
  const explicitModel = (Deno.env.get("AI_MODEL") ?? "").trim();

  const geminiKey = (Deno.env.get("GEMINI_API_KEY") ?? "").trim();
  const groqKey = (Deno.env.get("GROQ_API_KEY") ?? "").trim();
  const openrouterKey = (Deno.env.get("OPENROUTER_API_KEY") ?? "").trim();
  const genericKey = (Deno.env.get("AI_API_KEY") ?? "").trim();
  const genericBaseUrl = (Deno.env.get("AI_BASE_URL") ?? "").trim();

  if (explicitProvider === "gemini" || (!explicitProvider && geminiKey)) {
    const key = geminiKey || genericKey;
    if (!key) return null;
    return {
      provider: "gemini",
      apiKey: key,
      model: explicitModel || "gemini-2.5-flash",
    };
  }

  if (explicitProvider === "groq" || (!explicitProvider && groqKey)) {
    const key = groqKey || genericKey;
    if (!key) return null;
    return {
      provider: "groq",
      apiKey: key,
      model: explicitModel || "llama-3.3-70b-versatile",
      baseUrl: "https://api.groq.com/openai/v1",
    };
  }

  if (explicitProvider === "openrouter" || (!explicitProvider && openrouterKey)) {
    const key = openrouterKey || genericKey;
    if (!key) return null;
    return {
      provider: "openrouter",
      apiKey: key,
      model: explicitModel || "meta-llama/llama-3.3-70b-instruct:free",
      baseUrl: "https://openrouter.ai/api/v1",
    };
  }

  if (genericKey && genericBaseUrl) {
    return {
      provider: "openai_compatible",
      apiKey: genericKey,
      model: explicitModel || "llama-3.3-70b-versatile",
      baseUrl: genericBaseUrl.replace(/\/+$/, ""),
    };
  }

  return null;
}

async function callLLM(
  config: ProviderConfig,
  systemPrompt: string,
  userPrompt: string,
  expectJson: boolean
): Promise<string> {
  if (config.provider === "gemini") {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature: expectJson ? 0.1 : 0.4,
          maxOutputTokens: expectJson ? 400 : 700,
          ...(expectJson ? { responseMimeType: "application/json" } : {}),
        },
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error?.message || `Erro Gemini HTTP ${res.status}`);
    }
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error("Resposta vazia do modelo Gemini.");
    return text;
  }

  // OpenAI-compatible (Groq, OpenRouter, Cerebras, SambaNova, GitHub Models)
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${config.apiKey}`,
  };
  if (config.provider === "openrouter") {
    headers["HTTP-Referer"] = "https://confereai.com.br";
    headers["X-Title"] = "ConfereAI";
  }

  const res = await fetch(`${config.baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: config.model,
      temperature: expectJson ? 0.1 : 0.4,
      max_tokens: expectJson ? 400 : 700,
      ...(expectJson ? { response_format: { type: "json_object" } } : {}),
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || `Erro provedor IA HTTP ${res.status}`);
  }
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error("Resposta vazia do provedor de IA.");
  return text;
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/i, "").trim();
  return JSON.parse(cleaned);
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const provider = resolveProvider();
    if (!provider) {
      return new Response(
        JSON.stringify({
          error:
            "Nenhuma chave de API de IA configurada nos Secrets do Supabase (GEMINI_API_KEY, GROQ_API_KEY ou OPENROUTER_API_KEY).",
          code: "AI_NOT_CONFIGURED",
        }),
        { status: 503, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const body = (await req.json()) as AiRequestBody;
    const action: AiAction = body?.action;

    // =========================================================================
    // AÇÃO 1: Mapeamento inteligente de colunas (fallback para planilhas fora do padrão)
    // =========================================================================
    if (action === "map_columns") {
      const headers = Array.isArray(body.headers) ? body.headers.slice(0, 60) : [];
      const sampleRows = Array.isArray(body.sampleRows)
        ? body.sampleRows.slice(0, 3).map((r) => (Array.isArray(r) ? r.slice(0, 60) : []))
        : [];

      if (headers.length === 0) {
        return new Response(
          JSON.stringify({ error: "Cabeçalho da planilha vazio." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const systemPrompt = `Você é um especialista em planilhas financeiras de e-commerce brasileiro (Mercado Livre, Shopee, Bling, Tiny e ERPs).
Sua tarefa é mapear os índices numéricos (0-based) das colunas de uma planilha de vendas.
Retorne EXCLUSIVAMENTE um objeto JSON válido com estas chaves exatas (use -1 se a coluna não existir):
{
  "orderId": number,
  "sku": number,
  "status": number,
  "quantity": number,
  "grossAmount": number,
  "feeAmount": number,
  "shippingAmount": number,
  "netAmount": number,
  "listingType": number,
  "buyerRegion": number,
  "returnReason": number
}
Regras:
- Nunca repita o mesmo índice em dois campos diferentes.
- Índices devem estar entre 0 e ${headers.length - 1}, ou -1.`;

      const indexedHeaders = headers.map((h, i) => `[${i}] ${String(h).slice(0, 50)}`);
      const userPrompt = `Plataforma selecionada: ${body.platform === "mercadolivre" ? "Mercado Livre" : "Shopee"}
Cabeçalhos com índice:
${indexedHeaders.join("\n")}

Amostra de até 3 linhas (anonimizadas):
${JSON.stringify(sampleRows)}`;

      const raw = await callLLM(provider, systemPrompt, userPrompt, true);
      const parsed = extractJsonObject(raw);

      const keys = [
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
      ] as const;

      const used = new Set<number>();
      const mapping: Record<string, number> = {};
      for (const k of keys) {
        const val = Number(parsed[k]);
        if (Number.isInteger(val) && val >= 0 && val < headers.length && !used.has(val)) {
          mapping[k] = val;
          used.add(val);
        } else {
          mapping[k] = -1;
        }
      }

      return new Response(
        JSON.stringify({ mapping, provider: provider.provider }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // =========================================================================
    // AÇÃO 2: Assistente de Réplica Técnica ao Suporte (exclusivo assinantes Pro)
    // =========================================================================
    if (action === "generate_reply") {
      // Verifica autenticação e status Pro no Supabase
      const authHeader = req.headers.get("authorization") ?? "";
      const token = authHeader.replace(/^Bearer\s+/i, "").trim();
      if (!token) {
        return new Response(
          JSON.stringify({ error: "Faça login com uma conta Pro para usar o Assistente de Réplica." }),
          { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const supabaseAdmin = createClient(
        Deno.env.get("SUPABASE_URL") ?? "",
        Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
      );

      const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token);
      if (userErr || !userData?.user) {
        return new Response(
          JSON.stringify({ error: "Sessão inválida ou expirada." }),
          { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const { data: profile } = await supabaseAdmin
        .from("profiles")
        .select("is_pro, pro_expires_at")
        .eq("id", userData.user.id)
        .maybeSingle();

      const isProActive =
        Boolean(profile?.is_pro) &&
        (!profile?.pro_expires_at || new Date(profile.pro_expires_at) > new Date());

      if (!isProActive) {
        return new Response(
          JSON.stringify({ error: "O Assistente de Réplica com IA é exclusivo para assinantes Pro." }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const supportResponse = String(body.supportResponse ?? "").trim().slice(0, 1500);
      if (supportResponse.length < 5) {
        return new Response(
          JSON.stringify({ error: "Cole a resposta do suporte do marketplace (mínimo 5 caracteres)." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const platformName = body.platform === "mercadolivre" ? "Mercado Livre" : "Shopee";
      const errorLabels = {
        frete: "cobrança indevida de frete / peso cubado",
        comissao: "comissão / tarifa cobrada acima do padrão do anúncio",
        devolucao: "retenção indevida em devolução/cancelamento sem culpa do vendedor",
      };

      const fmt = (n: number) =>
        Number(n || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

      const systemPrompt = `Você é um especialista em recuperação de valores e contestação financeira junto ao suporte do ${platformName} no Brasil.
Escreva uma réplica curta, educada, firme e objetiva em português do Brasil para o lojista copiar e colar diretamente no chat de suporte.
Regras obrigatórias:
- Use EXATAMENTE os valores informados no contexto. Nunca invente valores, leis ou números de protocolo.
- Rebata diretamente o argumento usado pelo atendente na resposta colada.
- Solicite escalonamento para análise financeira/auditoria de tarifas caso o atendente insista na recusa genérica.
- Máximo de 2 parágrafos curtos (até 900 caracteres), pronto para colar no chat sem markdown nem asteriscos.`;

      const userPrompt = `Dados exatos da auditoria:
- Marketplace: ${platformName}
- Pedido: #${body.item.order_id}
- SKU: ${body.item.sku}
- Tipo de divergência: ${errorLabels[body.item.error_type]}
- Valor esperado: ${fmt(body.item.expected_amount)}
- Valor cobrado: ${fmt(body.item.charged_amount)}
- Diferença a estornar: ${fmt(body.item.recoverable_amount)}

Resposta recebida do suporte do ${platformName}:
"${supportResponse}"

Gere a réplica pronta para enviar no chat:`;

      const replyText = (await callLLM(provider, systemPrompt, userPrompt, false)).trim();

      return new Response(
        JSON.stringify({ reply: replyText, provider: provider.provider }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    return new Response(
      JSON.stringify({ error: "Ação de IA inválida." }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("Erro ai-assistant:", err);
    return new Response(
      JSON.stringify({
        error: err instanceof Error ? err.message : "Erro ao processar solicitação de IA.",
      }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
