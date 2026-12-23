// Handler de Web Push para notificações (ex.: confirmação de Pix/pagamento)
const DEFAULT_ICON = "/pwa-192x192.png";
const DEFAULT_BADGE = "/favicon-48x48.png";

function resolveSafeUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.startsWith("/") || rawUrl.startsWith("//")) {
    return "/";
  }
  return rawUrl;
}

self.addEventListener("push", (event) => {
  let payload = {
    title: "ConfereAI",
    body: "Você tem uma nova atualização na sua conta.",
    url: "/",
    tag: "confereai-general",
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") {
        payload = {
          title: typeof parsed.title === "string" && parsed.title ? parsed.title : payload.title,
          body: typeof parsed.body === "string" && parsed.body ? parsed.body : payload.body,
          url: resolveSafeUrl(parsed.url),
          tag: typeof parsed.tag === "string" && parsed.tag ? parsed.tag : payload.tag,
        };
      }
    } catch {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: DEFAULT_ICON,
      badge: DEFAULT_BADGE,
      tag: payload.tag,
      renotify: false,
      data: { url: payload.url },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = resolveSafeUrl(event.notification?.data?.url);

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });

      for (const client of windowClients) {
        if ("focus" in client) {
          try {
            if ("navigate" in client) {
              await client.navigate(targetUrl);
            }
            return await client.focus();
          } catch {
            // Continua para abrir nova janela se falhar
          }
        }
      }

      if (self.clients.openWindow) {
        return await self.clients.openWindow(targetUrl);
      }
    })()
  );
});
