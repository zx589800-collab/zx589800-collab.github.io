// ==========================================================
// GLOBAL AR HUNT V12 - 同網域模組網路優先、全拆分模組預快取與舊快取清理 (sw.js)
// 1. 快取命名空間升級至 V12，啟用時自動清除所有舊版快取避免模組版本殘留
// 2. install 階段採容錯非阻塞預快取（Promise.allSettled），納入全部 V12 拆分模組（含 guild.js）與 pixel_icons.js、小寫 icon-512.png
// 3. 網路優先策略涵蓋 .js / .css / .html / .json / .png，離線回退具備導航頁備援與防呆回應避免 SW 拋錯
// ==========================================================
const CACHE_NAME = "ar-hunt-v12-r23";

const CORE_PRECACHE_URLS = [
  "./",
  "./index.html",
  "./style.css?v=12.4",
  "./manifest.json?v=12.0",
  "./landmarks_registry.json",
  "./world_tile_worker.js",
  "./icon-192.png",
  "./icon-512.png",
  "./pixel_icons.js?v=12.0",
  "./utils.js?v=12.0",
  "./state.js?v=12.0",
  "./i18n.js?v=12.0",
  "./audio.js?v=12.0",
  "./ads.js?v=12.0",
  "./analytics.js?v=12.0",
  "./anticheat.js?v=12.0",
  "./geo_region.js?v=12.0",
  "./weather_sky.js?v=12.0",
  "./pc_world_3d.js?v=12.0",
  "./pc_interiors_3d.js?v=12.0",
  "./military_zones.js?v=12.0",
  "./pc_controls.js?v=12.0",
  "./transit.js?v=12.0",
  "./weapons_data.js?v=12.0",
  "./items_data.js?v=12.0",
  "./apparel_data.js?v=12.0",
  "./skins_data.js?v=12.0",
  "./parks_data.js?v=12.0",
  "./buildings.js?v=12.0",
  "./zombie_sites_data.js?v=12.0",
  "./road_events.js?v=12.0",
  "./mob_ai.js?v=12.0",
  "./dungeon.js?v=12.0",
  "./zombie_mode.js?v=12.0",
  "./party.js?v=12.0",
  "./custom_room.js?v=12.0",
  "./guild_strongholds_data.js?v=12.0",
  "./guild.js?v=12.0",
  "./guild_war.js?v=12.0",
  "./shop.js?v=12.0",
  "./skin_ui.js?v=12.0",
  "./missions.js?v=12.0",
  "./bag_ui.js?v=12.0",
  "./armory_ui.js?v=12.0",
  "./dev_tools.js?v=12.0",
  "./tutorial.js?v=12.0",
  "./sensors.js?v=12.0",
  "./vision_ai.js?v=12.0",
  "./ai_matcher.js?v=12.0",
  "./gamepad.js?v=12.0",
  "./map.js?v=12.0",
  "./radar.js?v=12.0",
  "./scene3d.js?v=12.0",
  "./shells_3d.js?v=12.0",
  "./projectiles_3d.js?v=12.0",
  "./characters_3d.js?v=12.0",
  "./vehicles_crates_3d.js?v=12.0",
  "./weapons_3d_specs.js?v=12.0",
  "./weapons_3d_builders.js?v=12.0",
  "./weapons_3d.js?v=12.0",
  "./action_fx.js?v=12.0",
  "./weapons_fx.js?v=12.0",
  "./sprites.js?v=12.0",
  "./renderer.js?v=12.0",
  "./world_spawner.js?v=12.0",
  "./combat_pvp.js?v=12.0",
  "./hud_ui.js?v=12.0",
  "./game.js?v=12.0",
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
