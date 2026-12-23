import { useEffect, lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { CookieConsentBanner } from "./components/ui/cookie-consent-banner";
import { ErrorBoundary } from "./components/ui/error-boundary";
import { PwaInstallBanner } from "./components/ui/pwa-install-banner";

const LandingPage = lazy(() => import("./pages/LandingPage"));
const AuditResultPage = lazy(() => import("./pages/AuditResultPage"));
const LoginPage = lazy(() => import("./pages/LoginPage"));
const HistoryPage = lazy(() => import("./pages/HistoryPage"));

function PageFallback() {
  return (
    <div className="min-h-dvh flex items-center justify-center bg-[#ffffff]">
      <div className="w-7 h-7 border-2 border-[#000000] border-t-transparent rounded-full animate-spin" />
    </div>
  );
}

function RouteMetaUpdater() {
  const { pathname } = useLocation();

  useEffect(() => {
    const isPrivateRoute = pathname.startsWith("/resultado/") || pathname === "/historico";

    if (pathname.startsWith("/resultado/")) {
      document.title = "Relatório de Auditoria | ConfereAI";
    } else if (pathname === "/historico") {
      document.title = "Minhas Conferências | ConfereAI";
    } else if (pathname === "/login") {
      document.title = "Entrar | ConfereAI";
    } else {
      document.title = "ConfereAI: Auditoria Financeira de Mercado Livre, Shopee e Amazon";
    }

    let robotsMeta = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (!robotsMeta) {
      robotsMeta = document.createElement("meta");
      robotsMeta.name = "robots";
      document.head.appendChild(robotsMeta);
    }
    robotsMeta.content = isPrivateRoute ? "noindex, nofollow" : "index, follow";
  }, [pathname]);

  return null;
}

function RoutedApp() {
  const { pathname } = useLocation();

  return (
    <>
      <RouteMetaUpdater />
      <ErrorBoundary key={pathname}>
        <Suspense fallback={<PageFallback />}>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/resultado/:id" element={<AuditResultPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/historico" element={<HistoryPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </ErrorBoundary>
      <CookieConsentBanner />
      <PwaInstallBanner />
    </>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <RoutedApp />
    </BrowserRouter>
  );
}

export default App;
