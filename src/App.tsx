import { useEffect } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { LandingPage } from "./pages/LandingPage";
import { AuditResultPage } from "./pages/AuditResultPage";
import { LoginPage } from "./pages/LoginPage";
import { HistoryPage } from "./pages/HistoryPage";
import { CookieConsentBanner } from "./components/ui/cookie-consent-banner";
import { ErrorBoundary } from "./components/ui/error-boundary";

function RouteTitleUpdater() {
  const { pathname } = useLocation();

  useEffect(() => {
    if (pathname.startsWith("/resultado/")) {
      document.title = "Relatório de Auditoria | ConfereAI";
    } else if (pathname === "/historico") {
      document.title = "Minhas Conferências | ConfereAI";
    } else if (pathname === "/login") {
      document.title = "Entrar | ConfereAI";
    } else {
      document.title = "ConfereAI: Auditoria Financeira de Mercado Livre, Shopee e Amazon";
    }
  }, [pathname]);

  return null;
}

export function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <RouteTitleUpdater />
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/resultado/:id" element={<AuditResultPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/historico" element={<HistoryPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <CookieConsentBanner />
      </BrowserRouter>
    </ErrorBoundary>
  );
}

export default App;
