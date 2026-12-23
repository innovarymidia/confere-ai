import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { getCorsHeaders, jsonResponse } from "../_shared/cors.ts";

interface CheckoutRequest {
  fullName: string;
  email?: string;
  whatsapp: string;
  cpfCnpj: string;
  auditId?: string;
  claimToken?: string;
  planId?: "pro" | "escala" | string;
  billing?: "monthly" | "yearly";
  paymentMethod?: "PIX" | "PIX_SINGLE" | "CREDIT_CARD";
}

function isValidCpf(cpf: string): boolean {
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(cpf[i]) * (10 - i);
  let check = (sum * 10) % 11;
  if (check === 10) check = 0;
  if (check !== Number(cpf[9])) return false;

  sum = 0;
  for (let i = 0; i < 10; i++) sum += Number(cpf[i]) * (11 - i);
  check = (sum * 10) % 11;
  if (check === 10) check = 0;
  return check === Number(cpf[10]);
}

function isValidCnpj(cnpj: string): boolean {
  if (cnpj.length !== 14 || /^(\d)\1{13}$/.test(cnpj)) return false;
  const calc = (base: string, weights: number[]) => {
    const sum = weights.reduce((acc, w, idx) => acc + Number(base[idx]) * w, 0);
    const rem = sum % 11;
    return rem < 2 ? 0 : 11 - rem;
  };
  const d1 = calc(cnpj, [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  if (d1 !== Number(cnpj[12])) return false;
  const d2 = calc(cnpj, [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
  return d2 === Number(cnpj[13]);
}

function isValidCpfCnpj(doc: string): boolean {
  return doc.length === 11 ? isValidCpf(doc) : doc.length === 14 ? isValidCnpj(doc) : false;
}

serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    // 1. Exige sessão autenticada (elimina pré-sequestro de conta e oráculo de senha)
    const authHeader = req.headers.get("authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) {
      return jsonResponse(
        { error: "Faça login ou crie sua conta antes de finalizar o pagamento.", code: "UNAUTHORIZED" },
        401,
        corsHeaders
      );
    }

    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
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

    if (!asaasApiKey || !asaasApiKey.startsWith("$aact_")) {
      console.error("create-checkout: ASAAS_API_KEY ausente ou com formato inválido.");
      return jsonResponse(
        { error: "Gateway de pagamentos indisponível no momento.", code: "GATEWAY_CONFIG_ERROR" },
        503,
        corsHeaders
      );
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);
    const { data: authData, error: authErr } = await supabaseAdmin.auth.getUser(token);
    if (authErr || !authData?.user) {
      return jsonResponse(
        { error: "Sessão inválida ou expirada. Faça login novamente.", code: "UNAUTHORIZED" },
        401,
        corsHeaders
      );
    }

    const userId = authData.user.id;
    const authEmail = (authData.user.email ?? "").trim().toLowerCase();

    const body: CheckoutRequest = await req.json();
    const fullName = body.fullName?.trim();
    const email = authEmail || body.email?.trim().toLowerCase() || "";
    const whatsapp = body.whatsapp?.replace(/\D/g, "");
    const cpfCnpj = body.cpfCnpj?.replace(/\D/g, "");
    const auditId = body.auditId?.trim() || "direct";
    const claimToken = body.claimToken?.trim() || null;
    const planId = body.planId === "escala" ? "escala" : "pro";
    const billing = body.billing === "yearly" ? "yearly" : "monthly";
    const paymentMethod: "PIX" | "PIX_SINGLE" | "CREDIT_CARD" =
      body.paymentMethod === "CREDIT_CARD"
        ? "CREDIT_CARD"
        : body.paymentMethod === "PIX_SINGLE"
          ? "PIX_SINGLE"
          : "PIX";

    if (!fullName || !email || !cpfCnpj || !whatsapp) {
      return jsonResponse(
        { error: "Preencha nome, e-mail, WhatsApp e CPF/CNPJ.", code: "INVALID_INPUT" },
        400,
        corsHeaders
      );
    }

    if (fullName.length > 150 || email.length > 150) {
      return jsonResponse(
        { error: "Nome ou e-mail excede o tamanho máximo permitido.", code: "INVALID_INPUT" },
        400,
        corsHeaders
      );
    }

    const emailRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
    if (!emailRegex.test(email)) {
      return jsonResponse(
        { error: "Endereço de e-mail com formato inválido.", code: "INVALID_EMAIL" },
        400,
        corsHeaders
      );
    }

    if (!isValidCpfCnpj(cpfCnpj)) {
      return jsonResponse(
        { error: "CPF ou CNPJ inválido. Confira os dígitos digitados.", code: "INVALID_DOCUMENT" },
        400,
        corsHeaders
      );
    }

    if (whatsapp.length < 10 || whatsapp.length > 11) {
      return jsonResponse(
        { error: "WhatsApp deve conter DDD e número válido (10 ou 11 dígitos).", code: "INVALID_PHONE" },
        400,
        corsHeaders
      );
    }

    // 2 e 3. Executa verificação de CPF/CNPJ e carga do perfil em paralelo
    const [{ data: cpfOwner }, { data: currentProfile }] = await Promise.all([
      supabaseAdmin
        .from("profiles")
        .select("id")
        .eq("cpf_cnpj", cpfCnpj)
        .neq("id", userId)
        .maybeSingle(),
      supabaseAdmin
        .from("profiles")
        .select("id, asaas_customer_id, asaas_subscription_id, subscription_status, is_pro, plan_id, pro_expires_at")
        .eq("id", userId)
        .maybeSingle(),
    ]);

    if (cpfOwner?.id) {
      return jsonResponse(
        {
          error: "Este CPF/CNPJ já está vinculado a outra conta. Caso precise de ajuda, fale com o suporte.",
          code: "DOCUMENT_IN_USE",
        },
        409,
        corsHeaders
      );
    }

    const hasActivePeriod =
      Boolean(currentProfile?.is_pro) &&
      (!currentProfile?.pro_expires_at || new Date(currentProfile.pro_expires_at).getTime() > Date.now());

    if (
      hasActivePeriod &&
      currentProfile?.subscription_status === "active" &&
      currentProfile?.plan_id === planId
    ) {
      return jsonResponse(
        {
          error: "Você já possui uma assinatura ativa neste plano.",
          code: "ALREADY_SUBSCRIBED",
        },
        409,
        corsHeaders
      );
    }

    // Vincula auditoria anônima somente se o claimToken corresponder
    if (auditId && auditId !== "direct" && claimToken) {
      await supabaseAdmin
        .from("audits")
        .update({ user_id: userId })
        .eq("id", auditId)
        .eq("claim_token", claimToken)
        .is("user_id", null);
    }

    // 4. Cria ou recupera cliente no Asaas
    let asaasCustomerId = currentProfile?.asaas_customer_id ?? null;

    if (!asaasCustomerId) {
      const customerRes = await fetch(`${asaasBaseUrl}/customers`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          access_token: asaasApiKey,
        },
        body: JSON.stringify({
          name: fullName,
          email,
          cpfCnpj,
          mobilePhone: whatsapp,
          externalReference: userId,
          notificationDisabled: false,
        }),
      });

      const customerText = await customerRes.text();
      let customerJson: Record<string, any> = {};
      try {
        customerJson = JSON.parse(customerText);
      } catch {
        // Ignora erro de parse
      }

      if (!customerRes.ok || !customerJson.id) {
        console.error("create-checkout: erro cliente Asaas:", customerRes.status, customerText.slice(0, 300));
        const safeMsg = customerJson?.errors?.[0]?.description || "Não foi possível validar seus dados cadastrais no gateway.";
        return jsonResponse({ error: safeMsg, code: "CUSTOMER_CREATE_FAILED" }, 400, corsHeaders);
      }
      asaasCustomerId = customerJson.id;
    }

    // Atualiza dados cadastrais no profile
    await supabaseAdmin
      .from("profiles")
      .update({
        full_name: fullName,
        cpf_cnpj: cpfCnpj,
        whatsapp,
        asaas_customer_id: asaasCustomerId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", userId);

    // 5. Tabela oficial de preços (sempre definida server-side)
    const todayStr = new Date().toISOString().split("T")[0];
    let subscriptionValue = 67.0;
    let subscriptionCycle = "MONTHLY";
    let subscriptionDescription = "ConfereAI Pro Seller Mensal: Auditoria de Vendas";

    if (planId === "escala") {
      if (billing === "yearly") {
        subscriptionValue = 1416.0;
        subscriptionCycle = "YEARLY";
        subscriptionDescription = "ConfereAI Operacao Escala Anual: 19% OFF";
      } else {
        subscriptionValue = 147.0;
        subscriptionCycle = "MONTHLY";
        subscriptionDescription = "ConfereAI Operacao Escala Mensal: Ate 5 Lojas";
      }
    } else if (billing === "yearly") {
      subscriptionValue = 648.0;
      subscriptionCycle = "YEARLY";
      subscriptionDescription = "ConfereAI Pro Seller Anual: 19% OFF";
    }

    const externalRef = `${userId}:${auditId}:${billing}:${planId}`;

    // 5A. Pix Avulso
    if (paymentMethod === "PIX_SINGLE") {
      const singlePaymentRes = await fetch(`${asaasBaseUrl}/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          access_token: asaasApiKey,
        },
        body: JSON.stringify({
          customer: asaasCustomerId,
          billingType: "PIX",
          value: subscriptionValue,
          dueDate: todayStr,
          description: `${subscriptionDescription} (Pagamento Avulso)`,
          externalReference: externalRef,
        }),
      });

      const singlePaymentText = await singlePaymentRes.text();
      let singlePaymentJson: Record<string, any> = {};
      try {
        singlePaymentJson = JSON.parse(singlePaymentText);
      } catch {
        console.error("create-checkout: resposta inválida pagamento Pix:", singlePaymentRes.status, singlePaymentText.slice(0, 300));
        return jsonResponse({ error: "Erro ao comunicar com o gateway de pagamento.", code: "PAYMENT_CREATE_FAILED" }, 502, corsHeaders);
      }

      if (!singlePaymentRes.ok || !singlePaymentJson.id) {
        console.error("create-checkout: erro pagamento Pix:", singlePaymentRes.status, singlePaymentText.slice(0, 300));
        return jsonResponse(
          { error: singlePaymentJson?.errors?.[0]?.description || "Erro ao criar cobrança Pix.", code: "PAYMENT_CREATE_FAILED" },
          400,
          corsHeaders
        );
      }

      const pixRes = await fetch(`${asaasBaseUrl}/payments/${singlePaymentJson.id}/pixQrCode`, {
        headers: { access_token: asaasApiKey },
      });
      const pixText = await pixRes.text();
      let pixJson: Record<string, any> = {};
      try {
        pixJson = JSON.parse(pixText);
      } catch {
        console.error("create-checkout: resposta inválida QR Pix:", pixRes.status, pixText.slice(0, 300));
        return jsonResponse({ error: "Erro ao gerar QR Code Pix.", code: "PIX_QR_FAILED" }, 502, corsHeaders);
      }

      if (!pixRes.ok || !pixJson.encodedImage) {
        console.error("create-checkout: erro QR Pix:", pixRes.status, pixText.slice(0, 300));
        return jsonResponse({ error: "Não foi possível gerar o QR Code Pix.", code: "PIX_QR_FAILED" }, 502, corsHeaders);
      }

      return jsonResponse(
        {
          userId,
          paymentMethod,
          qrCodeBase64: pixJson.encodedImage,
          copyPaste: pixJson.payload,
          expirationDate: pixJson.expirationDate,
          invoiceUrl: singlePaymentJson.invoiceUrl ?? null,
        },
        200,
        corsHeaders
      );
    }

    // 5B. Assinatura Recorrente: cancela assinatura pendente/inativa anterior para não acumular órfãs
    const previousSubId = currentProfile?.asaas_subscription_id as string | null;
    if (previousSubId && !hasActivePeriod) {
      await fetch(`${asaasBaseUrl}/subscriptions/${encodeURIComponent(previousSubId)}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", access_token: asaasApiKey },
      }).catch((err) => console.error("create-checkout: falha ao limpar assinatura pendente anterior:", err));
    }

    const asaasBillingType = paymentMethod === "CREDIT_CARD" ? "CREDIT_CARD" : "PIX";
    const subscriptionRes = await fetch(`${asaasBaseUrl}/subscriptions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        access_token: asaasApiKey,
      },
      body: JSON.stringify({
        customer: asaasCustomerId,
        billingType: asaasBillingType,
        value: subscriptionValue,
        nextDueDate: todayStr,
        cycle: subscriptionCycle,
        description: subscriptionDescription,
        externalReference: externalRef,
      }),
    });

    const subscriptionText = await subscriptionRes.text();
    let subscriptionJson: Record<string, any> = {};
    try {
      subscriptionJson = JSON.parse(subscriptionText);
    } catch {
      console.error("create-checkout: resposta inválida assinatura:", subscriptionRes.status, subscriptionText.slice(0, 300));
      return jsonResponse({ error: "Erro ao comunicar com o gateway de pagamento.", code: "SUBSCRIPTION_CREATE_FAILED" }, 502, corsHeaders);
    }

    if (!subscriptionRes.ok || !subscriptionJson.id) {
      console.error("create-checkout: erro assinatura:", subscriptionRes.status, subscriptionText.slice(0, 300));
      return jsonResponse(
        { error: subscriptionJson?.errors?.[0]?.description || "Erro ao criar assinatura.", code: "SUBSCRIPTION_CREATE_FAILED" },
        400,
        corsHeaders
      );
    }

    // Só sobrescreve asaas_subscription_id imediatamente se o usuário ainda não tiver assinatura ativa (upgrade sobrescreve na confirmação do webhook)
    if (!hasActivePeriod) {
      await supabaseAdmin
        .from("profiles")
        .update({ asaas_subscription_id: subscriptionJson.id })
        .eq("id", userId);
    }

    const paymentsRes = await fetch(`${asaasBaseUrl}/subscriptions/${subscriptionJson.id}/payments`, {
      headers: { access_token: asaasApiKey },
    });
    const paymentsText = await paymentsRes.text();
    let paymentsJson: Record<string, any> = {};
    try {
      paymentsJson = JSON.parse(paymentsText);
    } catch {
      console.error("create-checkout: resposta inválida cobranças:", paymentsRes.status, paymentsText.slice(0, 300));
      return jsonResponse({ error: "Erro ao buscar cobrança inicial.", code: "PAYMENT_FETCH_FAILED" }, 502, corsHeaders);
    }

    const firstPayment = paymentsJson?.data?.[0];
    const firstPaymentId = firstPayment?.id;
    if (!firstPaymentId) {
      return jsonResponse({ error: "Cobrança inicial não encontrada na assinatura.", code: "PAYMENT_NOT_FOUND" }, 502, corsHeaders);
    }

    if (paymentMethod === "CREDIT_CARD") {
      const invoiceUrl = firstPayment?.invoiceUrl;
      if (!invoiceUrl) {
        return jsonResponse({ error: "Link seguro de pagamento não disponível.", code: "INVOICE_URL_MISSING" }, 502, corsHeaders);
      }

      return jsonResponse(
        {
          userId,
          paymentMethod,
          invoiceUrl,
        },
        200,
        corsHeaders
      );
    }

    const pixRes = await fetch(`${asaasBaseUrl}/payments/${firstPaymentId}/pixQrCode`, {
      headers: { access_token: asaasApiKey },
    });
    const pixText = await pixRes.text();
    let pixJson: Record<string, any> = {};
    try {
      pixJson = JSON.parse(pixText);
    } catch {
      console.error("create-checkout: resposta inválida QR Pix assinatura:", pixRes.status, pixText.slice(0, 300));
      return jsonResponse({ error: "Erro ao gerar QR Code Pix.", code: "PIX_QR_FAILED" }, 502, corsHeaders);
    }

    if (!pixRes.ok || !pixJson.encodedImage) {
      console.error("create-checkout: erro QR Pix assinatura:", pixRes.status, pixText.slice(0, 300));
      return jsonResponse({ error: "Não foi possível gerar o QR Code Pix.", code: "PIX_QR_FAILED" }, 502, corsHeaders);
    }

    return jsonResponse(
      {
        userId,
        paymentMethod,
        qrCodeBase64: pixJson.encodedImage,
        copyPaste: pixJson.payload,
        expirationDate: pixJson.expirationDate,
        invoiceUrl: firstPayment?.invoiceUrl ?? null,
      },
      200,
      corsHeaders
    );
  } catch (err) {
    console.error("Erro create-checkout:", err);
    return jsonResponse(
      { error: "Erro interno ao iniciar pagamento. Tente novamente.", code: "INTERNAL_ERROR" },
      500,
      corsHeaders
    );
  }
});
