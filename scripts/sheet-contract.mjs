#!/usr/bin/env node
/**
 * Sheet contract — one black action, two footer buttons that do different things, pills on one line, no overflow.
 * Blocking ship ritual. Same rules as Workbench → Run census.
 *
 *   node scripts/sheet-contract.mjs
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const APP = path.join(ROOT, "app");
const OUT = path.join(ROOT, "screenshots", "sheet-contract");
const PORT = 8137;

/* a booking filled in, so Save is on */
const BOOKING = "demoRole('builder');showOverview();openCal();openBk(null,Date.now()+9*864e5);var s=document.getElementById('bkSub');s.value=[].slice.call(s.options).find(function(o){return o.value;}).value;bkSyncBtns();bkRenderPacket();";

const SURFACES = [
  { id: "home", skipBlack: true, run: "try{closeStart();closeSetup();demoIntroExplore&&demoIntroExplore();demoRole('builder');showOverview();renderToday();renderOvWeek();renderOvCards();}catch(e){}" },
  { id: "company", run: "try{openCompany();}catch(e){}" },
  { id: "people-team", run: "try{appMode=function(){return 'real';};openPeopleMode('team');}catch(e){}" },
  { id: "people-invite", run: "try{appMode=function(){return 'real';};openPeopleMode('invite');}catch(e){}" },
  { id: "people-subs", run: "try{appMode=function(){return 'real';};openPeopleMode('subs');}catch(e){}" },
  /* #709: name, trade and phone; the other six boxes wait under More details */
  { id: "add-sub", run: "try{openAddSub();}catch(e){}", off: ["#subContact", "#subEmail", "#subAddress", "#subWebsite", "#subLicense", "#subNotes"] },
  { id: "settings", run: "try{openSettings();}catch(e){}", off: ["#settingsBody [onclick*=\"openSetup()\"]"] },
  { id: "notifications", run: "try{openNotifyCenter();}catch(e){}" },
  { id: "invoices", run: "try{openInvoices();}catch(e){}" },
  { id: "new-house", run: "try{openNewSite();}catch(e){}" },
  { id: "setup", run: "try{openSetup();}catch(e){}" },
  { id: "field-note", run: "try{window._tourQuiet=true;openFieldNote();}catch(e){}" },
  /* #689 (ease-of-use check 3). `host` and `black` prove the surface really opened in the state named. */
  { id: "booking", host: "bkScrim", black: "Save", run: BOOKING },
  { id: "date-picker", host: "bkScrim", black: "Use these dates", run: BOOKING + "bkCalToggle();" },
  { id: "date-change", host: "bkScrim", black: "Confirm these dates", run: "demoRole('builder');showOverview();var p=state.projects.find(function(x){return (x.bookings||[]).some(_pkChangeOpen);});openCal();openBk(p.id+'|'+p.bookings.find(_pkChangeOpen).id,'change');" },
  /* #709: opened from a house, the way out of an invoice is one button, with no Cancel and no house button. Back goes straight to the house
     here, so the button names it. */
  { id: "invoice", host: "infoScrim", foot: ["Back to 288 Calderwood Ln"], off: ["#infoScrim .pay-cancel", "#infoScrim .hs-home", "#infoBody [onclick=\"closeInvoices()\"]"], run: "demoRole('builder');showOverview();nyOpenHouse('p2');Data.setActive('p2');openInvoiceDetail('p2','inv_p2_1','builder');" },
  { id: "invoice-payments", host: "invScrim", off: ["#invBody [onclick=\"closeInvoices()\"]"], run: "demoRole('builder');showOverview();Data.setActive('p2');openInvoices();invSeg('payments');" },
  /* #705: the invoice a builder writes and sends, with an item the homeowner has not approved ticked */
  { id: "invoice-new", host: "invScrim", title: "Invoice for 288 Calderwood Ln", black: "Send invoice", foot: ["Back"], off: ["#invScrim .hs-home", "#invBody [onclick^=\"_invDraft=null\"]"], run: "demoRole('builder');showOverview();nyOpenHouse('p2');houseGoMoney();moneyNewInvoice();document.getElementById('budgetScrim').classList.remove('show');invTogglePick(10);" },
  /* #704: the page a homeowner lands on from the invite text. `url` opens on a phone of its own, with nothing saved. `off` must not be on screen. */
  { id: "homeowner-invite", url: "/index.html?invite=PB-CONTRACT23&r=client", host: "login", black: "Agree and create account", off: ["#laToggle", "#laInviteRow", "#laMoreBtn", "#laMore", "#loginInstall", "#invBar button"] },
];

function serve() {
  return new Promise((res) => {
    const srv = http.createServer((req, resp) => {
      const clean = decodeURIComponent((req.url || "/").split("?")[0]);
      let f = path.join(APP, clean.replace(/^\//, "") || "index.html");
      if (!f.startsWith(APP) || !fs.existsSync(f) || !fs.statSync(f).isFile()) f = path.join(APP, "index.html");
      if (f === path.join(APP, "index.html")) f = path.join(APP, "plumb.html"); /* app/index.html is built at publish time, not committed */
      const ext = path.extname(f);
      const type = ext === ".js" ? "text/javascript" : ext === ".css" ? "text/css" : ext === ".json" ? "application/json" : "text/html";
      resp.writeHead(200, { "Content-Type": type });
      resp.end(fs.readFileSync(f));
    });
    srv.listen(PORT, "127.0.0.1", () => res(srv));
  });
}

async function loadPlaywright() {
  try { return await import("playwright"); } catch (e) {}
  /* app/qa-smoke.js (the QA run) installs playwright beside itself and names that folder here */
  const given = process.env.PLAYWRIGHT_DIR;
  const candidates = [
    ...(given ? [path.join(given, "index.mjs")] : []),
    path.join(HERE, "../../node_modules/playwright/index.mjs"),
    path.join(HERE, "../../../node_modules/playwright/index.mjs"),
  ];
  for (const p of candidates) {
    try { if (fs.existsSync(p)) return await import(pathToFileURL(p).href); } catch (e) {}
  }
  throw new Error("playwright not installed");
}

const { chromium } = await loadPlaywright();
fs.mkdirSync(OUT, { recursive: true });
const srv = await serve();
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const PHONE = {
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
};
const page = await browser.newPage(PHONE);
await page.goto("http://127.0.0.1:" + PORT + "/index.html?demo=1&v=contract", { waitUntil: "domcontentloaded", timeout: 45000 });
await page.waitForTimeout(1400);
await page.evaluate(() => {
  try { localStorage.setItem("plumb.startDone", "1"); } catch (e) {}
  try { localStorage.setItem("plumb.setupDone", "1"); } catch (e) {}
  try { localStorage.setItem("plumbWelcomed", "1"); } catch (e) {}
  ["igBrowser", "closeStart", "closeSetup", "demoIntroExplore"].forEach((fn) => {
    try { if (typeof window[fn] === "function") window[fn](); } catch (e) {}
  });
  ["installGate", "startScrim", "setupScrim", "demoIntroScrim", "welcomeScrim", "evScrim"].forEach((id) => {
    try { document.getElementById(id)?.classList.remove("show"); } catch (e) {}
  });
  try { if (typeof demoRole === "function") demoRole("builder"); } catch (e) {}
  try { showOverview(); renderToday(); renderOvCards(); } catch (e) {}
});
await page.waitForTimeout(400);

const hasFn = await page.evaluate(() => typeof sheetContract === "function");
if (!hasFn) {
  console.error("FAIL  sheetContract missing in app");
  await browser.close();
  srv.close();
  process.exit(1);
}

const checks = [];
const note = (name, ok, detail) => {
  checks.push({ name, ok: !!ok, detail: detail == null ? "" : String(detail).slice(0, 280) });
  console.log((ok ? "PASS" : "FAIL") + "  " + name + (detail ? "  · " + String(detail).slice(0, 180) : ""));
};

async function closeAll() {
  await page.evaluate(() => {
    document.querySelectorAll(".pmodal-scrim.show, .ss-scrim.show").forEach((el) => el.classList.remove("show"));
    try { if (typeof closeCal === "function") closeCal(); } catch (e) {}
    try { if (typeof closeHouse === "function") closeHouse(); } catch (e) {}
    try { if (typeof closeInfo === "function") closeInfo(); } catch (e) {}
    try { if (typeof closeSheet === "function") closeSheet(); } catch (e) {}
    try { showOverview(); } catch (e) {}
  });
  await page.waitForTimeout(60);
}

for (const s of SURFACES) {
  const at = s.url ? await browser.newPage(PHONE) : page;
  if (s.url) {
    await at.goto("http://127.0.0.1:" + PORT + s.url, { waitUntil: "domcontentloaded", timeout: 45000 });
    await at.waitForTimeout(3900); /* the form fades in after the house is drawn */
  } else {
    await closeAll();
    await page.evaluate((code) => { try { (0, eval)(code); } catch (e) {} }, s.run);
    await page.waitForTimeout(280);
  }
  const c = await at.evaluate(() => sheetContract());
  await at.screenshot({ path: path.join(OUT, s.id + ".png"), fullPage: false });
  const bits = [];
  if (!s.skipBlack && c.blacks && c.blacks.length > 1) bits.push("blacks: " + c.blacks.join(" | "));
  if (c.wrap && c.wrap.length) bits.push("wrap: " + c.wrap.join(" | "));
  if (c.overflow) bits.push("overflow");
  if (c.footBad && c.footBad.length) bits.push("footer: " + c.footBad.join(" | "));
  if (s.host && c.host !== s.host) bits.push("did not open: " + c.host);
  if (s.title && c.title !== s.title) bits.push("title: " + c.title);
  if (s.black && !(c.blacks && c.blacks.indexOf(s.black) >= 0)) bits.push("no black " + s.black);
  if (s.foot && (c.foot || []).join("|") !== s.foot.join("|")) bits.push("footer reads " + (c.foot || []).join("|"));
  const back = await at.evaluate((off) => off.filter((q) => [...document.querySelectorAll(q)].some((e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden")), s.off || []);
  if (back.length) bits.push("controls that should be gone: " + back.join(" | "));
  note(s.id, bits.length === 0, bits.join("; ") || ((c.title || s.id) + " · blacks " + (c.blacks || []).join("|") + " · footer " + (c.foot || []).join("|")));
  if (s.url) await at.close();
}

const fail = checks.filter((c) => !c.ok);
fs.writeFileSync(path.join(OUT, "REPORT.md"), [
  "# Sheet contract",
  "",
  fail.length ? fail.length + " failed of " + checks.length : "All " + checks.length + " surfaces passed.",
  "",
  ...checks.map((c) => `- ${c.ok ? "PASS" : "**FAIL**"} ${c.name}${c.detail ? " — " + c.detail : ""}`),
  "",
].join("\n"));

await browser.close();
srv.close();
console.log("\nSheet contract  " + (fail.length ? "FAIL " + fail.length : "PASS") + " / " + checks.length);
process.exit(fail.length ? 1 : 0);
