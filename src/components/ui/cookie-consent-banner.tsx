import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { Cookie, ShieldCheck } from "lucide-react";
import { PrivacyModal } from "./privacy-modal";

const COOKIE_CONSENT_KEY = "confereai_cookie_consent";
const GOOGLE_FONTS_LINK_ID = "confereai-google-fonts";
const GOOGLE_FONTS_HREF =
  "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap";

function loadGoogleFontsOnce(): void {
  if (typeof document === "undefined") return;
  if (document.getElementById(GOOGLE_FONTS_LINK_ID)) return;
  const link = document.createElement("link");
  link.id = GOOGLE_FONTS_LINK_ID;
  link.rel = "stylesheet";
  link.href = GOOGLE_FONTS_HREF;
  document.head.appendChild(link);
}

export function CookieConsentBanner() {
  const { pathname } = useLocation();
  const isResultRoute = pathname.startsWith("/resultado/");
  const [isVisible, setIsVisible] = useState(() => {
    if (typeof window === "undefined") return false;
    try {
      return !localStorage.getItem(COOKIE_CONSENT_KEY);
    } catch {
      return false;
    }
  });
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);

  useEffect(() => {
    if (!isVisible) {
      loadGoogleFontsOnce();
    }
  }, [isVisible]);

  const handleConsent = (type: "essential") => {
    try {
      localStorage.setItem(COOKIE_CONSENT_KEY, type);
    } catch {
      // Ignora
    }
    loadGoogleFontsOnce();
    setIsVisible(false);
  };

  if (!isVisible) {
    return <PrivacyModal isOpen={isPrivacyOpen} onClose={() => setIsPrivacyOpen(false)} />;
  }

  return (
    <>
      <aside
        aria-label="Aviso de Privacidade e Cookies"
        className={`fixed left-4 right-4 sm:left-auto sm:right-6 sm:max-w-md z-50 bg-[#ffffff] border border-[#b9bbc6] rounded-[12px] p-5 shadow-modal text-left animate-in fade-in slide-in-from-bottom-4 duration-300 ${
          isResultRoute
            ? "bottom-[calc(5.25rem+env(safe-area-inset-bottom))] md:bottom-4"
            : "bottom-[max(1rem,env(safe-area-inset-bottom))]"
        }`}
      >
        <div className="flex items-start gap-3">
          <div className="w-8 h-8 rounded-[8px] bg-[#f3f3f7] border border-[#b9bbc6] flex items-center justify-center text-[#ff5900] shrink-0 mt-0.5">
            <Cookie className="w-4 h-4" />
          </div>

          <div className="space-y-1.5 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-semibold text-[#000000] tracking-[-0.01em]">
                Privacidade e Armazenamento Essencial (LGPD)
              </span>
              <ShieldCheck className="w-3.5 h-3.5 text-[#ff5900]" />
            </div>

            <p className="text-xs text-[#60646c] leading-relaxed tracking-[-0.01em]">
              Utilizamos apenas cookies e armazenamento local estritamente essenciais para autenticação segura e funcionamento dos relatórios. Não utilizamos rastreadores de publicidade.
            </p>

            <div className="pt-2 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleConsent("essential")}
                className="px-3.5 py-1.5 rounded-[8px] bg-[#ff5900] hover:bg-[#e04f00] text-white text-xs font-semibold tracking-[-0.01em] transition cursor-pointer"
              >
                Entendi
              </button>

              <button
                type="button"
                onClick={() => setIsPrivacyOpen(true)}
                className="text-[11px] text-[#60646c] hover:text-[#000000] underline ml-auto cursor-pointer"
              >
                Política de Privacidade
              </button>
            </div>
          </div>
        </div>
      </aside>

      <PrivacyModal isOpen={isPrivacyOpen} onClose={() => setIsPrivacyOpen(false)} />
    </>
  );
}

export default CookieConsentBanner;
