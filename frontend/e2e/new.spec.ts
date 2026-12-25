import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/** The newer features: share links, questions, weather, the landing camera and sound. */

const OUTSIDE = /openfreemap|mapterhorn|earthdata|eox|arcgis|rainviewer/;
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
const state = (page: Page, code: string) => page.evaluate(`(() => { const { feed, view, panel, tour } = vayu; return ${code}; })()`);
const add = (page: Page, row: string) => state(page, `feed.receive({ type: "update", now: feed.now(), meta: feed.meta, aircraft: [{
  t: feed.now(), seen: feed.now(), type: "A20N", ground: false, situation: "busy", bank: 0, alt_src: "baro", ${row} }] })`);
const coming = (km: number, alt: number) =>
  `hex: "abcdef", callsign: "LAND1", lat: ${28.56 - km / 111.2}, lon: 77.1, alt: ${alt}, speed: 75, vrate: -3.6, track: 0, t: feed.now()`;
const ask = async (page: Page, q: string) => {
  await page.locator("#q").fill(q);
  await page.locator("#q").press("Enter");
};

test("a link opens the same aircraft in the same view, and then clears itself", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const problems = await open(page);
  const hex = await state(page, `(() => { const m = [...feed.aircraft.values()].find((m) => !m.report.ground); panel.select(m.report.hex); view.setView("cockpit"); return m.report.hex; })()`);
  await page.getByRole("button", { name: "Share" }).click();
  await expect(page.locator("#said")).toContainText("Link copied");
  const url = (await page.evaluate("navigator.clipboard.readText()")) as string;
  expect(url).toContain(`f=${hex}`);
  expect(url).toContain("v=cockpit");
  await page.goto("about:blank");
  await page.goto(url.replace("/#", "/?debug#"));
  await expect.poll(() => state(page, "[view.picked, view.view]"), { timeout: 30_000 }).toEqual([hex, "cockpit"]);
  expect(await page.evaluate("location.hash")).toBe("");
  await expect(page.locator("#tour")).toBeHidden(); // A first visit, but the link comes first
  expect(problems).toEqual([]);
});

test("a link to an aircraft that has gone explains itself, and shows the place", async ({ page }) => {
  await open(page, "/?debug&notour#f=123456.IGO999&v=window&m=13.2000_77.7000_9.00_40_0&s=1");
  await expect(page.locator("#said")).toContainText("IGO999 is not on the map now", { timeout: 30_000 });
  expect(await state(page, "[view.riding, view.satellite, Math.round(view.map.getZoom()), Math.round(view.map.getCenter().lat)]")).toEqual([false, true, 9, 13]);
  // Same aircraft, next flight
  await add(page, `hex: "123456", callsign: "IGO777", lat: 20, lon: 78, alt: 9000, speed: 220, track: 90, vrate: 0`);
  await page.evaluate("location.hash = 'f=123456.IGO999'");
  await expect(page.locator("#said")).toContainText("now flies as IGO777");
});

test("a harmful link does nothing", async ({ page }) => {
  const problems = await open(page, "/?debug&notour#f=%3Cimg%20src=x%20onerror=window.bad=1%3E&v=runway&a=%3Cb%3E&m=a_b_c_d_e");
  await page.waitForTimeout(1500);
  expect(await page.evaluate("window.bad")).toBeUndefined();
  expect(await state(page, "view.view")).toBe("tilt");
  expect(problems).toEqual([]);
});

test("without a clipboard, the link is put in the address bar", async ({ page }) => {
  await open(page);
  await page.evaluate("Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('no')) } })");
  await page.getByRole("button", { name: "Share" }).click();
  await expect(page.locator("#said")).toContainText("address bar");
  expect(await page.evaluate("location.hash")).toContain("m=");
});

test("ask: a simple question is answered here, and other aircraft step back", async ({ page }) => {
  let sent = 0;
  await page.route("**/api/ask", (r) => { sent++; return r.abort(); });
  const problems = await open(page);
  await add(page, `hex: "aaaaaa", callsign: "IGO42", lat: 28.3, lon: 77.1, alt: 4000, speed: 120, track: 90, vrate: 0, notes: ["Circling in a small area, such as a holding pattern"]`);
  await page.locator("#q").click();
  await expect(page.locator("#hits li").first()).toContainText("circling near Delhi");
  await ask(page, "which planes are circling near delhi?");
  await expect(page.locator("#list-title")).toHaveText("1 aircraft.");
  await expect(page.locator("#list-note")).toContainText("Looked for: circling, within 100 km of Delhi");
  await expect(page.locator("#list-rows button")).toContainText("IGO42");
  expect(await state(page, "[...view.only]")).toEqual(["aaaaaa"]);
  await page.locator("#list-rows button").click();
  expect(await state(page, "view.picked")).toBe("aaaaaa");
  await page.keyboard.press("Escape");
  await page.locator("#list-close").click();
  expect(await state(page, "view.only")).toBeNull();
  expect(sent).toBe(0);
  expect(problems).toEqual([]);
});

test("ask: what it cannot know, and what it does not understand", async ({ page }) => {
  await open(page);
  await ask(page, "which flights are delayed");
  await expect(page.locator("#list-title")).toContainText("cannot tell");
  await ask(page, "planes near Delhi wearing hats");
  await expect(page.locator("#list-note")).toContainText('I did not understand "wearing hats"');
  await ask(page, "purple monkey dishwasher");
  await expect(page.locator("#list-title")).toHaveText("I did not understand that");
  await page.locator("#list-rows button").nth(1).click();
  await expect(page.locator("#list-note")).toContainText("Looked for: IndiGo, in the air");
});

test("ask: the language model helps, fails politely, and cannot put its own words on the page", async ({ page }) => {
  let mode = "good";
  const nothing = { cannot: null, place: null, origin: null, destination: null, within_km: null, airline: null, shape: null, type: null, doing: null, above_m: null, below_m: null, faster_kmh: null, slower_kmh: null, heading: null, name: null, sort: null, count: false };
  await page.route("**/api/config", (r) => r.fulfill({ json: { arcgis_key: null, ask: true } }));
  await page.route("**/api/ask", (r) => mode === "good" ? r.fulfill({ json: { ...nothing, sort: "highest" } })
    : mode === "busy" ? r.fulfill({ status: 429, json: { detail: "The language model is busy. Try again soon." } })
    : r.fulfill({ json: { ...nothing, place: "<img src=x onerror=window.bad=1>" } }));
  const problems = await open(page);
  await expect.poll(() => state(page, "panel.canAsk")).toBe(true);
  await ask(page, "who is closest to the stars");
  await expect(page.locator("#list-note")).toContainText("A language model read the question. Plain code found the answer.");
  await expect(page.locator("#list-note")).toContainText("highest first");
  mode = "busy";
  await ask(page, "who is closest to the moon");
  await expect(page.locator("#list-note")).toContainText("busy");
  mode = "bad";
  await ask(page, "who is closest to the sun");
  await expect(page.locator("#list-title")).toContainText("do not know where <img");
  expect(await page.evaluate("window.bad")).toBeUndefined();
  expect(problems).toEqual([]);
});

test("weather: clouds and rain appear with their times, and go away again", async ({ page }) => {
  const taken = Math.floor(Date.now() / 3_600_000) * 3600;
  const problems = await open(page);
  const jpeg = Buffer.from(((await page.evaluate(`(() => { const c = document.createElement("canvas"); c.width = 88; c.height = 92; const g = c.getContext("2d");
    g.fillStyle = "#222"; g.fillRect(0, 0, 88, 92); g.fillStyle = "#fff"; g.fillRect(20, 40, 30, 20); return c.toDataURL("image/jpeg").split(",")[1]; })()`)) as string), "base64");
  let asked = 0;
  await page.route("**/api/clouds", (r) => r.fulfill({ json: { taken_at: ++asked > 1 ? taken : null, loading: asked < 2, box: [6800000, 0, 11200000, 4600000] } }));
  await page.route("**/api/clouds/*.jpg", (r) => r.fulfill({ body: jpeg, contentType: "image/jpeg" }));
  await page.route("**/weather-maps.json", (r) => r.fulfill({ json: { radar: { past: [{ time: Math.floor(Date.now() / 1000) - 300, path: "/v2/radar/abc123" }] } }, headers: { "access-control-allow-origin": "*" } }));
  await page.getByRole("button", { name: "Weather" }).click();
  await expect(page.locator("#sky-text")).toContainText("High clouds at", { timeout: 20_000 });
  await expect(page.locator("#sky-text")).toContainText("rain at");
  expect(await state(page, "['clouds', 'rain', 'rain-gaps'].map((l) => view.map.getLayoutProperty(l, 'visibility') ?? 'visible')")).toEqual(["visible", "visible", "visible"]);
  // White where the picture is white, clear where it is dark
  expect(await state(page, "(() => { const g = view.weather.canvas.getContext('2d'); return [g.getImageData(35, 50, 1, 1).data[3], g.getImageData(5, 5, 1, 1).data[3]]; })()")).toEqual([235, 0]);
  await page.getByRole("button", { name: "Weather" }).click();
  await expect(page.locator("#credit-sky")).toBeHidden();
  expect(await state(page, "view.map.getLayoutProperty('clouds', 'visibility')")).toBe("none");
  await page.getByRole("button", { name: "Weather" }).click();
  expect(await state(page, "view.map.getLayoutProperty('clouds', 'visibility')")).toBe("visible");
  expect(problems).toEqual([]);
});

test("weather: when nothing answers, it says so and never shows old rain", async ({ page }) => {
  await page.route("**/weather-maps.json", (r) => r.fulfill({ json: { radar: { past: [{ time: 1_700_000_000, path: "/v2/radar/abc" }] } }, headers: { "access-control-allow-origin": "*" } }));
  await open(page);
  await page.unroute(OUTSIDE);
  await page.route(/openfreemap|mapterhorn|earthdata|eox|tilecache/, (r) => r.abort());
  await page.getByRole("button", { name: "Weather" }).click();
  await expect(page.locator("#sky-text")).toContainText("No cloud picture, no rain picture");
  expect(await state(page, "!!view.map.getLayer('rain')")).toBe(false);
});

test("landing camera: from outside to the cockpit to the ground, then hands over", async ({ page }) => {
  test.setTimeout(150_000);
  const problems = await open(page);
  await state(page, "(() => { feed.stream.close(); feed.start = () => {}; feed.open = () => {}; feed.aircraft.clear(); })()");
  await add(page, coming(24, 1450));
  await page.getByRole("button", { name: "Landing" }).click();
  await expect(page.locator("#landing-text")).toContainText("LAND1 is probably landing at Delhi");
  await expect(page.locator("#strip")).toBeHidden();
  await page.waitForTimeout(9500);
  await add(page, coming(14, 900));
  await expect.poll(() => state(page, "view.view"), { timeout: 20_000 }).toBe("cockpit");
  await page.waitForTimeout(9500);
  await add(page, coming(7, 560));
  await expect.poll(() => state(page, "view.view"), { timeout: 20_000 }).toBe("window");
  await add(page, `hex: "abcdef", callsign: "LAND1", lat: 28.56, lon: 77.1, ground: true, speed: 9, track: 0`);
  await expect(page.locator("#landing-text")).toContainText("on the ground at Delhi");
  await expect.poll(() => state(page, "view.view")).toBe("follow");
  await expect(page.locator("#said")).toContainText("LAND1 has landed at Delhi", { timeout: 25_000 });
  await expect(page.locator("#landing")).toBeHidden();
  await expect(page.locator("#strip")).toBeVisible();
  expect(problems).toEqual([]);
});

test("landing camera: the runway view, a lost signal, a climb away, and Stop", async ({ page }) => {
  test.setTimeout(150_000);
  const problems = await open(page);
  // Flat land at 230 m, in the colours the height tiles use. Looking up at the sky from there
  // once broke the map: it lost the land, and with it the whole picture.
  const land = Buffer.from((await page.evaluate(`(() => { const c = document.createElement("canvas"); c.width = c.height = 512; const g = c.getContext("2d");
    g.fillStyle = "rgb(128,230,0)"; g.fillRect(0, 0, 512, 512); return c.toDataURL("image/png").split(",")[1]; })()`)) as string, "base64");
  await page.route(/mapterhorn/, (r) => r.fulfill({ body: land, contentType: "image/png", headers: { "access-control-allow-origin": "*" } }));
  await page.reload();
  await expect(page.locator("#status")).toContainText("aircraft");
  // The map is blocked in tests, so hand it a runway: 36 at Delhi, 3 km long.
  await state(page, `(() => { feed.stream.close(); feed.open = () => {}; feed.aircraft.clear();
    view.runwayLines = () => [{ ref: "18/36", points: [[77.1, 28.545], [77.1, 28.575]] }]; })()`);
  const start = async (km: number, alt: number) => {
    await add(page, coming(km, alt));
    await page.waitForTimeout(3000); // It glides to its new place
    await state(page, "panel.landing.start()");
    await expect(page.locator("#landing")).toBeVisible();
  };
  await start(9, 620);
  await add(page, coming(4.4, 370));
  await expect.poll(() => state(page, "view.view"), { timeout: 20_000 }).toBe("runway");
  await page.waitForTimeout(600);
  // The camera stands still near the runway, a little above it, and looks at the aircraft.
  const [lat, lon, fov] = (await state(page, "(() => { const c = view.map.transform.getCameraLngLat(); return [c.lat, c.lng, view.map.getVerticalFieldOfView()]; })()")) as number[];
  expect(Math.abs(lat - 28.5489)).toBeLessThan(0.001);
  expect(Math.abs(lon - 77.101)).toBeLessThan(0.001);
  expect(fov).toBeLessThan(10);
  // The aircraft is in the picture, and so is the ground.
  const [up, half] = (await state(page, "[view.map.getPitch() - 90, view.map.getVerticalFieldOfView() / 2]")) as number[];
  expect(up).toBeLessThan(half);
  expect(await state(page, "Math.round(view.groundUnder({ lat: 28.56, lon: 77.1 }))")).toBe(230);
  await state(page, "(() => { feed.aircraft.get('abcdef').report.t -= 110; })()");
  await expect(page.locator("#said")).toContainText("we did not see it");
  expect(await state(page, "view.view")).toBe("follow");

  await start(9, 620);
  await page.waitForTimeout(800);
  await add(page, `${coming(5, 900)}, vrate: 9`);
  await expect(page.locator("#said")).toContainText("climbing again");

  // Heard for the last time just before the runway: the guess carries it down, and says so.
  await start(9, 620);
  await add(page, coming(1.8, 236));
  await expect(page.locator("#said")).toContainText("By our guess, LAND1 has just touched down at Delhi", { timeout: 30_000 });

  await start(9, 620);
  await page.locator("#landing-stop").click();
  await expect(page.locator("#landing")).toBeHidden();
  await start(9, 620);
  await page.keyboard.press("Escape");
  await expect(page.locator("#landing")).toBeHidden();
  await state(page, "feed.aircraft.clear()");
  await page.getByRole("button", { name: "Landing" }).click();
  await expect(page.locator("#said")).toContainText("Nobody is about to land");
  expect(problems).toEqual([]);
});

test("airport board: arrivals with a range of minutes, clearly marked as guesses", async ({ page }) => {
  await open(page);
  await add(page, coming(30, 1900));
  await state(page, "panel.openList(null)");
  await page.locator("#q").fill("Delhi");
  await page.locator("#q").press("Enter");
  await expect(page.locator("#list-note")).toContainText("Guesses");
  await expect(page.locator("#list-rows .head").first()).toContainText("Probably arriving");
  await expect(page.locator("#list-rows button", { hasText: "LAND1" })).toContainText(/\d+ to \d+ min/);
  await expect(page.locator("#list-land")).toBeVisible();
});

test("sound: silent until asked, only while riding, and quiet in a hidden tab", async ({ page }) => {
  const problems = await open(page);
  expect(await state(page, "[panel.sound.on, panel.sound.graph]")).toEqual([false, null]);
  await state(page, `panel.select([...feed.aircraft.values()].find((m) => !m.report.ground).report.hex)`);
  await page.getByRole("button", { name: "Cockpit" }).click();
  await page.getByRole("button", { name: "Sound" }).click();
  await expect.poll(() => state(page, "panel.sound.level"), { timeout: 10_000 }).toBeGreaterThan(0.2);
  await page.keyboard.press("Escape");
  await expect.poll(() => state(page, "panel.sound.level"), { timeout: 10_000 }).toBeLessThan(0.02);
  expect(problems).toEqual([]);
});

test("no audio in this browser is said, not thrown", async ({ page }) => {
  await page.addInitScript("delete window.AudioContext; delete window.webkitAudioContext;");
  const problems = await open(page);
  await state(page, `panel.select([...feed.aircraft.values()].find((m) => !m.report.ground).report.hex)`);
  await page.getByRole("button", { name: "Follow" }).click();
  await page.getByRole("button", { name: "Sound" }).click();
  await expect(page.locator("#said")).toContainText("cannot play");
  expect(problems).toEqual([]);
});

for (const mode of ["day", "night"]) {
  test(`accessibility of the new parts, ${mode}`, async ({ page }) => {
    await page.addInitScript(`try { localStorage.setItem("vayupath-daylight", "${mode}") } catch {}`);
    await open(page);
    const check = async () => {
      const { violations } = await new AxeBuilder({ page }).exclude(".maplibregl-canvas-container").analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
    };
    await page.locator("#q").click();
    await check();
    await ask(page, "fastest plane");
    await check();
    await page.getByRole("button", { name: "Weather" }).click();
    await page.getByRole("button", { name: "Share" }).click();
    await check();
    await add(page, coming(24, 1450));
    await state(page, "panel.landing.start()");
    await check();
  });
}

test("phone: the new buttons and messages fit", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
  await open(page, "http://127.0.0.1:8099/?debug&notour");
  const fits = async () => {
    expect(await page.evaluate("document.documentElement.scrollWidth <= innerWidth")).toBe(true);
    for (const b of await page.locator("#tools button:visible").all()) expect(await b.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
  };
  await fits();
  await state(page, `panel.say("We last heard IGO1234 55 s ago, close to Visakhapatnam. Few receivers hear aircraft this low, so we did not see it land.")`);
  const said = (await page.locator("#said").boundingBox())!;
  expect(said.x).toBeGreaterThanOrEqual(0);
  expect(said.x + said.width).toBeLessThanOrEqual(360);
  await state(page, "panel.ask('fastest plane near Delhi')");
  await fits();
  await add(page, coming(24, 1450));
  await state(page, "panel.landing.start()");
  await fits();
  await page.close();
});
