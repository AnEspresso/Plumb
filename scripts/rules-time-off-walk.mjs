#!/usr/bin/env node
/**
 * Rules walk: crew time off and crew contact, on the LIVE site, for the 2.582.0 rules (PR #198).
 *   node scripts/rules-time-off-walk.mjs
 *
 * 1. Crew:      Settings > My schedule > Block time off, two days next week, Save.  PASS = "Time blocked", never "Not saved".
 * 2. Builder:   Schedule. Both days hatched; tap one: "<crew> — unavailable".
 * 3. Homeowner: Schedule. No crew time off.
 * 4. Builder:   Build > Crews > a crew card still shows Contact, Phone and Email.
 * 5. Cleanup:   the crew removes only the entry this walk added (found by its note). Reports whether that worked.
 *
 * The crew is the QA_SUB account (the signed-in crew, role "subs"). QA_TEAM is a builder-side teammate and has no
 * My schedule, so it cannot block time off. Sign-ins come from GitHub Secrets (see walk-secrets.mjs); the script
 * stops at once, non-zero, when one is missing. Writes exactly one crew time-off entry and removes it again.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { secret, outDir } from "./walk-secrets.mjs";

const TOKEN = secret("appcheck_debug_token");
const HATS = {
  crew: { email: secret("qa_sub_email"), pass: secret("qa_sub_password") },
  builder: { email: secret("qa_email"), pass: secret("qa_password") },
  home: { email: secret("qa_home_email"), pass: secret("qa_home_password") },
};
const DIR = outDir("rules-time-off-walk");
mkdirSync(DIR, { recursive: true });

const checks = [];
const note = (name, ok, detail) => {
  checks.push({ name, ok: !!ok, detail: detail == null ? "" : String(detail).slice(0, 600) });
  console.log((ok ? "PASS" : "FAIL") + "  " + name + (detail ? "  · " + String(detail).slice(0, 400) : ""));
};

// ── The two days: Tuesday and Wednesday of next week, and a note that marks this run's entry ──
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const base = new Date();
base.setHours(12, 0, 0, 0);
const toNextMonday = ((8 - base.getDay()) % 7) || 7; // days until next Monday (Sunday=0 -> 1, Monday -> 7)
const DAY1 = new Date(base.getFullYear(), base.getMonth(), base.getDate() + toNextMonday + 1, 12);
const DAY2 = new Date(base.getFullYear(), base.getMonth(), base.getDate() + toNextMonday + 2, 12);
const ISO1 = iso(DAY1);
const ISO2 = iso(DAY2);
const MARK = "Rules walk " + new Date().toISOString().slice(0, 16).replace("T", " ");
console.log(`Time off to add: ${ISO1} and ${ISO2}, note "${MARK}"`);

const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-blink-features=AutomationControlled"],
});
const pause = (p, ms) => p.waitForTimeout(ms);
const ev = (p, fn, arg) => (arg === undefined ? p.evaluate(fn) : p.evaluate(fn, arg));
const shot = async (p, n) => {
  try {
    await p.screenshot({ path: `${DIR}/${p._tag}-${n}.png`, fullPage: false });
  } catch (e) {
    console.log("  (screenshot failed: " + String(e).slice(0, 100) + ")");
  }
};
// A real tap when the element can be tapped; the DOM click when a sheet has it just off screen.
async function tap(page, loc, ms = 6000) {
  try {
    await loc.first().click({ timeout: ms });
  } catch (e) {
    await loc.first().evaluate((el) => el.click());
  }
}

async function boot(tag, w = 390, h = 844) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
    isMobile: true,
    hasTouch: true,
  });
  await ctx.addInitScript((tok) => {
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = tok;
    try {
      localStorage.setItem("FIREBASE_APPCHECK_DEBUG_TOKEN", tok);
    } catch (e) {}
  }, TOKEN);
  const page = await ctx.newPage();
  page._cons = [];
  page.on("pageerror", (e) => page._cons.push(String(e).slice(0, 220)));
  page._ctx = ctx;
  page._tag = tag;
  return page;
}

// Same sign-in as book-walk.mjs, then it records every toast so a short-lived "Time blocked" or "Not saved" is not missed.
async function login(page, email, pass) {
  await page.goto("https://siteplumb.com/app/?v=ruleswalk", { waitUntil: "domcontentloaded", timeout: 45000 });
  await pause(page, 1600);
  await ev(page, () => {
    try {
      if (typeof igBrowser === "function") igBrowser();
    } catch (e) {}
    try {
      sessionStorage.setItem("plumbBrowserOK", "1");
    } catch (e) {}
    ["installGate", "startScrim", "setupScrim", "evScrim", "welcomeScrim", "demoIntroScrim"].forEach((id) => {
      try {
        document.getElementById(id)?.classList.remove("show");
      } catch (e) {}
    });
    try {
      setMode("real");
    } catch (e) {}
  });
  await pause(page, 300);
  await page.locator("#laEmail").fill(email, { force: true });
  await page.locator("#laPass").fill(pass, { force: true });
  await ev(page, () => {
    try {
      liveAuthSubmit();
    } catch (e) {}
  });
  await page.waitForFunction(() => {
    try {
      return !!(firebase.auth && firebase.auth().currentUser);
    } catch (e) {
      return false;
    }
  }, { timeout: 35000 });
  await pause(page, 2800);
  await ev(page, () => {
    try {
      localStorage.setItem("plumb.startDone", "1");
      localStorage.setItem("plumb.setupDone", "1");
      localStorage.setItem("plumbWelcomed", "1");
    } catch (e) {}
    try {
      closeStart();
      closeSetup();
      evClose();
    } catch (e) {}
  });
  await ev(page, () => {
    window.__toasts = [];
    const t = document.getElementById("toast");
    if (t)
      new MutationObserver(() => {
        const s = (t.textContent || "").trim();
        if (s) window.__toasts.push(s);
      }).observe(t, { childList: true, characterData: true, subtree: true });
  });
  // Wait for the house list to arrive (sites load after the sign-in).
  await page.waitForFunction(() => (state.projects || []).length > 0, { timeout: 30000 }).catch(() => {});
  await pause(page, 800);
}

const toasts = (page) => ev(page, () => window.__toasts || []);
// What the sync pill says now, and whether the server refused any save.
const syncState = (page) =>
  ev(page, () => ({
    pill: ((document.querySelector(".syncpill") || {}).textContent || "").trim(),
    refused: (() => {
      try {
        return Sync.refusedCount();
      } catch (e) {
        return -1;
      }
    })(),
    unsent: (() => {
      try {
        return Sync.unsentHouses().length;
      } catch (e) {
        return -1;
      }
    })(),
  }));
// Wait until the crew's save has reached the server (settled) or been refused. Returns the final state.
async function settle(page, ms = 30000) {
  const end = Date.now() + ms;
  let s = await syncState(page);
  while (Date.now() < end) {
    s = await syncState(page);
    if (s.refused > 0 || /Not saved/i.test(s.pill)) break;
    if (/Saved/i.test(s.pill) && s.unsent === 0) {
      await pause(page, 1500); // a refusal can land just after the first "Saved"
      s = await syncState(page);
      break;
    }
    await pause(page, 700);
  }
  return s;
}

// Open the calendar day whose date is iso (moving to its month first) and tap it.
async function tapCalDay(page, isoDay) {
  for (let i = 0; i < 3; i++) {
    const tagged = await ev(page, (isoDay) => {
      const want = dayKey(dayStart(Date.parse(isoDay + "T12:00:00")));
      document.querySelectorAll("[data-walk-day]").forEach((e) => e.removeAttribute("data-walk-day"));
      const cell = [...document.querySelectorAll("#calBody .cal-day")].find((el) => {
        const m = /openDay\((\d+)\)/.exec(el.getAttribute("onclick") || "");
        return m && !el.classList.contains("out") && dayKey(+m[1]) === want;
      });
      if (cell) cell.setAttribute("data-walk-day", "1");
      return !!cell;
    }, isoDay);
    if (tagged) break;
    await tap(page, page.locator("#calBody .cal-nav .btns button:not(.today)").last()); // next month
    await pause(page, 400);
  }
  const hatched = await ev(page, () => {
    const c = document.querySelector("#calBody [data-walk-day]");
    return c ? !!c.querySelector(".cal-bar.av") : null;
  });
  if (hatched === null) return { found: false, hatched: false, body: "" };
  await tap(page, page.locator("#calBody [data-walk-day]"));
  await pause(page, 600);
  const body = await ev(page, () => (document.getElementById("dayBody") || {}).innerText || "");
  return { found: true, hatched, body };
}
const closeDayScrim = (page) =>
  ev(page, () => {
    try {
      closeDay();
    } catch (e) {}
  });
// A cell is hatched when the month grid draws a striped bar on it. Cells are read, not tapped.
async function hatchedOn(page, isoDay) {
  for (let i = 0; i < 3; i++) {
    const r = await ev(page, (isoDay) => {
      const want = dayKey(dayStart(Date.parse(isoDay + "T12:00:00")));
      const cell = [...document.querySelectorAll("#calBody .cal-day")].find((el) => {
        const m = /openDay\((\d+)\)/.exec(el.getAttribute("onclick") || "");
        return m && !el.classList.contains("out") && dayKey(+m[1]) === want;
      });
      return cell ? !!cell.querySelector(".cal-bar.av") : null;
    }, isoDay);
    if (r !== null) return r;
    await tap(page, page.locator("#calBody .cal-nav .btns button:not(.today)").last());
    await pause(page, 400);
  }
  return false;
}
// Move the open calendar back to this month, so the next look starts from the same place.
const calToday = (page) =>
  ev(page, () => {
    try {
      calToday();
    } catch (e) {}
  });
const entriesWithMark = (page) =>
  ev(
    page,
    (mark) => {
      const out = [];
      (state.projects || []).forEach((p) =>
        (p.avail || []).concat(p.crewOff || []).forEach((a) => {
          if (a && String(a.note || "").indexOf(mark) >= 0) out.push({ site: p.street || p.name, who: a.subName, id: a.id });
        })
      );
      return out;
    },
    MARK
  );

let crewName = "";
let entryName = ""; // the name the crew's entry carries (what the builder's day sheet prints)
let crewHouse = "";
let added = false; // the crew's save went out, so cleanup has something to look for
const crewPage = await boot("crew");
const builderPage = await boot("builder");
const homePage = await boot("home");
let builderOK = false;

try {
  // ═══ 1. Crew blocks two days ═══
  try {
    await login(crewPage, HATS.crew.email, HATS.crew.pass);
    const who = await ev(crewPage, () => ({
      role: (state.session && state.session.role) || "",
      name: (state.session && state.session.name) || "",
      n: (state.projects || []).length,
    }));
    crewName = who.name;
    if (who.role !== "subs" || !who.n) throw new Error("not signed in as a crew with a house: " + JSON.stringify(who));

    // Settings > My schedule
    await ev(crewPage, () => {
      try {
        openSettings();
      } catch (e) {}
    });
    await pause(crewPage, 500);
    await tap(crewPage, crewPage.locator("#settingsBody").getByText("My schedule", { exact: true }));
    await pause(crewPage, 900);
    // Block time off
    await tap(crewPage, crewPage.locator("#calBody button", { hasText: "Block time off" }));
    await pause(crewPage, 700);
    const sheetTitle = await ev(crewPage, () => (document.getElementById("bkTitle") || {}).textContent || "");
    crewHouse = await ev(crewPage, () => {
      const s = document.getElementById("bkSite");
      return s && s.selectedOptions[0] ? s.selectedOptions[0].textContent : "";
    });
    // Pick the two days in the sheet's calendar
    await tap(crewPage, crewPage.locator("#bkRangeBtn"));
    await pause(crewPage, 400);
    for (const d of [ISO1, ISO2]) {
      const btn = crewPage.locator(`#bkCalMount button.gp-d[onclick="bkPickDay('${d}')"]`);
      for (let i = 0; i < 3 && !(await btn.count()); i++) {
        await tap(crewPage, crewPage.locator('#bkCalMount button[aria-label="Next month"]'));
        await pause(crewPage, 300);
      }
      await tap(crewPage, btn);
      await pause(crewPage, 300);
    }
    await tap(crewPage, crewPage.locator('#bkCal button[aria-label="Use these dates"]'));
    await crewPage.locator("#bkNote").fill(MARK, { force: true });
    const picked = await ev(crewPage, () => ({
      s: (document.getElementById("bkStart") || {}).value,
      e: (document.getElementById("bkEnd") || {}).value,
    }));
    await shot(crewPage, "1a-block-time-off-sheet");
    if (picked.s !== ISO1 || picked.e !== ISO2) throw new Error("picked " + JSON.stringify(picked) + ", wanted " + ISO1 + " to " + ISO2);

    await tap(crewPage, crewPage.locator("#bkSave"));
    added = true;
    await pause(crewPage, 400);
    await shot(crewPage, "1b-after-save");
    const sy = await settle(crewPage);
    await shot(crewPage, "1c-settled");
    const seen = await toasts(crewPage);
    const mine1 = await entriesWithMark(crewPage);
    entryName = (mine1[0] && mine1[0].who) || crewName;
    const blocked = seen.some((t) => /^Time blocked/.test(t));
    const refused = seen.some((t) => /^Not saved/.test(t)) || sy.refused > 0 || /Not saved/i.test(sy.pill);
    note(
      "1 crew: Block time off saves (Time blocked, not Not saved)",
      blocked && !refused && mine1.length === 1,
      `${sheetTitle} · ${entryName} at ${crewHouse} · ${ISO1} to ${ISO2} · entries on crew phone ${mine1.length} · toasts ${JSON.stringify(seen)} · pill "${sy.pill}" refused ${sy.refused} unsent ${sy.unsent}`
    );
  } catch (e) {
    await shot(crewPage, "1x-error");
    note("1 crew: Block time off saves (Time blocked, not Not saved)", false, "walk error: " + String(e).slice(0, 300));
  }

  // ═══ 2. Builder sees both days hatched, and the day says the crew is unavailable ═══
  try {
    await login(builderPage, HATS.builder.email, HATS.builder.pass);
    builderOK = true;
    // The builder's phone pulls crew time off live; give the entry up to 40 seconds to arrive.
    let got = [];
    for (let i = 0; i < 20; i++) {
      got = await entriesWithMark(builderPage);
      if (got.length) break;
      await pause(builderPage, 2000);
    }
    await ev(builderPage, () => {
      try {
        calSiteFilter = "all";
        calMonth = null;
        openCal();
      } catch (e) {}
    });
    await pause(builderPage, 700);
    const h1 = await hatchedOn(builderPage, ISO1);
    const h2 = await hatchedOn(builderPage, ISO2);
    await shot(builderPage, "2a-schedule-month");
    const day = await tapCalDay(builderPage, ISO1);
    await shot(builderPage, "2b-day-" + ISO1);
    const nameOK = entryName ? day.body.includes(entryName + " — unavailable") : /— unavailable/.test(day.body);
    const markOK = day.body.includes(MARK);
    await closeDayScrim(builderPage);
    await calToday(builderPage);
    note(
      "2 builder: Schedule shows both days hatched and the crew unavailable",
      got.length > 0 && h1 && h2 && day.found && nameOK && markOK,
      `entry on builder phone ${got.length ? "yes (" + got[0].site + ")" : "NO"} · hatched ${ISO1} ${h1}, ${ISO2} ${h2} · day sheet "${day.body.replace(/\s+/g, " ").slice(0, 160)}"`
    );
  } catch (e) {
    await shot(builderPage, "2x-error");
    note("2 builder: Schedule shows both days hatched and the crew unavailable", false, "walk error: " + String(e).slice(0, 300));
  }

  // ═══ 3. Homeowner sees no crew time off ═══
  try {
    await login(homePage, HATS.home.email, HATS.home.pass);
    await pause(homePage, 4000); // as long as the builder's phone gets, so a leak would have arrived
    await ev(homePage, () => {
      try {
        openCal();
      } catch (e) {}
    });
    await pause(homePage, 700);
    const month = await ev(homePage, () => ({
      striped: document.querySelectorAll("#calBody .cal-bar.av").length,
      text: (document.getElementById("calBody") || {}).innerText || "",
      held: (state.projects || []).reduce((n, p) => n + (p.crewOff || []).length + (p.avail || []).length, 0),
      role: (state.session && state.session.role) || "",
    }));
    await shot(homePage, "3a-schedule-this-month");
    // Look at next week too, where the entry would be
    const d1 = await tapCalDay(homePage, ISO1);
    await shot(homePage, "3b-day-" + ISO1);
    const leak = /unavailable/i.test(month.text + d1.body) || (entryName && (month.text + d1.body).includes(entryName + " —")) || (month.text + d1.body).includes(MARK);
    note(
      "3 homeowner: Schedule shows no crew time off",
      month.role === "client" && !d1.hatched && month.striped === 0 && month.held === 0 && !leak,
      `role ${month.role} · striped days this month ${month.striped} · time off held on phone ${month.held} · ${ISO1} hatched ${d1.hatched} · day sheet "${d1.body.replace(/\s+/g, " ").slice(0, 120)}"`
    );
  } catch (e) {
    await shot(homePage, "3x-error");
    note("3 homeowner: Schedule shows no crew time off", false, "walk error: " + String(e).slice(0, 300));
  }

  // ═══ 4. Builder: Build > Crews > a crew card still has Contact, Phone and Email ═══
  try {
    if (!builderOK) throw new Error("builder was not signed in");
    await ev(builderPage, () => {
      try {
        closeCal();
      } catch (e) {}
    });
    const pid = await ev(builderPage, (name) => {
      const ps = state.projects || [];
      const p = ps.find((x) => (x.subs || []).some((s) => s.name === name)) || ps.find((x) => (x.subs || []).length) || null;
      return p ? String(p.id) : "";
    }, entryName || crewName);
    if (!pid) throw new Error("no house with a crew on it");
    await ev(builderPage, (pid) => {
      openSiteFromOverview(pid);
    }, pid);
    await pause(builderPage, 700);
    await tap(builderPage, builderPage.locator('nav .tabs .tab[data-v="build"]'));
    await pause(builderPage, 500);
    await tap(builderPage, builderPage.locator('#view-build .seg-top button[data-b="subs"]'));
    await pause(builderPage, 500);
    await shot(builderPage, "4a-build-crews");
    const rows = await builderPage.locator("#subList .row.row-tap").count();
    const seen = [];
    let okCard = null;
    // The crew this walk used first, then the others; the card has a row only for a value that is filled in
    const order = await ev(builderPage, (name) => {
      const names = [...document.querySelectorAll("#subList .row.row-tap .row-title")].map((e) => e.textContent.trim());
      return names.map((n, i) => ({ n, i })).sort((a, b) => (b.n === name) - (a.n === name) || a.i - b.i).map((x) => x.i);
    }, entryName || crewName);
    for (const i of order.slice(0, 8)) {
      await tap(builderPage, builderPage.locator("#subList .row.row-tap").nth(i));
      await pause(builderPage, 500);
      const card = await ev(builderPage, () => ({
        name: (document.getElementById("sdName") || {}).textContent || "",
        labels: [...document.querySelectorAll("#sdBody .sd-l")].map((e) => e.textContent.trim()),
      }));
      const has = ["Contact", "Phone", "Email"].filter((l) => card.labels.includes(l));
      seen.push(`${card.name}: ${has.join("/") || "none of the three"}`);
      if (has.length === 3 && !okCard) {
        okCard = card.name;
        await shot(builderPage, "4b-crew-card");
      }
      await ev(builderPage, () => {
        try {
          closeSubDetail();
        } catch (e) {}
      });
      await pause(builderPage, 300);
      if (okCard) break;
    }
    if (!okCard) await shot(builderPage, "4b-crew-card");
    note(
      "4 builder: Build > Crews card still shows Contact, Phone and Email",
      !!okCard,
      `${rows} crew cards · ` + (okCard ? `${okCard} shows all three` : `no card showed all three (a row only shows when its value is filled in): ${seen.join("; ")}`)
    );
  } catch (e) {
    await shot(builderPage, "4x-error");
    note("4 builder: Build > Crews card still shows Contact, Phone and Email", false, "walk error: " + String(e).slice(0, 300));
  }
} finally {
  // ═══ 5. Cleanup: the crew removes the entry this walk added, found by its note, and nothing else ═══
  try {
    if (!added) {
      note("5 cleanup: crew removed the time off this walk added", true, "nothing was added (the save in step 1 never went out), so nothing to remove");
    } else {
      const page = await boot("crew-cleanup");
      await login(page, HATS.crew.email, HATS.crew.pass);
      // The entry has to come back from the server on a fresh sign-in: that proves it was stored
      let mine = [];
      for (let i = 0; i < 10; i++) {
        mine = await entriesWithMark(page);
        if (mine.length) break;
        await pause(page, 2000);
      }
      const startedWith = mine.length;
      let removed = false;
      let why = "";
      if (!mine.length) {
        why = "the entry did not come back on a fresh crew sign-in (it was never stored, or is not readable)";
      } else {
        await ev(page, () => {
          try {
            openSettings();
          } catch (e) {}
        });
        await pause(page, 500);
        await tap(page, page.locator("#settingsBody").getByText("My schedule", { exact: true }));
        await pause(page, 900);
        const d = await tapCalDay(page, ISO1);
        await shot(page, "5a-crew-day-before-remove");
        const row = page.locator("#dayBody .row", { hasText: MARK });
        if (!d.found || !(await row.count())) {
          why = "the day sheet did not list this walk's entry";
        } else {
          await tap(page, row.first().getByRole("button", { name: "Remove" }));
          await pause(page, 700);
          const left = await entriesWithMark(page);
          const sy = await settle(page);
          await shot(page, "5b-crew-after-remove");
          const toastsSeen = await toasts(page);
          const refused = toastsSeen.some((t) => /^Not saved/.test(t)) || sy.refused > 0 || /Not saved/i.test(sy.pill);
          removed = left.length === 0 && !refused;
          why = `${startedWith} entry before, ${left.length} on the crew phone after · pill "${sy.pill}" refused ${sy.refused} · toasts ${JSON.stringify(toastsSeen)}`;
        }
      }
      // The builder's phone listens live, so it should drop the entry too (information only)
      let builderLeft = "builder not checked";
      if (builderOK && removed) {
        let n = 1;
        for (let i = 0; i < 15 && n; i++) {
          n = (await entriesWithMark(builderPage)).length;
          if (n) await pause(builderPage, 2000);
        }
        builderLeft = n ? "BUILDER STILL SHOWS IT after 30s" : "builder's phone dropped it too";
      }
      note("5 cleanup: crew removed the time off this walk added", removed, `${why} · ${builderLeft}`);
      await page._ctx.close();
    }
  } catch (e) {
    note("5 cleanup: crew removed the time off this walk added", false, "walk error, ENTRY MAY REMAIN (note \"" + MARK + "\", " + ISO1 + " to " + ISO2 + "): " + String(e).slice(0, 250));
  }

  const errs = [crewPage, builderPage, homePage].flatMap((p) => p._cons.map((c) => p._tag + ": " + c));
  if (errs.length) console.log("page errors:\n  " + errs.slice(0, 12).join("\n  "));
  await browser.close();
  const fail = checks.filter((c) => !c.ok);
  writeFileSync(DIR + "/SCORE.json", JSON.stringify({ fail: fail.length, days: [ISO1, ISO2], note: MARK, checks }, null, 2));
  console.log("\nRules time-off walk  " + checks.length + " checks  " + fail.length + " fail");
  if (fail.length) process.exitCode = 1;
}
