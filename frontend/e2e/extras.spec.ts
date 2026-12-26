import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/** Airport weather, waiting times, alerts and the sky view. */

const OUTSIDE = /openfreemap|mapterhorn|earthdata|eox|arcgis|rainviewer/;
test.use({ viewport: { width: 1280, height: 800 } });
const report = (more = {}) => ({
  station: "VIDP", lat: 28.567, lon: 77.117, at: Math.floor(Date.now() / 1000) - 600, visibility: 400, wind_from: 120, wind_knots: 6, gust_knots: null,
  temp: 9, clouds: [["OVC", 300]], hidden_sky: false, weather: "FG", raw: "", ...more,
});
async function open(page: Page, airports: unknown = { reports: [report()], delays: { DEL: { minutes: 9.8, landings: 32 } }, loading: false }): Promise<string[]> {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource|ERR_FAILED|AJAXError|Failed to fetch/.test(m.text())) problems.push(m.text());
  });
  await page.route(OUTSIDE, (r) => r.abort());
  await page.route(/api\/airports/, (r) => (typeof airports === "number" ? r.fulfill({ status: airports }) : r.fulfill({ json: airports })));
  await page.goto("/?debug&notour");
  await expect(page.locator("#status")).toContainText("aircraft");
  return problems;
}
const state = (page: Page, code: string) => page.evaluate(`(() => { const { feed, view, panel } = vayu; return ${code}; })()`);
const delhi = async (page: Page) => {
  await page.locator("#q").fill("Delhi");
  await page.locator("#q").press("Enter");
  await expect(page.locator("#list-title")).toHaveText("Delhi (DEL)");
};

test("an airport shows its weather and how long aircraft wait", async ({ page }) => {
  const problems = await open(page);
  await expect(page.locator("#now-rows")).toContainText("Poorest sight");
  await expect(page.locator("#now-rows")).toContainText("Longest wait to land");
  await delhi(page);
  await expect(page.locator("#list-weather")).toContainText("One can see 400 m, fog. Wind 11 km/h from the south-east. 9°C. Overcast at 90 m.");
  await expect(page.locator("#list-delay")).toContainText("about 10 min. Measured on 32 landings");
  await page.locator("#airports").click();
  await expect(page.locator("#list-rows li").filter({ hasText: "Delhi" }).first()).toContainText("10 min wait");
  await expect(page.locator("#list-weather")).toBeHidden();
  expect(problems).toEqual([]);
});

test("without reports, old ones or a broken answer, nothing is claimed", async ({ page }) => {
  for (const answer of [404, 500, { reports: null, delays: null }, { reports: [report({ at: 1000 })], delays: { DEL: { minutes: null } } }]) {
    const problems = await open(page, answer);
    await page.waitForTimeout(1200);
    await delhi(page);
    await expect(page.locator("#list-weather")).toBeHidden();
    await expect(page.locator("#list-delay")).toBeHidden();
    await expect(page.locator("#now-rows")).not.toContainText("Poorest sight");
    expect(problems).toEqual([]);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("the haze an airport reports is seen from the cockpit, and can be turned off", async ({ page }) => {
  const problems = await open(page);
  await state(page, `(() => { feed.stream.close(); feed.open = () => {}; const m = [...feed.aircraft.values()].find((m) => !m.report.ground);
    Object.assign(m.report, { t: feed.now(), seen: feed.now(), alt: 500, vrate: 0, speed: 70, lat: 28.6, lon: 77.0, track: 104 }); panel.select(m.report.hex); view.setView("cockpit"); })()`);
  await expect.poll(() => state(page, "view.below?.report.station"), { timeout: 30_000 }).toBe("VIDP");
  await expect(page.locator("#credit-sky")).toContainText("Delhi at");
  await page.mouse.move(300, 300);
  await page.locator("#haze").click();
  await expect(page.locator("#haze")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#credit-sky")).toBeHidden();
  expect(problems).toEqual([]);
});

test("alerts for a saved flight, also when the browser refuses them", async ({ page }) => {
  await page.addInitScript(`localStorage.setItem("vayupath-saved", '{"flights":[{"hex":"abcdef","callsign":"IGO77"}],"airports":[]}');`);
  const problems = await open(page);
  const row = page.locator("#now-rows button").filter({ hasText: "Alert me" });
  await expect(row).toContainText("Off");
  await row.click();
  await expect(row).toContainText("On");
  await expect(page.locator("#said")).toContainText("Alerts are on");
  // Wait for the first look, which starts the settling time. Then skip that time and let the flight appear.
  await expect.poll(() => state(page, "panel.watch.since !== null")).toBe(true);
  await state(page, "(() => { panel.watch.since -= 200; })()");
  await state(page, `feed.receive({ type: "update", now: feed.now(), meta: feed.meta, aircraft: [{ hex: "abcdef", callsign: "IGO77", t: feed.now(), seen: feed.now(),
    lat: 24, lon: 75, alt: 11000, alt_src: "baro", speed: 230, track: 205, vrate: 0, type: "A20N", ground: false, situation: "cruise" }] })`);
  await expect(page.locator("#said")).toContainText("IGO77 is in the air.");
  await page.reload();
  await expect(page.locator("#now-rows button").filter({ hasText: "Alert me" })).toContainText("On");
  expect(problems).toEqual([]);
});

/** Newer Chromium asks for leave to use the motion sensors, and refuses by itself without a screen. */
const sensors = (page: Page, answer: string) => page.addInitScript(`DeviceOrientationEvent.requestPermission = async () => "${answer}";`);

test("point at the sky says so when the motion sensors are refused", async ({ page }) => {
  await sensors(page, "denied");
  const problems = await open(page);
  await page.locator("#near-me").click();
  await page.locator("#list-sky").click();
  await expect(page.locator("#sky-note")).toContainText("sensors are not allowed here. Drag to look around");
  const yaw = await state(page, "panel.sky.hand.yaw");
  await page.keyboard.press("ArrowRight");
  expect(await state(page, "panel.sky.hand.yaw")).not.toBe(yaw);
  expect(problems).toEqual([]);
});

test("point at the sky: drag, keys, a tap, no camera, and closing", async ({ page }) => {
  await sensors(page, "granted");
  const problems = await open(page);
  await page.locator("#near-me").click();
  await page.locator("#list-sky").click();
  await expect(page.locator("#sky")).toBeVisible();
  await expect(page.locator("#sky-note")).toContainText("Drag to look around");
  await page.locator("#sky-camera").click();
  await expect(page.locator("#sky-note")).toContainText("camera is not available");
  const yaw = await state(page, "panel.sky.hand.yaw");
  await page.mouse.move(600, 300);
  await page.mouse.down();
  await page.mouse.move(400, 260, { steps: 4 });
  await page.mouse.up();
  expect(await state(page, "panel.sky.hand.yaw")).not.toBe(yaw);
  await page.keyboard.press("ArrowRight");
  // Broken and empty readings of the sensors change nothing.
  await page.evaluate(`for (const init of [{}, { alpha: null, beta: 1, gamma: 1, absolute: true }, { alpha: NaN, beta: 1, gamma: 1, absolute: true }]) { try { dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", init)); } catch {} }`);
  expect(await state(page, "panel.sky.sensors")).toBe(false);
  await page.evaluate(`dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", { alpha: 270, beta: 100, gamma: 0, absolute: true }))`);
  await expect(page.locator("#sky-note")).toContainText("Compasses can be");
  const { violations } = await new AxeBuilder({ page }).include("#sky").analyze();
  expect(violations).toEqual([]);
  // An aircraft straight ahead of the phone
  await state(page, `(() => { const { lat, lon } = panel.me; panel.sky.gaze = { forward: [0.7, 0, 0.7], up: [-0.7, 0, 0.7] }; panel.sky.fix = 0;
    feed.receive({ type: "update", now: feed.now(), meta: feed.meta, aircraft: [{ hex: "abcdef", callsign: "IGO77", t: feed.now(), seen: feed.now(), lat, lon: lon + 9 / (111.32 * Math.cos(lat * Math.PI / 180)), alt: 9000, speed: 1, track: 90, vrate: 0, ground: false, situation: "cruise" }] }); })()`);
  await expect.poll(() => state(page, 'panel.sky.drawn.some((d) => d.hex === "abcdef")')).toBe(true);
  await page.mouse.click(640, 400);
  await expect(page.locator("#sky")).toBeHidden();
  await expect.poll(() => state(page, "view.picked")).toBe("abcdef");
  expect(problems).toEqual([]);
});
