import { createClient } from "@supabase/supabase-js";

const rawUrl = (import.meta.env.VITE_SUPABASE_URL || "").trim();
const rawAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || "").trim();

export const isSupabaseConfigured =
  Boolean(rawUrl) &&
  Boolean(rawAnonKey) &&
  !rawUrl.includes("placeholder-project") &&
  !rawUrl.includes("seu-projeto") &&
  rawAnonKey !== "placeholder-anon-key" &&
  rawAnonKey !== "sua-anon-key-aqui";

const supabaseUrl = rawUrl || "https://placeholder-project.supabase.co";
const supabaseAnonKey = rawAnonKey || "placeholder-anon-key";

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

export function translateAuthError(
  err: unknown,
  configured: boolean = isSupabaseConfigured
): string {
  if (!configured) {
    return "Serviço de autenticação temporariamente indisponível neste ambiente. Tente novamente em instantes ou fale com o suporte.";
  }

  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof err === "object" && err !== null && "message" in err
        ? String((err as { message?: unknown }).message ?? "")
        : "";
  const lower = rawMsg.toLowerCase();

  if (
    lower.includes("failed to fetch") ||
    lower.includes("networkerror") ||
    lower.includes("load failed") ||
    lower.includes("fetch")
  ) {
    return "Não foi possível conectar ao servidor de autenticação. Verifique sua conexão com a internet e tente novamente.";
  }

  if (lower.includes("invalid login credentials")) {
    return "E-mail ou senha inválidos. Verifique seus dados ou solicite um link de acesso no e-mail.";
  }

  if (lower.includes("email not confirmed")) {
    return "Seu e-mail ainda não foi confirmado. Verifique sua caixa de entrada ou spam.";
  }

  if (lower.includes("rate limit") || lower.includes("for security purposes")) {
    return "Muitas tentativas em sequência. Aguarde alguns segundos antes de tentar novamente.";
  }

  if (lower.includes("invalid email") || lower.includes("unable to validate email")) {
    return "Digite um endereço de e-mail válido.";
  }

  if (lower.includes("signups not allowed") || lower.includes("user not found")) {
    return "Nenhuma conta encontrada para este e-mail. Verifique o endereço cadastrado na compra.";
  }

  return "Não foi possível autenticar no momento. Tente novamente em instantes.";
}
