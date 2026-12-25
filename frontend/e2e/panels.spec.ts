import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/** Icons, hover, "Right now", filters, routes and bookmarks. */

const OUTSIDE = /openfreemap|mapterhorn|earthdata|eox|arcgis|rainviewer/;
test.use({ viewport: { width: 1280, height: 800 } });
async function open(page: Page, path = "/?debug&notour"): Promise<string[]> {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource|ERR_FAILED|AJAXError|Failed to fetch/.test(m.text())) problems.push(m.text());
  });
  await page.route(OUTSIDE, (r) => r.abort());
  await page.goto(path);
  await expect(page.locator("#status")).toContainText("aircraft");
  return problems;
}
const state = (page: Page, code: string) => page.evaluate(`(() => { const { feed, view, panel } = vayu; return ${code}; })()`);
const DEL = `["DEL", "New Delhi", 28.566, 77.103]`;
const BOM = `["BOM", "Mumbai", 19.089, 72.868]`;
/** One aircraft half-way from Delhi to Mumbai, and no others. */
const alone = async (page: Page, row = "") => {
  await state(page, "(() => { feed.stream.close(); feed.open = () => {}; feed.aircraft.clear(); })()");
  await state(page, `feed.receive({ type: "update", now: feed.now(), meta: feed.meta, aircraft: [{ hex: "abcdef", callsign: "IGO77", t: feed.now(), seen: feed.now(),
    lat: 24, lon: 75, alt: 11000, alt_src: "baro", speed: 230, track: 205, vrate: 0, type: "A20N", ground: false, situation: "cruise", route: [${DEL}, ${BOM}], ${row} }] })`);
};

test("point at an aircraft to see its name, and click the flat shape to select it", async ({ page }) => {
  const problems = await open(page);
  await alone(page);
  await page.waitForTimeout(1500);
  const [x, y] = (await state(page, `(() => { const p = feed.aircraft.get("abcdef").place(feed.now()); view.map.jumpTo({ center: [p.lon, p.lat], zoom: 5, pitch: 0 });
    const q = view.map.project([p.lon, p.lat]); return [q.x, q.y]; })()`)) as number[];
  await page.waitForTimeout(1500);
  await page.mouse.move(x - 60, y);
  await page.mouse.move(x, y, { steps: 5 });
  await expect(page.locator("#tip")).toContainText("IGO77");
  await expect(page.locator("#tip")).toContainText("Delhi to Mumbai, probably");
  await page.mouse.move(x + 200, y + 100, { steps: 4 });
  await expect(page.locator("#tip")).toBeHidden();
  await page.mouse.click(x, y);
  await expect.poll(() => state(page, "view.picked")).toBe("abcdef");
  expect(problems).toEqual([]);
});

test("the strip shows a route that fits, and drops one that does not", async ({ page }) => {
  const problems = await open(page);
  await alone(page);
  await state(page, `panel.select("abcdef")`);
  const row = page.locator("#strip .way-row");
  await expect(row).toContainText("Delhi (DEL)");
  await expect(row).toContainText("Mumbai (BOM)");
  await expect(row).toContainText(/About .* min left\. Probable route/);
  // It turns round: then our list must be wrong for today.
  await state(page, `feed.receive({ type: "update", now: feed.now(), meta: feed.meta, aircraft: [{ ...feed.aircraft.get("abcdef").report, t: feed.now() + 1, track: 25 }] })`);
  await expect(row).toBeHidden();
  expect(problems).toEqual([]);
});

test("filters hide the rest, survive other panels, and can be undone", async ({ page }) => {
  const problems = await open(page);
  await page.getByRole("button", { name: "Filter" }).click();
  await page.locator("#f-shape").selectOption("heli");
  await expect(page.locator("#f-count")).toContainText(/Showing \d+ of \d+ aircraft/);
  const [kinds, hide] = (await state(page, `[[...new Set([...view.only].map((h) => feed.aircraft.get(h)?.report.type))], view.hideOthers]`)) as [string[], boolean];
  expect(kinds).toEqual(["EC45"]);
  expect(hide).toBe(true);
  await page.locator("#f-close").click();
  await expect(page.getByRole("button", { name: "Filter" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Airports" }).click();
  await page.waitForTimeout(1200);
  expect(await state(page, "view.hideOthers && view.only.size > 0")).toBe(true);
  // A question looks at every aircraft again
  await page.locator("#q").fill("fastest plane");
  await page.locator("#q").press("Enter");
  await expect.poll(() => state(page, "view.hideOthers")).toBe(false);
  await page.locator("#list-close").click();
  await expect.poll(() => state(page, "view.hideOthers")).toBe(true);
  await page.getByRole("button", { name: "Filter" }).click();
  await page.locator("#f-clear").click();
  expect(await state(page, "[view.only, view.hideOthers]")).toEqual([null, false]);
  expect(problems).toEqual([]);
});

test("right now: records open their aircraft, and doubtful values never win", async ({ page }) => {
  const problems = await open(page);
  await expect(page.locator("#now")).toContainText("Highest");
  await expect(page.locator("#now")).toContainText("Fastest");
  await expect(page.locator("#now")).toContainText("Busiest airports");
  await state(page, `feed.receive({ type: "update", now: feed.now(), meta: feed.meta, aircraft: [{ ...[...feed.aircraft.values()][0].report, hex: "badbad", callsign: "BAD1", t: feed.now(), alt: 30000, speed: 900 }] })`);
  await page.waitForTimeout(1500);
  await expect(page.locator("#now")).not.toContainText("BAD1");
  await page.locator("#now-rows button", { hasText: "Fastest" }).click();
  await expect(page.locator("#strip")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator("#now-fold").click();
  await expect(page.locator("#now-rows")).toBeHidden();
  expect(problems).toEqual([]);
});

test("save a flight and an airport, find them after a reload, and remove them", async ({ page }) => {
  await open(page);
  await alone(page);
  await state(page, `panel.select("abcdef")`);
  await page.locator("#keep").click();
  await expect(page.locator("#keep")).toHaveText("Saved");
  await page.keyboard.press("Escape");
  await state(page, `panel.openList({ code: "LKO", name: "Lucknow", lat: 26.76, lon: 80.88, up: 123 })`);
  await page.locator("#list-save").click();
  await page.reload();
  await expect(page.locator("#now")).toContainText("IGO77");
  await expect(page.locator("#now")).toContainText("Not heard now");
  await expect(page.locator("#now")).toContainText("Lucknow (LKO)");
  await page.getByRole("button", { name: "Remove IGO77" }).click();
  await expect(page.locator("#now")).not.toContainText("IGO77");
});

test("damaged or blocked storage does no harm", async ({ page }) => {
  await page.addInitScript(`localStorage.setItem("vayupath-saved", '{"flights":[{"hex":"<b>","callsign":"<img src=x onerror=window.bad=1>"},null,5],"airports":"DEL"}')`);
  const problems = await open(page);
  await page.waitForTimeout(1500);
  await expect(page.locator("#now")).not.toContainText("Saved by you");
  expect(await page.evaluate("window.bad")).toBeUndefined();
  await page.evaluate("Storage.prototype.setItem = () => { throw new Error('no'); }");
  await alone(page);
  await state(page, `panel.select("abcdef")`);
  await page.locator("#keep").click();
  await expect(page.locator("#said")).toContainText("does not allow saving");
  expect(problems).toEqual([]);
});

for (const size of [{ width: 1280, height: 800 }, { width: 1024, height: 768 }, { width: 390, height: 780 }]) {
  test(`panels stay on the screen and apart, ${size.width} wide`, async ({ page }) => {
    await page.setViewportSize(size);
    await open(page);
    await page.waitForTimeout(1200);
    const box = async (id: string) => ((await page.locator(id).isVisible()) ? page.locator(id).boundingBox() : null);
    // The boxes below follow the title block one frame later when it grows, so allow a moment.
    const apart = (a: string, b: string) => expect.poll(async () => {
      const [p, q] = [await box(a), await box(b)];
      return !p || !q || p.x + p.width <= q.x + 1 || q.x + q.width <= p.x + 1 || p.y + p.height <= q.y + 1 || q.y + q.height <= p.y + 1;
    }, { message: `${a} and ${b}`, timeout: 2000 }).toBe(true);
    const check = async () => {
      expect(await page.evaluate("document.documentElement.scrollWidth <= innerWidth")).toBe(true);
      for (const [a, b] of [["#now", "#block"], ["#now", "#tools"], ["#now", "footer"], ["#now", "#strip"], ["#filter-box", "#tools"], ["#filter-box", "#block"], ["#strip", "#tools"], ["#strip", "footer"]]) await apart(a, b);
    };
    await check();
    await page.getByRole("button", { name: "Filter" }).click();
    await check();
    await alone(page);
    await state(page, `panel.select("abcdef")`);
    await check();
  });
}

for (const mode of ["day", "night"]) {
  test(`accessibility of the panels, ${mode}`, async ({ page }) => {
    await page.addInitScript(`try { localStorage.setItem("vayupath-daylight", "${mode}"); localStorage.setItem("vayupath-saved", '{"flights":[{"hex":"800001","callsign":"IGO77"}],"airports":["DEL"]}') } catch {}`);
    await open(page);
    await page.waitForTimeout(1200);
    const check = async () => {
      const { violations } = await new AxeBuilder({ page }).exclude(".maplibregl-canvas-container").analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
    };
    await check();
    await page.getByRole("button", { name: "Filter" }).click();
    await check();
    await alone(page);
    await state(page, `panel.select("abcdef")`);
    await check();
  });
}
