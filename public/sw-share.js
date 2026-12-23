// Handler de Web Share Target para receber planilhas (.csv/.xlsx) via POST
const SHARE_CACHE_NAME = "confereai-share-target";
const SHARE_CACHE_KEY = "/__shared_file__";

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "POST" || url.pathname !== "/share-target") {
    return;
  }

  event.respondWith(
    (async () => {
      try {
        const formData = await event.request.formData();
        const file = formData.get("file");

        if (file instanceof File) {
          const cache = await caches.open(SHARE_CACHE_NAME);
          const buffer = await file.arrayBuffer();
          const response = new Response(buffer, {
            headers: {
              "Content-Type": file.type || "application/octet-stream",
              "X-Share-Filename": encodeURIComponent(file.name),
            },
          });
          await cache.put(SHARE_CACHE_KEY, response);
          return Response.redirect("/?shared=1", 303);
        }
      } catch {
        // Redireciona mesmo em caso de erro para evitar tela quebrada
      }
      return Response.redirect("/", 303);
    })()
  );
});
