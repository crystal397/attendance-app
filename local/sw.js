/*
 * 오프라인용 서비스 워커: 앱 파일(데이터 아님)을 폰에 담아 두고, 인터넷이 없어도 앱이 열리게 합니다.
 * 데이터는 store.js가 IndexedDB에 따로 저장하므로 여기서는 다루지 않습니다.
 *
 * 앱 파일을 고쳐서 다시 올릴 때는 아래 VERSION과 index.html의 APP_VERSION을 똑같이 바꿔 주세요.
 * 그래야 폰이 새 파일을 받아 갑니다(다 받으면 앱 위쪽에 ‘지금 적용’이 뜸).
 */
const VERSION = "2026-12-31.8";
const CACHE = "attendance-" + VERSION;
const FILES = [
  "./",
  "index.html",
  "store.js",
  "vendor/xlsx.full.min.js",
  "sounds/drumroll.mp3",
  "sounds/tada.mp3",
  "sounds/applause.mp3",
  "manifest.webmanifest",
  "icons/apple-touch-icon.png",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
];

self.addEventListener("install", (ev) => {
  ev.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (ev) => {
  ev.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith("attendance-") && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// 담아 둔 파일을 먼저 씁니다. 없으면 인터넷에서 받습니다.
self.addEventListener("fetch", (ev) => {
  const req = ev.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  ev.respondWith(
    caches.open(CACHE).then((c) => c.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      if (req.mode === "navigate") return c.match("index.html").then((page) => page || fetch(req));
      return fetch(req);
    })));
});
