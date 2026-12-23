import { useEffect, useState } from "react";
import { Download, Share, WifiOff, X } from "lucide-react";

const PWA_DISMISSED_KEY = "confereai_pwa_dismissed";
const COOKIE_CONSENT_KEY = "confereai_cookie_consent";

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

function isStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    nav.standalone === true
  );
}

function isIosSafari(): boolean {
  if (typeof window === "undefined") return false;
  const ua = window.navigator.userAgent;
  const isIos = /iPad|iPhone|iPod/.test(ua);
  const isWebKit = /WebKit/.test(ua);
  const isOtherIosBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
  return isIos && isWebKit && !isOtherIosBrowser;
}

function hasCookieConsent(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return Boolean(localStorage.getItem(COOKIE_CONSENT_KEY));
  } catch {
    return true;
  }
}

function isPwaDismissed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(PWA_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

export function PwaInstallBanner() {
  const [isOffline, setIsOffline] = useState(() =>
    typeof navigator !== "undefined" ? !navigator.onLine : false
  );
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [showIosGuide, setShowIosGuide] = useState(
    () => !isStandaloneMode() && !isPwaDismissed() && isIosSafari()
  );
  const [dismissed, setDismissed] = useState(isPwaDismissed);
  const [cookieAccepted, setCookieAccepted] = useState(hasCookieConsent);

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  useEffect(() => {
    if (cookieAccepted) return;
    const interval = window.setInterval(() => {
      if (hasCookieConsent()) {
        setCookieAccepted(true);
        window.clearInterval(interval);
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [cookieAccepted]);

  useEffect(() => {
    if (isStandaloneMode() || dismissed) return;

    const handleBeforeInstall = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setShowIosGuide(false);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstall);
    window.addEventListener("appinstalled", handleAppInstalled);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, [dismissed]);

  const handleDismiss = () => {
    try {
      localStorage.setItem(PWA_DISMISSED_KEY, "1");
    } catch {
      // Ignora erro de storage
    }
    setDismissed(true);
    setDeferredPrompt(null);
    setShowIosGuide(false);
  };

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === "accepted") {
      setDeferredPrompt(null);
    } else {
      handleDismiss();
    }
  };

  const shouldShowInstall =
    !dismissed &&
    cookieAccepted &&
    !isStandaloneMode() &&
    (Boolean(deferredPrompt) || showIosGuide);

  return (
    <>
      {isOffline && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-0 inset-x-0 z-50 bg-[#000000] text-[#ffffff] px-4 py-2 text-xs font-medium flex items-center justify-center gap-2 pt-[max(0.5rem,env(safe-area-inset-top))]"
        >
          <WifiOff className="w-3.5 h-3.5 text-[#ff5900] shrink-0" />
          <span>Você está offline. Alguns recursos exigem conexão.</span>
        </div>
      )}

      {shouldShowInstall && (
        <aside
          aria-label="Instalar aplicativo ConfereAI"
          className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-6 sm:max-w-sm z-40 bg-[#ffffff] border border-[#b9bbc6] rounded-[12px] p-4 shadow-modal text-left mb-[env(safe-area-inset-bottom)]"
        >
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-[8px] bg-[#f3f3f7] border border-[#b9bbc6] flex items-center justify-center shrink-0">
              <img
                src="/pwa-192x192.png"
                alt="ConfereAI"
                className="w-6 h-6 rounded-[4px]"
              />
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs font-semibold text-[#000000] tracking-[-0.01em]">
                  Instalar ConfereAI
                </p>
                <button
                  type="button"
                  onClick={handleDismiss}
                  aria-label="Fechar aviso de instalação"
                  className="text-[#60646c] hover:text-[#000000] p-0.5 -m-0.5 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {deferredPrompt ? (
                <>
                  <p className="text-xs text-[#60646c] mt-1 leading-relaxed">
                    Acesse suas auditorias direto da tela inicial e compartilhe planilhas com um toque.
                  </p>
                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleInstall}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[8px] bg-[#ff5900] hover:bg-[#e04f00] text-white text-xs font-semibold tracking-[-0.01em] transition cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Instalar app
                    </button>
                    <button
                      type="button"
                      onClick={handleDismiss}
                      className="text-[11px] text-[#60646c] hover:text-[#000000] px-2 py-1 cursor-pointer"
                    >
                      Agora não
                    </button>
                  </div>
                </>
              ) : (
                <p className="text-xs text-[#60646c] mt-1 leading-relaxed">
                  No Safari, toque em{" "}
                  <Share className="inline w-3.5 h-3.5 text-[#ff5900] -mt-0.5 mx-0.5" />
                  <span className="font-medium text-[#000000]">Compartilhar</span>{" "}
                  e depois em{" "}
                  <span className="font-medium text-[#000000]">
                    Adicionar à Tela de Início
                  </span>
                  .
                </p>
              )}
            </div>
          </div>
        </aside>
      )}
    </>
  );
}

export default PwaInstallBanner;
