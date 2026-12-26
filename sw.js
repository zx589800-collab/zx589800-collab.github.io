// ==========================================================
// GLOBAL AR HUNT V11.5 - 同網域模組網路優先、全拆分模組預快取與舊快取清理 (sw.js)
// 1. 快取命名空間升級至 V11.5，啟用時自動清除所有舊版快取避免模組版本殘留
// 2. install 階段採容錯非阻塞預快取（Promise.allSettled），納入全部 V11.5 拆分模組與 pixel_icons.js、小寫 icon-512.png
// 3. 網路優先策略涵蓋 .js / .css / .html / .json / .png，離線回退具備導航頁備援與防呆回應避免 SW 拋錯
// ==========================================================
const CACHE_NAME = "ar-hunt-v11.5-r1";

const CORE_PRECACHE_URLS = [
  "./",
  "./index.html",
  "./style.css?v=11.5",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png",
  "./pixel_icons.js?v=11.5",
  "./utils.js?v=11.5",
  "./state.js?v=11.5",
  "./i18n.js?v=11.5",
  "./audio.js?v=11.5",
  "./ads.js?v=11.5",
  "./analytics.js?v=11.5",
  "./anticheat.js?v=11.5",
  "./geo_region.js?v=11.5",
  "./weapons_data.js?v=11.5",
  "./items_data.js?v=11.5",
  "./apparel_data.js?v=11.5",
  "./skins_data.js?v=11.5",
  "./parks_data.js?v=11.5",
  "./buildings.js?v=11.5",
  "./zombie_sites_data.js?v=11.5",
  "./road_events.js?v=11.5",
  "./mob_ai.js?v=11.5",
  "./dungeon.js?v=11.5",
  "./zombie_mode.js?v=11.5",
  "./party.js?v=11.5",
  "./custom_room.js?v=11.5",
  "./shop.js?v=11.5",
  "./skin_ui.js?v=11.5",
  "./missions.js?v=11.5",
  "./bag_ui.js?v=11.5",
  "./armory_ui.js?v=11.5",
  "./dev_tools.js?v=11.5",
  "./tutorial.js?v=11.5",
  "./sensors.js?v=11.5",
  "./vision_ai.js?v=11.5",
  "./ai_matcher.js?v=11.5",
  "./gamepad.js?v=11.5",
  "./map.js?v=11.5",
  "./radar.js?v=11.5",
  "./scene3d.js?v=11.5",
  "./shells_3d.js?v=11.5",
  "./characters_3d.js?v=11.5",
  "./vehicles_crates_3d.js?v=11.5",
  "./weapons_3d_specs.js?v=11.5",
  "./weapons_3d_builders.js?v=11.5",
  "./weapons_3d.js?v=11.5",
  "./action_fx.js?v=11.5",
  "./weapons_fx.js?v=11.5",
  "./sprites.js?v=11.5",
  "./renderer.js?v=11.5",
  "./world_spawner.js?v=11.5",
  "./combat_pvp.js?v=11.5",
  "./hud_ui.js?v=11.5",
  "./game.js?v=11.5",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.allSettled(
        CORE_PRECACHE_URLS.map((url) =>
          fetch(url, { cache: "no-cache" })
            .then((res) => (res && res.ok ? cache.put(url, res) : null))
            .catch(() => null)
        )
      ))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isCoreAsset = req.mode === "navigate"
    || /\.(js|css|html|json|png)$/i.test(url.pathname);
  if (!isCoreAsset) return;

  event.respondWith(
    fetch(req, { cache: "no-cache" })
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const hit = await caches.match(req);
        if (hit) return hit;
        if (req.mode === "navigate") {
          const fallbackPage = await caches.match("./index.html");
          if (fallbackPage) return fallbackPage;
        }
        return new Response("Offline", { status: 503, statusText: "Service Unavailable" });
      })
  );
});
