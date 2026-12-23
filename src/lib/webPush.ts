import { supabase } from "./supabaseClient";

export type PushSubscribeResult =
  | { ok: true; subscription: PushSubscription }
  | {
      ok: false;
      reason:
        | "unsupported"
        | "ios_standalone_required"
        | "missing_vapid_key"
        | "permission_denied"
        | "unauthenticated"
        | "error";
      message: string;
    };

export function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "Notification" in window &&
    "serviceWorker" in navigator &&
    "PushManager" in window
  );
}

export function isIosDevice(): boolean {
  if (typeof window === "undefined") return false;
  return /iPad|iPhone|iPod/.test(window.navigator.userAgent);
}

export function isStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    nav.standalone === true
  );
}

export function needsIosStandaloneInstall(): boolean {
  return isIosDevice() && !isStandaloneMode();
}

export function getNotificationPermission(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  return Notification.permission;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const cleaned = base64String.trim();
  const padding = "=".repeat((4 - (cleaned.length % 4)) % 4);
  const base64 = (cleaned + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function arrayBufferToBase64Url(buffer: ArrayBuffer | null): string {
  if (!buffer) return "";
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export async function getExistingPushSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null;
  try {
    const registration = await navigator.serviceWorker.ready;
    return await registration.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function subscribeToPush(userId: string): Promise<PushSubscribeResult> {
  if (needsIosStandaloneInstall()) {
    return {
      ok: false,
      reason: "ios_standalone_required",
      message:
        "No iPhone/iPad (iOS 16.4+), adicione o app à Tela de Início para ativar alertas.",
    };
  }

  if (!isPushSupported()) {
    return {
      ok: false,
      reason: "unsupported",
      message: "Seu navegador não suporta notificações push.",
    };
  }

  if (!userId) {
    return {
      ok: false,
      reason: "unauthenticated",
      message: "Faça login para ativar os alertas na sua conta.",
    };
  }

  const vapidPublicKey = (import.meta.env.VITE_VAPID_PUBLIC_KEY ?? "").trim();
  if (!vapidPublicKey) {
    return {
      ok: false,
      reason: "missing_vapid_key",
      message: "Notificações ainda não estão configuradas neste ambiente.",
    };
  }

  try {
    // Solicitação disparada exclusivamente por gesto do usuário
    const permission =
      Notification.permission === "granted"
        ? "granted"
        : await Notification.requestPermission();

    if (permission !== "granted") {
      return {
        ok: false,
        reason: "permission_denied",
        message: "Permissão negada. Libere as notificações nas configurações do navegador.",
      };
    }

    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();

    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
    }

    const p256dh = arrayBufferToBase64Url(subscription.getKey("p256dh"));
    const auth = arrayBufferToBase64Url(subscription.getKey("auth"));

    if (!p256dh || !auth) {
      return {
        ok: false,
        reason: "error",
        message: "Não foi possível gerar as chaves de notificação deste dispositivo.",
      };
    }

    const { error } = await supabase.from("push_subscriptions").upsert(
      {
        user_id: userId,
        endpoint: subscription.endpoint,
        p256dh,
        auth,
        user_agent: navigator.userAgent.slice(0, 255),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "endpoint" }
    );

    if (error) {
      return {
        ok: false,
        reason: "error",
        message: "Não foi possível salvar suas preferências de alerta.",
      };
    }

    return { ok: true, subscription };
  } catch {
    return {
      ok: false,
      reason: "error",
      message: "Erro ao ativar notificações neste dispositivo.",
    };
  }
}

export async function unsubscribeFromPush(): Promise<boolean> {
  if (!isPushSupported()) return false;
  try {
    const registration = await navigator.serviceWorker.ready;
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) return true;

    const endpoint = subscription.endpoint;
    await subscription.unsubscribe();
    await supabase.from("push_subscriptions").delete().eq("endpoint", endpoint);
    return true;
  } catch {
    return false;
  }
}
