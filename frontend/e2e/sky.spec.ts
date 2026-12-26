import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/** The clock, day and night by themselves, the view from a seat, and aircraft near you. */

const OUTSIDE = /openfreemap|mapterhorn|earthdata|eox|arcgis|rainviewer/;
test.use({ viewport: { width: 1280, height: 800 } });
async function open(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource|ERR_FAILED|AJAXError|Failed to fetch/.test(m.text())) problems.push(m.text());
    if (m.type() === "warning" && /Outside:/.test(m.text())) problems.push(m.text());
  });
  await page.route(OUTSIDE, (r) => r.abort());
  await page.goto("/?debug&notour");
  await expect(page.locator("#status")).toContainText("aircraft");
  return problems;
}
const state = (page: Page, code: string) => page.evaluate(`(() => { const { feed, view, panel } = vayu; return ${code}; })()`);
const sit = (page: Page, seat: string) => state(page, `(() => { panel.select([...feed.aircraft.values()].sort((a, b) => b.report.t - a.report.t).find((m) => !m.report.ground && m.report.alt > 8000).report.hex); view.setView("${seat}"); })()`);

test("the clock shows Indian time and the light follows the sun", async ({ page }) => {
  const problems = await open(page);
  const ist = new Intl.DateTimeFormat("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
  await expect.poll(async () => {
    const text = (await page.locator("#clock").textContent()) ?? "";
    return [0, 60_000].some((back) => text.startsWith(`${ist.format(Date.now() - back)} IST, `));
  }).toBe(true);
  await expect(page.locator("#clock")).toHaveText(/IST, (night|dawn|morning|afternoon|evening|dusk)$/);
  // Move only the sun: noon over India, then midnight.
  const shift = (utc: number) => `(() => { const now = feed.now(); view.skyShift = (${utc} * 3600 - (now % 86400) + 86400) % 86400; view.setLight("auto", true); return view.night; })()`;
  expect(await state(page, shift(6.7))).toBe(0);
  await expect(page.locator("body")).not.toHaveClass(/night/);
  expect(await state(page, shift(18.7))).toBe(1);
  await expect(page.locator("body")).toHaveClass(/night/);
  expect(problems).toEqual([]);
});

test("sky, stars and lamps are drawn from a seat at any hour, and not on the open map", async ({ page }) => {
  const problems = await open(page);
  expect(await state(page, "view.outside.drawn")).toBe(0);
  await sit(page, "window");
  await expect.poll(() => state(page, "view.outside.drawn"), { timeout: 30_000 }).toBeGreaterThan(1);
  for (const hour of [0.5, 6.7, 12.4, 13.2, 18.7]) {
    const before = (await state(page, "view.outside.drawn")) as number;
    await state(page, `(() => { view.skyShift = (${hour} * 3600 - (feed.now() % 86400) + 86400) % 86400; view.setLight("auto", true); })()`);
    await expect.poll(() => state(page, "view.outside.drawn"), { timeout: 30_000 }).toBeGreaterThan(before);
  }
  await state(page, 'view.setView("tilt")');
  await page.waitForTimeout(500);
  const after = await state(page, "view.outside.drawn");
  await page.waitForTimeout(1500);
  expect(await state(page, "view.outside.drawn")).toBe(after);
  expect(problems).toEqual([]);
});

test("buttons fade in a seat and come back with the mouse", async ({ page }) => {
  await open(page);
  await sit(page, "cockpit");
  await expect(page.locator("body")).toHaveClass(/resting/, { timeout: 25_000 });
  await expect(page.locator("footer")).toBeVisible();
  await expect.poll(() => page.locator("#tools").evaluate((e) => getComputedStyle(e).opacity)).toBe("0");
  await expect(page.locator("footer").first()).toContainText("Not for navigation");
  await page.mouse.move(500, 400);
  await expect(page.locator("body")).not.toHaveClass(/resting/);
  // A button in use from the keyboard keeps them there.
  await page.keyboard.press("Tab");
  await page.locator("#side").focus();
  await page.waitForTimeout(6500);
  await expect(page.locator("body")).not.toHaveClass(/resting/);
  await state(page, 'view.setView("tilt")');
  await expect(page.locator("body")).not.toHaveClass(/resting/);
});

test("change between the middle seat and the pilot's seat", async ({ page }) => {
  const problems = await open(page);
  await sit(page, "cockpit");
  await expect(page.locator("#side")).toHaveText("Pilot's seat");
  await page.locator("#side").click();
  await expect(page.locator("#side")).toHaveText("Middle seat");
  expect(await state(page, "view.inside.behind")).toBe(false);
  expect(problems).toEqual([]);
});

test("aircraft near me, with and without leave to know the place", async ({ page, context }) => {
  const problems = await open(page);
  // Not allowed: the middle of the map is used, and it says so.
  await page.locator("#near-me").click();
  await expect(page.locator("#list-title")).toHaveText("Near the middle of the map", { timeout: 15_000 });
  await expect(page.locator("#list-note")).toContainText("Your place is not known");
  await page.locator("#near-me").click();
  await expect(page.locator("#list")).toBeHidden();
  await context.grantPermissions(["geolocation"]);
  const at = (await state(page, "(() => { const p = [...feed.aircraft.values()].find((m) => !m.report.ground && m.report.alt > 5000).place(feed.now()); return [p.lat, p.lon]; })()")) as number[];
  await context.setGeolocation({ latitude: at[0], longitude: at[1] });
  await page.locator("#near-me").click();
  await expect(page.locator("#list-title")).toHaveText("Near you");
  await expect(page.locator("#list-rows li").first()).toContainText(/up|away/);
  const { violations } = await new AxeBuilder({ page }).include("#list").analyze();
  expect(violations).toEqual([]);
  await page.locator("#list-rows button").first().click();
  await expect.poll(() => state(page, "!!view.picked")).toBe(true);
  expect(problems).toEqual([]);
});

test("the followed aircraft carries its lights, by night and by day, and none hang in the air after", async ({ page }) => {
  // Without a graphics card, one redraw can take many seconds.
  test.setTimeout(200_000);
  const problems = await open(page);
  // What the page asks to be drawn. How soon it is drawn depends on the test computer.
  const glows = () => state(page, '(view.draw(performance.now()), view.overlay._props.layers.flat().find((l) => l.id === "plane-lamps")?.props.data.map((g) => g.colour.slice(0, 3).join()) ?? [])') as Promise<string[]>;
  for (const light of ["night", "day"]) {
    await state(page, `view.setLight("${light}")`);
    await sit(page, "follow");
    await expect.poll(async () => { const all = await glows(); return all.includes("255,45,35") && all.includes("40,255,120"); }, { timeout: 50_000 }).toBe(true);
  }
  await state(page, "panel.select(null)");
  expect(await glows()).toEqual([]);
  expect(problems).toEqual([]);
});
