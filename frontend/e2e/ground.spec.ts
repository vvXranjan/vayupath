import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/** The seat at night, control towers, and how complete the map is. */

const OUTSIDE = /openfreemap|mapterhorn|earthdata|eox|arcgis|rainviewer/;
test.use({ viewport: { width: 1280, height: 800 } });
async function open(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource|ERR_FAILED|AJAXError|Failed to fetch/.test(m.text())) problems.push(m.text());
  });
  await page.route(OUTSIDE, (r) => r.abort());
  await page.goto("/?debug&notour");
  await expect(page.locator("#status")).toContainText("aircraft");
  return problems;
}
const state = (page: Page, code: string) => page.evaluate(`(() => { const { feed, view, panel } = vayu; return ${code}; })()`);
const shown = (page: Page, layer: string) => state(page, `view.map.getLayoutProperty("${layer}", "visibility") ?? "visible"`);

test("how complete the map is, in the visitor's words", async ({ page }) => {
  const problems = await open(page);
  await expect(page.locator("#whole")).toHaveText("We hear about 6 in 10 flights in India");
  await page.locator("#whole").click();
  await expect(page.locator("#whole-box")).toContainText("217 take-offs and landings an hour");
  await expect(page.locator("#whole-rows tr").filter({ hasText: "Ahmedabad" })).toHaveText("Ahmedabad010");
  const { violations } = await new AxeBuilder({ page }).include("#whole-box").analyze();
  expect(violations).toEqual([]);
  // Another box takes its place.
  await page.locator("#ring").click();
  await expect(page.locator("#whole-box")).toBeHidden();
  await expect(page.locator("#check")).toBeVisible();
  expect(problems).toEqual([]);
});

test("climb a control tower, look around, zoom and leave", async ({ page }) => {
  const problems = await open(page);
  const list = async (name: string) => {
    await page.locator("#q").fill(name);
    await page.locator("#q").press("Enter");
    await expect(page.locator("#list")).toBeVisible();
  };
  // Mumbai's tower is not on the open map, so nothing is offered there.
  await list("Mumbai");
  await expect(page.locator("#list-tower")).toBeHidden();
  await list("Bengaluru");
  await page.locator("#list-tower").click();
  await expect.poll(() => state(page, "view.view")).toBe("tower");
  await page.waitForTimeout(1500);
  const at = (await state(page, "[view.map.getCenter().lat, view.watch.yaw, view.watch.fov]")) as number[];
  expect(Math.abs(at[0] - 13.199)).toBeLessThan(0.05);
  await page.mouse.move(700, 500);
  await page.mouse.down();
  await page.mouse.move(500, 480, { steps: 5 });
  await page.mouse.up();
  expect(await state(page, "view.watch.yaw")).not.toBe(at[1]);
  await page.mouse.wheel(0, -400);
  await expect.poll(async () => (await state(page, "view.watch.fov")) as number).toBeLessThan(at[2]);
  await expect(page.locator("#sound")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect.poll(() => state(page, "view.view")).toBe("tilt");
  expect(await state(page, "view.tower")).toBeNull();
  // And from the tower straight into a seat
  await list("Bengaluru");
  await page.locator("#list-tower").click();
  await state(page, "panel.select([...feed.aircraft.values()].find((m) => !m.report.ground).report.hex)");
  await page.locator('[data-view="cockpit"]').click();
  await expect.poll(() => state(page, "view.view")).toBe("cockpit");
  expect(await state(page, "view.tower")).toBeNull();
  expect(problems).toEqual([]);
});

test("low at night there are street lamps and lit windows, and none by day or from high up", async ({ page }) => {
  const problems = await open(page);
  await state(page, "(() => { feed.stream.close(); feed.open = () => {}; })()");
  await state(page, `(() => { const m = [...feed.aircraft.values()].find((m) => !m.report.ground); Object.assign(m.report, { t: feed.now(), seen: feed.now(), alt: 260, vrate: 0, lat: 13.2, lon: 77.6, track: 90 });
    view.setLight("night"); panel.select(m.report.hex); view.setView("cockpit"); })()`);
  await expect.poll(() => state(page, "view.low"), { timeout: 20_000 }).toBe(true);
  await expect.poll(() => shown(page, "lamps")).toBe("visible");
  expect(await shown(page, "roofs")).toBe("visible");
  await state(page, 'view.setLight("day")');
  expect(await shown(page, "lamps")).toBe("none");
  expect(await shown(page, "town")).toBe("visible");
  await state(page, 'view.setView("tilt")');
  await expect.poll(() => shown(page, "town")).toBe("none");
  expect(problems).toEqual([]);
});

test("the details do not cover the instruments", async ({ page }) => {
  await open(page);
  await state(page, "(() => { panel.select([...feed.aircraft.values()].find((m) => !m.report.ground).report.hex); view.setView('cockpit'); })()");
  await page.waitForTimeout(1500);
  const box = (await page.locator("#strip").boundingBox())!;
  const title = (await page.locator("#block").boundingBox())!;
  expect(box.x + box.width).toBeLessThan(360);
  expect(box.y).toBeGreaterThanOrEqual(title.y + title.height);
  expect(box.y + box.height).toBeLessThan(560);
});
