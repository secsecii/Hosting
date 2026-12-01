/* GLOBAL IP TRACKER v3.1.0 — jsdom runtime test for standalone-preview.html
 *
 * Verifies the new gate end to end:
 *   접속코드(SITE_ACCESS_CODE) → 접속 대기열 → 관리자 수락(ADMIN_PASSCODE) → 입장
 *   FREE 일일 IP 추적 10회 차단 · 프리미엄 30회 허용
 * plus regression checks for the admin console, batch, geofence and exports.
 */
const fs = require("fs");
const { webcrypto } = require("crypto");
const { JSDOM } = require("jsdom");

const HTML_PATH = process.argv[2] || "/workspace/global-ip-tracker/standalone-preview.html";
// Passcodes come from the environment or the base64 defaults (never plaintext here).
const SITE_CODE = process.env.SITE_ACCESS_CODE || Buffer.from("MjAxMzAzMjBzZWNfZWk=", "base64").toString("utf8");
const ADMIN_CODE = process.env.ADMIN_PASSCODE || Buffer.from("MjAxMzAzMjA=", "base64").toString("utf8");
const html = fs.readFileSync(HTML_PATH, "utf8");
const errors = [];

function fakeMaplibre() {
  class FakeSource {
    constructor() { this.data = null; }
    setData(data) { this.data = data; }
  }
  class FakeMap {
    constructor(options) {
      this.options = options;
      this.sources = {};
      this.layers = {};
      this.handlers = {};
      this.zoom = options.zoom || 3;
      setTimeout(() => this.fire("style.load"), 10);
      setTimeout(() => this.fire("load"), 30);
    }
    on(event, handler) { (this.handlers[event] = this.handlers[event] || []).push(handler); return this; }
    once(event, handler) { return this.on(event, handler); }
    click(lng, lat) { (this.handlers["click"] || []).forEach((handler) => handler({ lngLat: { lng, lat } })); }
    fire(event) { (this.handlers[event] || []).forEach((handler) => handler({ lngLat: { lat: 0, lng: 0 } })); }
    addControl() { return this; }
    addSource(id, source) { this.sources[id] = new FakeSource(); this.sources[id].config = source; }
    getSource(id) { return this.sources[id]; }
    addLayer(layer) { this.layers[layer.id] = layer; }
    getLayer(id) { return this.layers[id]; }
    setStyle() { this.sources = {}; this.layers = {}; this.fire("style.load"); }
    flyTo(options) { this.flownTo = options; this.zoom = options.zoom != null ? options.zoom : this.zoom; if (options.center) this.center = options.center; }
    fitBounds() {}
    jumpTo(options) { if (options.zoom != null) this.zoom = options.zoom; }
    getZoom() { return this.zoom; }
    getCenter() { return { lng: 129.1, lat: 35.17 }; }
  }
  class FakeMarker {
    constructor(options) { this.options = options; }
    setLngLat(value) { this.lngLat = value; return this; }
    addTo() { this.added = true; return this; }
    remove() { this.removed = true; return this; }
  }
  class FakePopup {
    setLngLat() { return this; }
    setHTML() { return this; }
    addTo() { return this; }
    remove() { return this; }
  }
  return {
    api: {
      Map: FakeMap,
      Marker: FakeMarker,
      Popup: FakePopup,
      NavigationControl: class { },
      ScaleControl: class { },
      AttributionControl: class { },
      LngLatBounds: class { extend() { return this; } },
    },
  };
}

const downloads = [];
const dom = new JSDOM(html, {
  runScripts: "dangerously",
  pretendToBeVisual: true,
  url: "https://preview.local/standalone-preview.html",
  beforeParse(window) {
    window.isSecureContext = true;
    window.maplibregl = fakeMaplibre().api;
    // jsdom has no SubtleCrypto: install Node's so the SHA-256 passcode path runs.
    if (!process.env.NO_SUBTLE) {
      Object.defineProperty(window.crypto, "subtle", { value: webcrypto.subtle, configurable: true });
    }
    window.TextEncoder = TextEncoder;
    // A callable proxy: every canvas method is a no-op that returns the proxy.
    const makeCtx = () => {
      const proxy = new Proxy(function () { return proxy; }, {
        get() { return proxy; },
        apply() { return proxy; },
        set() { return true; },
      });
      return proxy;
    };
    window.HTMLCanvasElement.prototype.getContext = function () { return makeCtx(); };
    window.console.log = () => {};
    window.console.error = (...args) => errors.push("console.error " + args.join(" "));
    window.addEventListener("error", (event) => errors.push("window error " + (event.message || event.error)));
    window.addEventListener("unhandledrejection", (event) => errors.push("unhandled rejection " + (event.reason && event.reason.message)));
    window.URL.createObjectURL = () => "blob:fake";
    window.URL.revokeObjectURL = () => {};
    const origCreate = window.document.createElement.bind(window.document);
    window.document.createElement = (tag) => {
      const node = origCreate(tag);
      if (String(tag).toLowerCase() === "a") node.click = () => downloads.push({ name: node.download, href: node.href });
      return node;
    };

    const json = (body, delay = 5) =>
      new Promise((resolve) => setTimeout(() => resolve({ ok: true, status: 200, json: async () => body }), delay));

    window.fetch = (url) => {
      const target = String(url);
      if (target.includes("api4.ipify.org")) return json({ ip: "203.0.113.7" }, 20);
      if (target.includes("api64.ipify.org")) return json({ ip: "2001:db8::7" }, 30);
      if (target.includes("nominatim.openstreetmap.org/reverse")) {
        return json({ address: { country: "대한민국", country_code: "kr", state: "부산광역시", city: "부산광역시", city_district: "수영구", neighbourhood: "광안동", road: "광안해변로", house_number: "219", postcode: "48285" } }, 10);
      }
      if (target.includes("bigdatacloud.net")) {
        return json({ countryName: "대한민국", countryCode: "KR", principalSubdivision: "부산광역시", city: "수영구", locality: "광안동" }, 10);
      }
      if (target.includes("ipwho.is")) {
        if (target.includes("/8.8.8.8")) {
          return json({
            success: true, ip: "8.8.8.8", country: "United States", country_code: "US", region: "California",
            city: "Mountain View", latitude: 37.4056, longitude: -122.0775,
            timezone: { id: "America/Los_Angeles" }, connection: { isp: "Google LLC", org: "Google Public DNS", asn: "AS15169", domain: "google.com" },
            security: { vpn: false, proxy: false, tor: false, hosting: true },
          }, 5);
        }
        return json({
          success: true, ip: "203.0.113.7", country: "South Korea", country_code: "KR", region: "Busan",
          city: "Busan", latitude: 35.1796, longitude: 129.0756,
          timezone: { id: "Asia/Seoul" }, connection: { isp: "Korea Telecom", org: "KT", asn: "AS4766" },
          security: { vpn: false, proxy: false, tor: false, hosting: false },
        }, 5);
      }
      if (target.includes("get.geojs.io")) return json({ ip: "198.51.100.9", latitude: "1", longitude: "2" }, 5);
      return json({}, 5);
    };

    window.navigator.geolocation = {
      watchPosition(success) {
        setTimeout(() => success({
          coords: { latitude: 35.1724, longitude: 129.1014, accuracy: 7.5, altitude: 22, altitudeAccuracy: 5, speed: 1.4, heading: 60 },
          timestamp: Date.now(),
        }), 20);
        return 1;
      },
      clearWatch() {},
      getCurrentPosition(success) { this.watchPosition(success); },
    };
  },
});

const { window } = dom;
const doc = window.document;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
function check(name, condition, detail) {
  results.push({ name, ok: Boolean(condition), detail: detail === undefined ? "" : String(detail) });
}
const text = (id) => (doc.getElementById(id) ? doc.getElementById(id).textContent : "<missing " + id + ">");
const el = (id) => doc.getElementById(id);
const click = (id) => { const node = el(id); if (node) node.click(); };

async function submitAccessCode(code) {
  el("accessCode").value = code;
  const button = el("accessUnlock");
  button.click();
  await wait(260);
}

(async () => {
  await wait(500);

  /* ------------------------------------------------------- 1. code → queue */
  check("entry gate visible before unlock", el("accessGate") && !el("accessGate").classList.contains("hide"));
  check("queue gate hidden before unlock", el("queueGate").classList.contains("hide"));

  await submitAccessCode(ADMIN_CODE);
  check("admin-only code is NOT accepted as the site code",
    el("accessGate").classList.contains("hide") === false && el("accessError").style.display === "block",
    "gate still visible: " + !el("accessGate").classList.contains("hide"));

  await submitAccessCode("00000000");
  check("wrong site code rejected", el("accessError").style.display === "block");

  el("accessLabel").value = "KEYUM";
  await submitAccessCode(SITE_CODE);
  check("site code enters the waiting queue (not the app)",
    el("accessGate").classList.contains("hide") && !el("queueGate").classList.contains("hide"));
  const ticketA = text("queueTicketId");
  check("queue ticket id issued", /^GIP-Q-[A-Z0-9]{6}$/.test(ticketA.trim()), ticketA);
  check("queue shows position", /1 \/ 1/.test(text("queuePos")), text("queuePos"));
  check("queue status is 대기 중", text("queueStatus").includes("대기 중"), text("queueStatus"));
  check("queue shows requested time", /\d{1,2}[:시]\s?\d{1,2}/.test(text("queueTime")), text("queueTime"));
  check("queue shows FREE quota 10회", text("queueQuota").includes("10"), text("queueQuota"));
  check("enter button disabled while pending", el("queueEnter").disabled === true);

  /* --------------------------------------------------- 2. admin console */
  check("admin passcode form shown first", el("adminLogin").style.display !== "none");
  el("adminPass").value = "99999999";
  click("adminLoginBtn");
  await wait(220);
  check("wrong admin passcode rejected", el("adminLoginError").style.display === "block");
  el("adminPass").value = ADMIN_CODE;
  click("adminLoginBtn");
  await wait(300);
  check("admin passcode opens the console", el("adminBody").style.display === "block");
  check("access queue panel lists the waiting ticket", text("adminQueueBody").includes(ticketA), text("adminQueueBody").slice(0, 90));
  check("access queue badge counts pending", text("adminQueueBadge").includes("1"), text("adminQueueBadge"));
  check("queue row offers 수락 / 프리미엄 / 거절",
    text("adminQueueBody").includes("수락") && text("adminQueueBody").includes("프리미엄으로 수락") && text("adminQueueBody").includes("거절"));

  /* ------------------------------------- 3. approve (plain) → enter with 10 */
  const approveButton = doc.querySelector('button[data-queue-action="approve"]');
  check("approve button exists", Boolean(approveButton));
  if (approveButton) approveButton.click();
  await wait(900);
  check("visitor enters after admin approval",
    el("accessGate").classList.contains("hide") && el("queueGate").classList.contains("hide"));
  check("plain approval keeps FREE plan", text("planBadge").includes("FREE"), text("planBadge"));
  check("header quota pill shows 0 / 10", text("quotaValue").trim().startsWith("0 / 10"), text("quotaValue"));

  /* --------------------------------------- 4. FREE daily limit stops at 10 */
  el("analyzeInput").value = "8.8.8.8";
  for (let index = 1; index <= 10; index += 1) {
    click("analyzeBtn");
    await wait(120);
  }
  check("10 FREE lookups allowed", text("quotaValue").trim().startsWith("10 / 10"), text("quotaValue"));
  click("analyzeBtn");
  await wait(200);
  check("11th FREE lookup blocked with the quota message",
    text("analyzeOut").includes("오늘 IP 추적 한도(10회)를 모두 사용했어요") && text("analyzeOut").includes("프리미엄(30회)"),
    text("analyzeOut").slice(0, 120));
  check("billDaily mirrors the limit", text("billDaily").includes("10/10"), text("billDaily"));

  /* --------------------------- 5. second visitor, premium approval → 30/day */
  click("lockBtn");
  await wait(80);
  check("LOCK brings the entry gate back", !el("accessGate").classList.contains("hide"));
  el("accessLabel").value = "VIP";
  await submitAccessCode(SITE_CODE);
  const ticketB = text("queueTicketId");
  check("second ticket issued", /^GIP-Q-/.test(ticketB.trim()) && ticketB !== ticketA, ticketB);
  check("admin queue shows two tickets", text("adminQueueBody").includes(ticketA) && text("adminQueueBody").includes(ticketB));
  const premiumButton = doc.querySelector('button[data-queue-action="premium"]');
  if (premiumButton) premiumButton.click();
  await wait(900);
  check("premium approval enters the app", el("accessGate").classList.contains("hide") && el("queueGate").classList.contains("hide"));
  check("premium approval grants PREMIUM+ plan", text("planBadge").includes("PREMIUM"), text("planBadge"));
  check("quota pill now shows /30 · 프리미엄", /\/ 30/.test(text("quotaValue")) && text("quotaValue").includes("프리미엄"), text("quotaValue"));
  click("analyzeBtn");
  await wait(220);
  check("lookup allowed again under premium", !text("analyzeOut").includes("모두 사용했어요"), text("analyzeOut").slice(0, 80));
  check("premium usage counted 11 / 30", text("quotaValue").trim().startsWith("11 / 30"), text("quotaValue"));

  /* ----------------------------------------- 6. third visitor is rejected */
  click("lockBtn");
  await wait(60);
  await submitAccessCode(SITE_CODE);
  const ticketC = text("queueTicketId");
  const rejectButton = doc.querySelector('button[data-queue-action="reject"]');
  if (rejectButton) rejectButton.click();
  await wait(2100);
  check("rejected visitor is sent back to the entry gate", !el("accessGate").classList.contains("hide") && el("queueGate").classList.contains("hide"));
  check("rejection message shown", text("accessError").includes("거절"), text("accessError"));
  check("rejected ticket recorded in admin list", text("adminQueueBody").includes(ticketC));

  /* -------------------------------- 7. admin quick login from the gate */
  click("accessAdminToggle");
  check("admin quick-login box opens", el("accessAdminBox").style.display === "block");
  el("accessAdminCode").value = "00000000";
  click("accessAdminGo");
  await wait(220);
  check("wrong admin quick code rejected", el("accessAdminError").style.display === "block");
  el("accessAdminCode").value = ADMIN_CODE;
  click("accessAdminGo");
  await wait(320);
  check("admin quick login bypasses the queue",
    el("accessGate").classList.contains("hide") && el("adminBody").style.display === "block");

  /* ------------------------------------- 8. regression: admin + tools */
  check("admin user table rendered", el("adminUserTable").querySelectorAll("tbody tr").length >= 5,
    el("adminUserTable").querySelectorAll("tbody tr").length + " rows");
  check("admin daily limits follow 10/30", text("adminUserTable").includes("10") && text("adminUserTable").includes("30"));
  click("gpsBtn");
  await wait(400);
  doc.getElementById("batchInput").value = "8.8.8.8\n1.1.1.1\n210.220.163.82";
  click("batchRun");
  await wait(1200);
  check("batch still runs", text("batchOutput").includes("ANALYZED"), text("batchOutput").slice(0, 80));
  el("fenceName").value = "테스트 구역";
  click("fenceAdd");
  await wait(120);
  check("geofence still created", parseInt(text("fenceBadge"), 10) >= 1, text("fenceBadge"));
  downloads.length = 0;
  click("adminExportJson");
  await wait(120);
  check("admin export still works", downloads.some((item) => String(item.name).endsWith(".json")));
  check("no plaintext site passcode in the HTML", !html.includes(SITE_CODE));
  check("no plaintext admin passcode in the HTML", !html.includes(ADMIN_CODE));
  check("admin shortcut label carries no passcode",
    /관리자 바로 로그인\s*→/.test(text("accessAdminToggle")) && !text("accessAdminToggle").includes(ADMIN_CODE),
    text("accessAdminToggle"));

  const failed = results.filter((item) => !item.ok);
  const report = {
    ok: failed.length === 0,
    passed: results.length - failed.length,
    total: results.length,
    failed: failed.map((item) => item.name),
    ranAt: new Date().toISOString(),
    html: HTML_PATH,
    results,
  };
  try {
    require("fs").writeFileSync(require("path").join(__dirname, "preview_test_report.json"), JSON.stringify(report, null, 2));
  } catch (error) { /* report is best effort */ }
  console.log(JSON.stringify(report, null, 2));
  if (errors.length) console.log("ERRORS:\n" + errors.slice(0, 10).join("\n"));
  process.exit(failed.length ? 1 : 0);
})();
