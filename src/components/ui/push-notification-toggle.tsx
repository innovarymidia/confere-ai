import { useEffect, useState } from "react";
import { Bell, BellOff, Share } from "lucide-react";
import {
  getExistingPushSubscription,
  getNotificationPermission,
  isPushSupported,
  needsIosStandaloneInstall,
  subscribeToPush,
  unsubscribeFromPush,
} from "@/lib/webPush";

interface PushNotificationToggleProps {
  userId: string | null;
  compact?: boolean;
  label?: string;
}

export function PushNotificationToggle({
  userId,
  compact = false,
  label = "Receber alerta quando o Pix for confirmado",
}: PushNotificationToggleProps) {
  const [supported] = useState(() => isPushSupported());
  const [iosNeedsInstall] = useState(() => needsIosStandaloneInstall());
  const [permission, setPermission] = useState(() => getNotificationPermission());
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!supported || !userId) return;
    let active = true;
    void getExistingPushSubscription().then((sub) => {
      if (active) setIsSubscribed(Boolean(sub));
    });
    return () => {
      active = false;
    };
  }, [supported, userId]);

  if (!userId) return null;

  if (iosNeedsInstall) {
    return (
      <div
        className={`rounded-[12px] border border-[#b9bbc6] bg-[#f3f3f7] text-left ${
          compact ? "p-3 mt-3" : "p-4"
        }`}
      >
        <p className="text-xs font-semibold text-[#000000] flex items-center gap-1.5">
          <Bell className="w-3.5 h-3.5 text-[#ff5900] shrink-0" />
          Alertas no iPhone/iPad (iOS 16.4+)
        </p>
        <p className="text-[11px] text-[#60646c] mt-1 leading-relaxed">
          Toque em{" "}
          <Share className="inline w-3 h-3 text-[#ff5900] -mt-0.5 mx-0.5" />
          <span className="font-medium text-[#000000]">Compartilhar</span> e
          escolha{" "}
          <span className="font-medium text-[#000000]">
            Adicionar à Tela de Início
          </span>{" "}
          para ativar notificações push.
        </p>
      </div>
    );
  }

  if (!supported) return null;

  const handleToggle = async () => {
    setFeedback(null);
    setLoading(true);
    try {
      if (isSubscribed) {
        const removed = await unsubscribeFromPush();
        if (removed) {
          setIsSubscribed(false);
          setFeedback("Alertas desativados neste dispositivo.");
        } else {
          setFeedback("Não foi possível desativar os alertas agora.");
        }
        return;
      }

      const res = await subscribeToPush(userId);
      setPermission(getNotificationPermission());
      if (res.ok) {
        setIsSubscribed(true);
        setFeedback("Alertas ativados neste dispositivo.");
      } else {
        setFeedback(res.message);
      }
    } finally {
      setLoading(false);
    }
  };

  if (compact) {
    return (
      <div className="mt-3 text-center">
        <button
          type="button"
          onClick={handleToggle}
          disabled={loading || permission === "denied"}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-[8px] border border-[#b9bbc6] bg-[#f3f3f7] hover:bg-[#e8e8ee] disabled:opacity-60 text-[11px] font-medium text-[#000000] transition cursor-pointer"
        >
          {isSubscribed ? (
            <>
              <BellOff className="w-3.5 h-3.5 text-[#60646c]" />
              <span>Alertas ativos (desativar)</span>
            </>
          ) : (
            <>
              <Bell className="w-3.5 h-3.5 text-[#ff5900]" />
              <span>{loading ? "Ativando..." : label}</span>
            </>
          )}
        </button>
        {feedback && (
          <p className="text-[11px] text-[#60646c] mt-1.5">{feedback}</p>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-[12px] bg-[#f3f3f7] border border-[#b9bbc6]">
      <div className="min-w-0">
        <p className="text-xs font-semibold text-[#000000] flex items-center gap-1.5">
          {isSubscribed ? (
            <Bell className="w-3.5 h-3.5 text-[#ff5900] shrink-0" />
          ) : (
            <BellOff className="w-3.5 h-3.5 text-[#60646c] shrink-0" />
          )}
          Notificações Push
        </p>
        <p className="text-[11px] text-[#60646c] mt-0.5 leading-relaxed">
          {permission === "denied"
            ? "As notificações estão bloqueadas nas configurações do seu navegador."
            : isSubscribed
            ? "Você receberá avisos instantâneos quando seu Pix ou assinatura for confirmada."
            : "Ative para ser avisado imediatamente quando o Pix for confirmado."}
        </p>
        {feedback && (
          <p className="text-[11px] text-[#000000] font-medium mt-1">
            {feedback}
          </p>
        )}
      </div>

      <button
        type="button"
        onClick={handleToggle}
        disabled={loading || permission === "denied"}
        className={`shrink-0 px-3.5 py-2 rounded-[8px] text-xs font-semibold transition cursor-pointer disabled:opacity-60 ${
          isSubscribed
            ? "border border-[#b9bbc6] bg-[#ffffff] text-[#000000] hover:border-[#000000]"
            : "bg-[#ff5900] hover:bg-[#e04f00] text-white"
        }`}
      >
        {loading
          ? "Aguarde..."
          : isSubscribed
          ? "Desativar alertas"
          : "Ativar alertas"}
      </button>
    </div>
  );
}

export default PushNotificationToggle;
