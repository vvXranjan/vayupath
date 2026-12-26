import { expect, type Page, test } from "@playwright/test";

/** Tries to break the page: random use, broken data, lost things, odd screens, wrong clocks. */

const OUTSIDE = /openfreemap|mapterhorn|earthdata|eox|arcgis|rainviewer/;
test.use({ viewport: { width: 1200, height: 760 } });

function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(`${e.message}\n${e.stack?.slice(0, 400)}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource|ERR_FAILED|AJAXError|Failed to fetch|ERR_CONNECTION/.test(m.text())) problems.push(m.text());
  });
  return problems;
}
async function open(page: Page, path = "/?debug&notour"): Promise<string[]> {
  const problems = watch(page);
  await page.route(OUTSIDE, (r) => r.abort());
  await page.goto(path);
  await expect(page.locator("#status")).toContainText("aircraft");
  return problems;
}
const state = (page: Page, code: string) => page.evaluate(`(() => { const { feed, view, panel } = vayu; return ${code}; })()`);
/** The page still draws, listens and answers. */
async function alive(page: Page): Promise<void> {
  const before = (await state(page, "view.frames")) as number;
  await expect.poll(() => state(page, "view.frames"), { timeout: 30_000 }).toBeGreaterThan(before);
  await expect(page.locator("#status")).toContainText("aircraft");
  await expect(page.locator("body")).not.toHaveClass(/broken/);
}

for (const seed of [1, 2, 3, 4]) {
  test(`random use, round ${seed}`, async ({ page }) => {
    test.setTimeout(240_000);
    const problems = await open(page);
    const done = await page.evaluate(`(async () => {
      let s = ${seed * 7919}; const rnd = (n) => (s = (s * 48271) % 2147483647) % n;
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const { feed, view, panel } = vayu; const log = [];
      HTMLAnchorElement.prototype.click = () => {};
      for (let i = 0; i < 260; i++) {
        const buttons = [...document.querySelectorAll("button, select")].filter((b) => !b.disabled && b.offsetParent);
        const act = rnd(20);
        if (act < 11 && buttons.length) {
          const b = buttons[rnd(buttons.length)];
          log.push(b.id || b.textContent.slice(0, 20));
          if (b.tagName === "SELECT") { b.selectedIndex = rnd(b.options.length); b.dispatchEvent(new Event("change", { bubbles: true })); } else b.click();
        } else if (act < 14) {
          const all = [...feed.aircraft.keys()]; panel.select(rnd(6) ? all[rnd(all.length)] : null); log.push("select");
          if (rnd(2)) view.setView(["tilt", "top", "follow", "window", "cockpit", "runway", "tower"][rnd(7)]);
        } else if (act < 16) { dispatchEvent(new KeyboardEvent("keydown", { key: ["Escape", "ArrowLeft", "ArrowUp", "Tab", "Enter"][rnd(5)], bubbles: true })); log.push("key"); }
        else if (act < 17) { const q = document.querySelector("#q"); q.value = ["", "DEL", "zzz", "highest", "<b>x", "IGO", "flights to Delhi", "🛩️"][rnd(8)]; q.dispatchEvent(new Event("input", { bubbles: true })); q.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); log.push("search"); }
        else if (act < 18) { view.map.easeTo({ zoom: 3 + rnd(14), pitch: rnd(80), bearing: rnd(360), duration: rnd(400) }); log.push("move"); }
        else if (act < 19) { const h = [...feed.aircraft.keys()]; feed.receive({ type: "update", now: feed.now(), meta: feed.meta, gone: [h[rnd(h.length)], view.picked].filter(Boolean) }); log.push("gone"); }
        else { view.skyShift = rnd(86400); view.setLight("auto", true); log.push("time"); }
        await wait(rnd(120));
      }
      return log.length;
    })()`);
    expect(done).toBeGreaterThan(200);
    await page.keyboard.press("Escape");
    await alive(page);
    expect(problems).toEqual([]);
  });
}

test("broken messages from the server do no harm", async ({ page }) => {
  const problems = await open(page);
  await page.evaluate(`(() => {
    const { feed } = vayu; const now = feed.now();
    const good = { hex: "abcdef", t: now, seen: now, lat: 20, lon: 78, ground: false, situation: "cruise" };
    const rows = [null, 5, "x", {}, { ...good, hex: null }, { ...good, lat: NaN }, { ...good, lat: null }, { ...good, lon: "78" }, { ...good, t: null },
      { ...good, hex: "aaaaa1", alt: null, speed: null, track: null, vrate: null, callsign: null }, { ...good, hex: "aaaaa2", alt: 1e9, speed: 1e6, track: -720, vrate: -1e5 },
      { ...good, hex: "aaaaa3", route: [["X"]], path: [], notes: [], bank: 9999 }, { ...good, hex: "aaaaa4", route: "DEL", trail: "x" }, { ...good, hex: "aaaaa5", type: "<img src=x onerror=window.bad=1>", callsign: "<script>" },
      { ...good, hex: "aaaaa6", lat: 89.9999, lon: 179.9999 }, { ...good, hex: "aaaaa7", lat: -90, lon: -180 }];
    for (const data of ["", "{", "null", "5", "[]", '{"type":"update"}', '{"type":"what","now":1}', JSON.stringify({ type: "update", now, meta: feed.meta, aircraft: rows, gone: [null, 7] }), JSON.stringify({ type: "update", now, meta: feed.meta, aircraft: null, gone: null })])
      feed.stream.onmessage({ data });
  })()`);
  await page.waitForTimeout(2500);
  for (const hex of ["aaaaa1", "aaaaa2", "aaaaa3", "aaaaa4", "aaaaa5", "aaaaa6"]) {
    await state(page, `feed.aircraft.has("${hex}") && (panel.select("${hex}"), view.setView("cockpit"))`);
    await page.waitForTimeout(700);
    await state(page, 'view.setView("follow")');
    await page.waitForTimeout(400);
  }
  await state(page, "panel.select(null)");
  expect(await page.evaluate("window.bad")).toBeUndefined();
  await alive(page);
  expect(problems).toEqual([]);
});

test("the aircraft vanishes while we ride in it, in every view", async ({ page }) => {
  // Without a graphics card, one redraw can take many seconds.
  test.setTimeout(180_000);
  const problems = await open(page);
  // The simulator would send the same aircraft again, so the stream is closed.
  await state(page, "(() => { feed.stream.close(); feed.open = () => {}; })()");
  for (const v of ["follow", "window", "cockpit"]) {
    await state(page, `(() => { const m = [...feed.aircraft.values()].sort((a, b) => b.report.t - a.report.t).find((m) => !m.report.ground); panel.select(m.report.hex); view.setView("${v}"); })()`);
    await page.waitForTimeout(1800);
    await state(page, 'feed.receive({ type: "update", now: feed.now(), meta: feed.meta, gone: [view.picked] })');
    await expect.poll(() => state(page, "view.riding"), { timeout: 40_000 }).toBe(false);
  }
  await alive(page);
  expect(problems).toEqual([]);
});

test("no aircraft at all, then a thousand", async ({ page }) => {
  const problems = await open(page);
  await state(page, '(() => { feed.stream.close(); feed.open = () => {}; feed.receive({ type: "snapshot", now: feed.now(), meta: feed.meta, aircraft: [] }); })()');
  await page.waitForTimeout(1500);
  for (const id of ["#airports", "#near-me", "#land", "#coverage"]) await page.locator(id).click();
  await page.waitForTimeout(800);
  await state(page, `feed.receive({ type: "snapshot", now: feed.now(), meta: feed.meta, aircraft: Array.from({ length: 1000 }, (_, i) => ({ hex: (0x800000 + i).toString(16), callsign: "TST" + i, t: feed.now(), seen: feed.now(),
    lat: 8 + (i % 25), lon: 69 + (i % 27), alt: 1000 + (i % 11) * 1000, speed: 200, track: (i * 37) % 360, vrate: (i % 5) - 2, type: ["A20N", "B77W", "AT76", "GLF6", "H145", undefined][i % 6], ground: i % 40 === 0, situation: "cruise",
    trail: Array.from({ length: 40 }, (_, k) => [69 + (i % 27) - k * 0.02, 8 + (i % 25), 5000]) })) })`);
  await expect(page.locator("#status")).toContainText("1000 aircraft");
  await alive(page);
  await state(page, '(() => { panel.select("800001"); view.setView("cockpit"); })()');
  await page.waitForTimeout(2500);
  await alive(page);
  expect(problems).toEqual([]);
});

test("the graphics card resets", async ({ page }) => {
  const problems = await open(page);
  await state(page, '(() => { const m = [...feed.aircraft.values()].sort((a, b) => b.report.t - a.report.t).find((m) => !m.report.ground); panel.select(m.report.hex); view.setView("cockpit"); })()');
  await page.waitForTimeout(2500);
  // First only the sheet with the cockpit, then the map. The map starts the page again.
  await page.evaluate(`(() => { const g = document.querySelector("#inside").getContext("webgl2").getExtension("WEBGL_lose_context"); g.loseContext(); setTimeout(() => g.restoreContext(), 400); })()`);
  await page.waitForTimeout(2500);
  await alive(page);
  const again = page.waitForEvent("load", { timeout: 30_000 });
  await page.evaluate(`(() => { const c = document.querySelector("#map canvas"); const g = (c.getContext("webgl2")).getExtension("WEBGL_lose_context"); g.loseContext(); setTimeout(() => g.restoreContext(), 400); })()`);
  await again;
  await expect(page.locator("#status")).toContainText("aircraft");
  await alive(page);
  expect(problems.filter((p) => !/context/i.test(p))).toEqual([]);
});

test("odd screens, and a window that keeps changing size", async ({ page }) => {
  const problems = await open(page);
  await state(page, '(() => { const m = [...feed.aircraft.values()].sort((a, b) => b.report.t - a.report.t).find((m) => !m.report.ground); panel.select(m.report.hex); view.setView("cockpit"); })()');
  for (const [width, height] of [[320, 480], [280, 653], [844, 390], [2560, 1080], [500, 2000], [1024, 320], [1200, 760]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(700);
    // Every button that shows must be on the screen, or inside a list that scrolls.
    const lost = await page.evaluate(`[...document.querySelectorAll("button, select, input")].filter((b) => b.checkVisibility({ visibilityProperty: true, opacityProperty: true })).filter((b) => {
      const r = b.getBoundingClientRect(); let p = b.parentElement; while (p && !/auto|scroll/.test(getComputedStyle(p).overflow)) p = p.parentElement;
      return !p && r.width > 1 && (r.left < -1 || r.right > innerWidth + 1 || r.top < -1 || r.bottom > innerHeight + 1); }).map((b) => (b.id || b.textContent) + JSON.stringify(b.getBoundingClientRect()))`);
    expect(lost, `${width} by ${height}`).toEqual([]);
  }
  await page.locator('[data-view="tilt"]').click();
  await alive(page);
  expect(problems).toEqual([]);
});

for (const days of [-400, 1]) {
  test(`a computer whose clock is ${days} days off`, async ({ page }) => {
    await page.addInitScript(`{ const real = Date.now.bind(Date); const shift = ${days} * 86400000; const D = Date;
      window.Date = class extends D { constructor(...a) { a.length ? super(...a) : super(real() + shift); } static now() { return real() + shift; } }; }`);
    const problems = await open(page);
    await page.waitForTimeout(6000);
    const ages = (await state(page, "[...feed.aircraft.values()].map((m) => feed.now() - m.report.t)")) as number[];
    expect(Math.min(...ages)).toBeGreaterThan(-5);
    expect(Math.max(...ages)).toBeLessThan(400);
    const ist = new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
    expect([0, 60_000].some((b) => true && ist.format(Date.now() - b)) && (await page.locator("#clock").textContent())).toMatch(new RegExp(`^(${ist.format(Date.now())}|${ist.format(Date.now() - 60_000)})`));
    await alive(page);
    expect(problems).toEqual([]);
  });
}

test("models, settings and every extra address fail to load", async ({ page }) => {
  await page.route(/\.glb|api\/(config|clouds|coverage|routes|history|accuracy|airports|pictures)/, (r) => r.abort());
  const problems = await open(page);
  await state(page, '(() => { const m = [...feed.aircraft.values()].sort((a, b) => b.report.t - a.report.t).find((m) => !m.report.ground); panel.select(m.report.hex); view.setView("cockpit"); })()');
  await page.waitForTimeout(3000);
  await state(page, 'view.setView("window")');
  await page.waitForTimeout(1500);
  await state(page, 'panel.select(null)');
  for (const id of ["#paths", "#coverage", "#replay", "#weather"]) {
    await page.locator(id).click();
    await page.waitForTimeout(500);
  }
  await alive(page);
  expect(problems).toEqual([]);
});
