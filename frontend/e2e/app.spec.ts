import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const OUTSIDE = /openfreemap|mapterhorn|earthdata/;

/** Opens the page with every outside map host blocked, and collects anything that went wrong. */
async function open(page: Page, path = "/?debug&notour"): Promise<string[]> {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource|ERR_FAILED|AJAXError|Failed to fetch/.test(m.text()))
      problems.push(m.text());
  });
  await page.route(OUTSIDE, (r) => r.abort());
  await page.goto(path);
  return problems;
}
const state = (page: Page, code: string) => page.evaluate(`(() => { const { feed, view, panel, tour } = vayu; return ${code}; })()`);
const first = "[...feed.aircraft.values()].find((m) => !m.report.ground).report";

test("aircraft appear even when every map tile is blocked", async ({ page }) => {
  const problems = await open(page);
  await expect(page.locator("#status")).toContainText(/\d+ aircraft/);
  await expect.poll(() => state(page, "view.frames")).toBeGreaterThan(2);
  expect(problems).toEqual([]);
});

test("search with the keyboard, read the strip, close with Escape", async ({ page }) => {
  const problems = await open(page);
  await expect(page.locator("#status")).toContainText("aircraft");
  await page.locator("#q").fill("sim00");
  await expect(page.locator("#hits li")).toHaveCount(8);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.locator("#strip .call dd").first()).toContainText("SIM00");
  await expect(page.locator("#strip .sure")).toContainText("Last position is");
  await page.keyboard.press("Escape");
  await expect(page.locator("#strip")).toBeHidden();
  await page.locator("#q").fill("zzzz");
  await expect(page.locator("#hits")).toContainText("Not on the map right now");
  await page.locator("#q").fill("((((*[");
  await expect(page.locator("#hits")).toContainText("Not on the map right now");
  expect(problems).toEqual([]);
});

test("all cameras work, and losing the aircraft gives the map back", async ({ page }) => {
  const problems = await open(page);
  await expect(page.locator("#status")).toContainText("aircraft");
  await expect(page.getByRole("button", { name: "Follow" })).toBeDisabled();
  const hex = (await state(page, `${first}.hex`)) as string;
  await state(page, `panel.select("${hex}")`);
  for (const name of ["Follow", "Cockpit", "Above", "Follow", "3D", "Cockpit"]) {
    await page.getByRole("button", { name, exact: true }).click();
    await page.waitForTimeout(600);
    const zoom = await state(page, "view.map.getZoom()");
    expect(Number.isFinite(zoom)).toBe(true);
  }
  await state(page, `feed.aircraft.delete("${hex}")`);
  await expect(page.locator("#strip .sure")).toContainText("Signal lost");
  expect(await state(page, "[view.riding, view.map.dragPan.isEnabled(), view.map.scrollZoom.isEnabled()]")).toEqual([false, true, true]);
  expect(problems).toEqual([]);
});

test("side panels never overlap, whatever order they are opened in", async ({ page }) => {
  const problems = await open(page);
  await expect(page.locator("#ring")).toBeVisible();
  const open_ = ["#paths", "#coverage", "#ring", "#paths", "#ring", "#coverage", "#paths"];
  for (const id of open_) {
    await page.locator(id).click();
    await expect(page.locator("aside:visible")).toHaveCount(1);
  }
  await page.locator("#q").fill("lucknow");
  await page.keyboard.press("Enter");
  await expect(page.locator("aside:visible")).toHaveCount(1);
  await expect(page.locator("#list-title")).toContainText("LKO");
  for (let i = 0; i < 9; i++) await page.locator("#paths").click();
  await expect(page.locator("#paths-box")).toBeVisible();
  expect(problems).toEqual([]);
});

test("the full day of paths draws and saves as a picture", async ({ page }) => {
  const problems = await open(page);
  await expect(page.locator("#status")).toContainText("aircraft");
  await page.locator("#paths").click();
  await expect(page.locator("#paths-text")).toContainText("Nothing recorded yet");
  await expect(page.locator("#paths-save")).toBeDisabled();
  await page.locator("#paths-sample").click();
  await expect(page.locator("#paths-text")).toContainText("22 December 2026");
  const file = page.waitForEvent("download", { timeout: 60_000 });
  await page.locator("#paths-save").click();
  expect((await file).suggestedFilename()).toBe("vayupath-flight-paths.png");
  expect(problems).toEqual([]);
});

test("a failed download of paths says so and can be tried again", async ({ page }) => {
  await open(page);
  await page.route("**/api/routes/sample", (r) => r.fulfill({ status: 500 }));
  await page.locator("#paths").click();
  await page.locator("#paths-sample").click();
  await expect(page.locator("#paths-text")).toContainText("Could not load");
  await page.unroute("**/api/routes/sample");
  await page.locator("#paths-sample").click();
  await expect(page.locator("#paths-text")).toContainText("1,823 aircraft");
});

test("light can be fixed, is remembered, and auto follows the sun", async ({ page }) => {
  const problems = await open(page);
  await expect(page.locator("#light")).toHaveText("Light: auto");
  await page.locator("#light").click();
  await page.locator("#light").click();
  await expect(page.locator("body")).toHaveClass(/night/);
  await page.reload();
  await expect(page.locator("#light")).toHaveText("Light: night");
  await expect(page.locator("body")).toHaveClass(/night/);
  await page.locator("#light").click();
  for (const [iso, night] of [["2026-12-24T12:00:00+05:30", 0], ["2026-12-24T23:00:00+05:30", 1]] as const) {
    await state(page, `(feed.now = () => ${Date.parse(iso) / 1000}, view.setLight())`);
    expect(await state(page, "view.night")).toBe(night);
  }
  expect(problems).toEqual([]);
});

test("the tour starts alone once, only once, and any touch stops it", async ({ page }) => {
  const problems = await open(page, "/?debug");
  await expect(page.locator("#tour")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#tour-text")).toContainText("aircraft over India in this simulation");
  await page.mouse.click(700, 250);
  await expect(page.locator("#tour")).toBeHidden();
  await expect(page.locator("#tools")).toBeVisible();
  await page.reload();
  await expect(page.locator("#status")).toContainText("aircraft");
  await page.waitForTimeout(4000);
  await expect(page.locator("#tour")).toBeHidden();
  expect(problems).toEqual([]);
});

test("the tour can be skipped at every step and never leaves the map stuck", async ({ page }) => {
  const problems = await open(page);
  await expect(page.locator("#status")).toContainText("aircraft");
  for (const wait of [200, 7000, 15_000]) {
    await page.locator("#tour-start").click();
    await page.waitForTimeout(wait);
    await page.keyboard.press("Escape");
    await expect(page.locator("#tour")).toBeHidden();
    expect(await state(page, "[tour.running, view.riding, view.map.dragPan.isEnabled()]")).toEqual([false, false, true]);
    await page.keyboard.press("Escape");
  }
  expect(problems).toEqual([]);
});

test("people who ask for less motion get no automatic tour", async ({ browser }) => {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  await open(page, "http://127.0.0.1:8099/?debug");
  await expect(page.locator("#status")).toContainText("aircraft");
  await page.waitForTimeout(4000);
  await expect(page.locator("#tour")).toBeHidden();
  await page.close();
});

test("a lost server is reported, then recovers by itself", async ({ page, context }) => {
  await open(page);
  await expect(page.locator("#status")).toContainText(/\d+ aircraft/);
  await state(page, "(feed.stream.close(), feed.heardAt = -1e9)");
  await context.setOffline(true);
  await expect(page.locator("#status")).toContainText("Connection lost");
  await context.setOffline(false);
  await expect(page.locator("#status")).toContainText(/\d+ aircraft/, { timeout: 30_000 });
});

test("a server that never answers is explained", async ({ page }) => {
  await page.route("**/api/stream", (r) => r.abort());
  await open(page);
  await expect(page.locator("#status")).toContainText("Cannot reach the VayuPath server", { timeout: 30_000 });
});

test("a browser without 3D support gets a clear message", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.route(OUTSIDE, (r) => r.abort());
  await page.goto("/");
  await expect(page.locator("#status")).toContainText("cannot draw the 3D map");
});

test("blocked storage does not matter", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { get: () => { throw new DOMException("no", "SecurityError"); } });
  });
  const problems = await open(page);
  await page.locator("#light").click();
  await expect(page.locator("#light")).toHaveText("Light: day");
  await expect(page.locator("#status")).toContainText("aircraft");
  expect(problems).toEqual([]);
});

test("hostile text from the feed stays text", async ({ page }) => {
  const problems = await open(page);
  await expect(page.locator("#status")).toContainText("aircraft");
  await state(page, `feed.receive({ type: "update", now: feed.now(), meta: feed.meta, aircraft: [{
    ...${first}, hex: "abcdef", callsign: "<img src=x onerror=window.bad=1>", reg: "<b>x</b>", notes: ["<script>window.bad=1</script>"] }] })`);
  await state(page, `panel.select("abcdef")`);
  await expect(page.locator("#strip .call dd").first()).toContainText("<img src=x");
  await page.locator("#odd").click();
  await expect(page.locator("#list-rows")).toContainText("<script>");
  expect(await page.evaluate("window.bad")).toBeUndefined();
  expect(problems).toEqual([]);
});

test("missing values never show as NaN or undefined", async ({ page }) => {
  const problems = await open(page);
  await expect(page.locator("#status")).toContainText("aircraft");
  await state(page, `feed.receive({ type: "update", now: feed.now(), meta: feed.meta, aircraft: [
    { hex: "aaaaaa", t: feed.now(), seen: feed.now(), lat: 20, lon: 78, ground: false, situation: "busy" },
    { hex: "bbbbbb", t: feed.now(), seen: feed.now(), lat: 20, lon: 78, ground: true, situation: "busy" }] })`);
  for (const hex of ["aaaaaa", "bbbbbb"]) {
    await state(page, `panel.select("${hex}")`);
    await page.locator("[data-view=follow]").click();
    await page.waitForTimeout(500);
    expect(await page.locator("#strip").innerText()).not.toMatch(/NaN|undefined|null|Infinity/);
  }
  expect(problems).toEqual([]);
});

test("phone: nothing overflows and the buttons are big enough to tap", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
  const problems = await open(page, "http://127.0.0.1:8099/?debug&notour");
  await expect(page.locator("#status")).toContainText("aircraft");
  for (const id of [null, "#paths", "#replay", "#ring"]) {
    if (id) await page.locator(id).tap();
    await page.waitForTimeout(300);
    expect(await page.evaluate("document.documentElement.scrollWidth <= innerWidth")).toBe(true);
    for (const el of await page.locator("aside:visible, #tools, #block").all()) {
      const box = (await el.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(360);
      expect(box.y).toBeGreaterThanOrEqual(0);
    }
  }
  for (const b of await page.locator("#tools button").all()) {
    expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await b.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  }
  expect(problems).toEqual([]);
  await page.close();
});

test("small screen: the followed aircraft is not hidden behind the panels", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await open(page, "http://127.0.0.1:8099/?debug&notour");
  await expect(page.locator("#status")).toContainText("aircraft");
  await state(page, `panel.select(${first}.hex)`);
  await page.locator("[data-view=follow]").tap();
  await page.waitForTimeout(2500);
  const y = (await state(page, `(() => { const m = feed.aircraft.get(view.picked), p = m.place(feed.now());
    return view.overlay._deck.getViewports()[0].project([p.lon, p.lat, p.alt * view.stretch])[1]; })()`)) as number;
  const top = await page.evaluate("document.querySelector('#block').getBoundingClientRect().bottom");
  const bottom = await page.evaluate("document.querySelector('#strip').getBoundingClientRect().top");
  expect(y).toBeGreaterThan(top as number);
  expect(y).toBeLessThan(bottom as number);
  await page.locator("[data-view=tilt]").tap();
  await page.waitForTimeout(800);
  expect(await state(page, "view.map.getPadding().bottom")).toBe(0);
  await page.close();
});

for (const mode of ["day", "night"]) {
  test(`accessibility check, ${mode}`, async ({ page }) => {
    await page.addInitScript(`try { localStorage.setItem("vayupath-light", "${mode}") } catch {}`);
    await open(page);
    await expect(page.locator("#status")).toContainText("aircraft");
    const check = async () => {
      const { violations } = await new AxeBuilder({ page }).exclude(".maplibregl-canvas-container").analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
    };
    await check();
    await page.locator("#paths").click();
    await page.locator("#paths-sample").click();
    await expect(page.locator("#paths-text")).toContainText("aircraft");
    await check();
    await page.locator("#ring").click();
    await check();
    await state(page, `panel.select(${first}.hex)`);
    await check();
  });
}

test("a long busy session does not pile up memory or layers", async ({ page }) => {
  const problems = await open(page);
  await expect(page.locator("#status")).toContainText("aircraft");
  const layers = await state(page, "view.map.getStyle().layers.length");
  for (let i = 0; i < 6; i++) {
    for (const id of ["#paths", "#coverage", "#ring", "#light"]) await page.locator(id).click();
    await page.locator("#ring").click();
  }
  await state(page, `(() => { const t = feed.now(); for (let i = 0; i < 3000; i++) feed.receive({ type: "update", now: t + i, meta: feed.meta,
    aircraft: [{ ...${first}, hex: (0xa00000 + (i % 400)).toString(16), t: t + i, seen: t + i }], gone: [] }); })()`);
  expect(await state(page, "Math.max(...[...feed.aircraft.values()].map((m) => m.trail.length))")).toBeLessThanOrEqual(40);
  expect(await state(page, "view.map.getStyle().layers.length")).toBeLessThanOrEqual((layers as number) + 8);
  expect(problems).toEqual([]);
});
