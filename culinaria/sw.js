/* Service worker do Nossa Mesa: abre offline.
   Rede primeiro (pega a versão nova quando há internet), cache como reserva.
   O Firebase (outra origem) NUNCA passa pelo cache.
   Ao mudar qualquer arquivo do app, subir a versão do CACHE: é o que avisa o app
   (que está aberto no celular) de que há versão nova — ele recarrega sozinho. */
var CACHE = "culinaria-v4";
var FICAM = [CACHE, "culinaria-fotos", "culinaria-share"]; // fotos e print compartilhado não são da versão: ficam
var ASSETS = [
  "./",
  "./index.html",
  "./styles.css",
  "./leitor.js",
  "./app.js",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      // "reload": a cópia do offline vem da rede, não do cache HTTP do navegador (que pode estar velho)
      return c.addAll(ASSETS.map(function (u) { return new Request(u, { cache: "reload" }); }));
    })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (k) { if (FICAM.indexOf(k) < 0) return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function (e) {
  var url = new URL(e.request.url);
  // Android: "Compartilhar → Nossa Mesa" (share_target do manifesto) chega aqui como POST com a imagem.
  // Guarda a imagem e abre o app, que lê o print (lerCompartilhado no app.js).
  if (e.request.method === "POST" && url.origin === self.location.origin && /\/compartilhar$/.test(url.pathname)) {
    e.respondWith(receberCompartilhado(e.request));
    return;
  }
  if (e.request.method !== "GET") return;
  if (url.origin !== self.location.origin) return;
  if (/\.json$/.test(url.pathname)) return; // dados nunca vêm do cache (só os arquivos do app)
  e.respondWith(
    // "no-cache": confere SEMPRE com o servidor. Sem isso o cache HTTP do navegador (o GitHub Pages manda
    // max-age=600) entregava a versão velha por até 10 min depois de publicar (dez/2026: "não mudou nada").
    fetch(url.href, { cache: "no-cache" }).then(function (res) {
      if (res && res.ok) {
        var copia = res.clone();
        caches.open(CACHE).then(function (c) { c.put(e.request, copia); }).catch(function () {});
      }
      return res;
    }).catch(function () {
      return caches.match(e.request).then(function (hit) {
        return hit || caches.match("./index.html");
      });
    })
  );
});

function receberCompartilhado(req) {
  var abrir = new URL("./?compartilhado=1", self.registration.scope).href;
  return req.formData().then(function (fd) {
    var f = fd.get("foto");
    if (!f || !f.size) return;
    return caches.open("culinaria-share").then(function (c) {
      return c.put("compartilhado", new Response(f, { headers: { "content-type": f.type || "image/jpeg" } }));
    });
  }).catch(function () {}).then(function () { return Response.redirect(abrir, 303); });
}
