// Service worker do Alerta de Fila.
// Se mudar qualquer arquivo do app, troque o número da versão abaixo.
var CACHE = "alerta-fila-v1";
var ARQUIVOS = [
  "./",
  "./index.html",
  "./style.css",
  "./script.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./icons/favicon-32.png"
];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) { return c.addAll(ARQUIVOS); })
  );
  self.skipWaiting();
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (nomes) {
      return Promise.all(nomes.filter(function (n) { return n !== CACHE; })
        .map(function (n) { return caches.delete(n); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);

  // Fontes do Google: tenta rede, guarda cópia para usar offline.
  if (url.hostname.indexOf("fonts.g") === 0) {
    e.respondWith(
      caches.open(CACHE).then(function (c) {
        return fetch(req).then(function (r) { c.put(req, r.clone()); return r; })
          .catch(function () { return c.match(req); });
      })
    );
    return;
  }

  // Arquivos do app: usa o cache primeiro (abre rápido e offline).
  if (url.origin === location.origin) {
    e.respondWith(
      caches.match(req).then(function (hit) { return hit || fetch(req); })
    );
  }
});
