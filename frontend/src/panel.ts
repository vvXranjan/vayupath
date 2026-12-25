/** Everything around the map: status, search, view buttons and the selected aircraft. */

import { type Airport, AIRPORTS, everywhere, findAirports, near, type Phase, type Visit } from "./airports";
import { AIRLINES, type Answer, answer, EXAMPLES, inWords, isQuestion, NOTHING, read, type Search, wayText } from "./ask";
import type { Check, Feed, Source } from "./feed";
import { errorRadius, MAX_GUESS_S, type Mover, type Situation } from "./motion";
import { COUNT, DEAF, OUT_OF_TEN } from "./complete";
import { ramp } from "./icons";
import { Landing, pickArrival } from "./landing";
import { kindOf } from "./models";
import { Replay } from "./replay";
import { type RoutesData, unpack } from "./routes";
import { flip, load, type Saved, store } from "./saved";
import { type Moment, send, write } from "./share";
import { Sound } from "./sound";
import { isDark, type LightMode } from "./theme";
import { TOWERS } from "./towers";
import { newsText, notify, want, wanted, Watch } from "./alerts";
import { partOfDay } from "./heavens";
import { delayWords, inWords as reportWords, sight, weatherWords } from "./reports";
import { SkyView } from "./skyview";
import { overhead, where } from "./overhead";
import { cityOf, distanceKm, minutesLeft } from "./trip";
import type { MapView, View } from "./view";
import { distance, duration, percent, whole } from "./words";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const clock = new Intl.DateTimeFormat("en-IN", {
  hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, timeZone: "Asia/Kolkata",
});
const hour = new Intl.DateTimeFormat("en-IN", {
  hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata",
});
const date = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
const day = new Intl.DateTimeFormat("en-IN", {
  day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  hour12: false, timeZone: "Asia/Kolkata",
});
const WINDS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
/** A live feed that has said nothing for this long is called out as old. */
const STALE_S = 90;

const FLIGHT: Record<Situation, string> = {
  cruise: "Cruising",
  changing: "Climbing or descending",
  busy: "Low or turning",
};
/** Fewer aircraft than this is an early result, not a verdict. */
const ENOUGH_AIRCRAFT = 1000;

function rows0(n: number, note: string): string {
  return n ? note : "None right now.";
}

function pressed(id: string): boolean {
  return $(id).getAttribute("aria-pressed") === "true";
}

/** Set text only when it changes, so screen readers are not flooded. */
function put(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

export class Panel {
  private picked: string | null = null;
  private lost = "";
  private active = -1;
  private framesBefore = 0;
  private replay: Replay | null = null;
  private listing: Airport | "odd" | "airports" | "asked" | "me" | null = null;
  /** Where the viewer stands. It never leaves this browser. */
  private me: { lat: number; lon: number; exact: boolean } | null = null;
  private asked: { search: Search; note: string } | null = null;
  private asking = 0;
  private filter: Search | null = null;
  private saved: Saved = load();
  private hover: { hex: string; x: number; y: number } | null = null;
  /** True when the server has a language model for questions the rules cannot read. */
  canAsk = false;
  readonly sound = new Sound();
  readonly landing: Landing;
  private saidTimer = 0;
  private hidSatellite = false;
  private sample = false;
  private readonly routes = new Map<boolean, { data: RoutesData; about: string }>();

  constructor(
    private readonly feed: Feed,
    private readonly view: MapView,
  ) {
    for (const b of document.querySelectorAll<HTMLButtonElement>("[data-view]")) {
      b.addEventListener("click", () => view.setView(b.dataset.view as View));
    }
    view.onView = () => this.buttons();
    view.onNight = (night) => {
      document.body.classList.toggle("night", isDark(night));
      document.body.style.setProperty("--key", ramp(isDark(night)));
      document.querySelector('meta[name="theme-color"]')!.setAttribute("content", isDark(night) ? "#0b1126" : "#bcd5e1");
    };
    this.lightSwitch();
    view.reports.start();
    $("haze").addEventListener("click", () => {
      view.realHaze = !view.realHaze;
      $("haze").setAttribute("aria-pressed", String(view.realHaze));
      this.say(view.realHaze ? "Haze and low cloud as the nearest airport reports them." : "Clear air. The real view would be hazier.");
    });
    $("list-sky").addEventListener("click", () => void this.sky.start());
    $("near-me").addEventListener("click", () => this.nearMe());
    this.rest();
    $("side").addEventListener("click", () => {
      view.otherSide();
      this.buttons();
    });
    $("paths").addEventListener("click", () => void this.togglePaths());
    $("paths-own").addEventListener("click", () => void this.showPaths(false));
    $("paths-sample").addEventListener("click", () => void this.showPaths(true));
    $("paths-save").addEventListener("click", () => void this.savePicture());
    $("coverage").addEventListener("click", () => void this.toggleGaps());
    $("replay").addEventListener("click", () => void this.toggleReplay());
    $("odd").addEventListener("click", () => this.openList(this.listing === "odd" ? null : "odd"));
    $("airports").addEventListener("click", () => this.openList(this.listing === "airports" ? null : "airports"));
    $("satellite").addEventListener("click", () => {
      this.hidSatellite = view.satellite;
      this.satellite(!view.satellite);
    });
    $("list-over").addEventListener("click", () => {
      if (typeof this.listing === "object" && this.listing) this.over(this.listing);
    });
    view.onPictures = () => {
      const a = $<HTMLAnchorElement>("credit-ground");
      put(a, view.sharp ? "Powered by Esri" : "EOxCloudless 2024");
      a.href = view.sharp ? "https://www.esri.com" : "https://cloudless.eox.at";
      put($("credit-by"), view.sharp ? "Esri, Vantor, Earthstar Geographics" : "by EOX, NASA");
    };
    this.landing = new Landing(view, {
      source: () => this.data,
      select: (hex) => this.select(hex),
      clear: () => {
        this.closeOthers("");
        this.select(null);
        // A landing at 30 times its speed is no show.
        if (this.replay) {
          $<HTMLSelectElement>("tape-speed").value = "1";
          this.replay.setSpeed(1);
          this.replay.play(true);
        }
      },
      say: (text) => this.say(text),
    });
    this.whole();
    $("list-tower").addEventListener("click", () => {
      const code = typeof this.listing === "object" && this.listing?.code;
      const tower = code && TOWERS.find((t) => t.code === code);
      if (!tower) return;
      this.openList(null);
      view.climb(tower);
      this.say(`${view.towerText()}.`);
    });
    $("list-land").addEventListener("click", () => {
      if (typeof this.listing === "object" && this.listing) this.landing.start(this.listing);
    });
    $("weather").addEventListener("click", () => this.weather(!view.weather.on));
    view.weather.onChange = () => this.skyNote();
    $("share").addEventListener("click", () => void this.share());
    $("sound").addEventListener("click", async () => {
      if (!(await this.sound.toggle())) return this.say("This browser cannot play the sound.");
      $("sound").setAttribute("aria-pressed", String(this.sound.on));
      this.listen();
    });
    view.onHover = (hex, x, y) => {
      this.hover = hex ? { hex, x, y } : null;
      this.tip();
    };
    this.filters();
    $("now-fold").addEventListener("click", () => {
      const open = $("now-rows").hidden;
      $("now-rows").hidden = !open;
      $("now-fold").setAttribute("aria-expanded", String(open));
    });
    new ResizeObserver(() => document.documentElement.style.setProperty("--block", `${$("block").offsetHeight}px`)).observe($("block"));
    const foot = document.querySelector("footer")!;
    new ResizeObserver(() => document.documentElement.style.setProperty("--foot", `${foot.offsetHeight}px`)).observe(foot);
    $("list-save").addEventListener("click", () => {
      if (typeof this.listing === "object" && this.listing) this.keep(this.listing.code);
    });
    // On a phone the panels sit above the buttons, however many rows there are.
    new ResizeObserver(() => document.documentElement.style.setProperty("--tools", `${$("tools").offsetHeight}px`)).observe($("tools"));
    $("list-close").addEventListener("click", () => this.openList(null));
    this.tape();
    $("ring").addEventListener("click", () => this.toggleCheck());
    this.buildStrip();
    this.search();
    addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || document.activeElement === $("q")) return;
      // The first Esc closes the details, the next one leaves the tower.
      if (view.view === "tower" && !this.picked) view.setView("tilt");
      else this.select(null);
    });
    setInterval(() => this.tick(), 1000);
    this.tick();
  }

  /** Whatever the map is showing: live aircraft or the replay. */
  private get data(): Source {
    return this.replay ?? this.feed;
  }

  /** Back to the plain live map. */
  clear(): void {
    this.openList(null);
    this.closeOthers("");
    if (this.replay) void this.toggleReplay();
    this.select(null);
  }

  /** The side panels share one place, so opening one closes the rest. */
  private closeOthers(keep: string): void {
    if (keep !== "check" && !$("check").hidden) this.toggleCheck();
    if (keep !== "coverage" && pressed("coverage")) void this.toggleGaps();
    if (keep !== "paths" && pressed("paths")) void this.togglePaths();
    if (keep !== "list" && this.listing) this.openList(null);
    if (keep !== "whole" && !$("whole-box").hidden) this.openWhole(false);
    if (keep !== "filter" && !$("filter-box").hidden) this.openFilter(false);
  }

  /**
   * In a seat the buttons fade when nobody touches anything, so that only the view is left.
   * Any movement brings them back. Never while a button is in use from the keyboard.
   */
  private rest(): void {
    for (const kind of ["pointermove", "keydown", "wheel", "focusin"]) addEventListener(kind, () => this.awake(), { passive: true });
    let swallow = false;
    addEventListener("pointerdown", (e) => {
      // A first tap only brings the buttons back. It must not press one that could not be seen.
      swallow = e.pointerType === "touch" && document.body.classList.contains("resting") && !!(e.target as Element).closest?.("#tools, #block");
      this.awake();
    }, true);
    addEventListener("click", (e) => {
      if (!swallow) return;
      swallow = false;
      e.stopPropagation();
      e.preventDefault();
    }, true);
  }
  private restTimer = 0;
  private awake(): void {
    document.body.classList.remove("resting");
    clearTimeout(this.restTimer);
    if (!this.view.seated) return;
    this.restTimer = window.setTimeout(() => {
      if (!document.querySelector("#tools :focus-visible, #block :focus-visible, #strip :focus-visible")) document.body.classList.toggle("resting", !!this.view.seated);
    }, 5000);
  }

  /** The time in India, and what the sun makes of it over the middle of the map. */
  private clock(): void {
    const now = this.data.now();
    const c = this.view.map.getCenter();
    const mode = this.view.light;
    put($("clock"), `${hour.format(now * 1000)} IST, ${mode === "auto" ? partOfDay(c.lat, c.lng, now).toLowerCase() : `shown as ${mode}`}`);
  }

  private lightSwitch(): void {
    const button = $("light");
    const order: LightMode[] = ["auto", "day", "night"];
    const show = (mode: LightMode) => {
      put(button, `Light: ${mode}`);
      button.title = mode === "auto" ? "Follows the real sun over the map" : "";
      this.view.setLight(mode);
      this.clock();
    };
    let mode: LightMode = "auto";
    try {
      const saved = localStorage.getItem("vayupath-daylight") as LightMode;
      if (order.includes(saved)) mode = saved;
    } catch {
      // Storage can be blocked. Auto is fine.
    }
    show(mode);
    button.addEventListener("click", () => {
      mode = order[(order.indexOf(mode) + 1) % order.length];
      show(mode);
      try {
        localStorage.setItem("vayupath-daylight", mode);
      } catch {
        // As above
      }
    });
  }

  private async togglePaths(): Promise<void> {
    const on = !pressed("paths");
    $("paths").setAttribute("aria-pressed", String(on));
    $("paths-box").hidden = !on;
    if (!on) return this.view.setRoutes(null);
    this.closeOthers("paths");
    this.select(null);
    await this.showPaths(this.sample);
  }

  private async showPaths(sample: boolean): Promise<void> {
    this.sample = sample;
    $("paths-own").setAttribute("aria-pressed", String(!sample));
    $("paths-sample").setAttribute("aria-pressed", String(sample));
    const save = $<HTMLButtonElement>("paths-save");
    save.disabled = true;
    const still = () => pressed("paths") && this.sample === sample;
    put($("paths-text"), "Drawing the paths");
    try {
      // The sample never changes. Our own day does, so it is asked for each time.
      let got = sample ? this.routes.get(true) : undefined;
      if (!got) {
        const body = await this.feed.routes(sample);
        const data = unpack(body);
        const about = body.day
          ? date.format(new Date(`${body.day}T12:00:00+05:30`))
          : `the last 24 hours, with ${body.hours} ${body.hours === 1 ? "hour" : "hours"} of data`;
        got = { data, about };
        this.routes.set(sample, got);
      }
      if (!still()) return;
      this.view.setRoutes(got.data);
      save.disabled = !got.data.paths;
      put($("paths-text"), got.data.paths
        ? `${whole.format(got.data.aircraft)} aircraft on ${got.about}. A broken line means we stopped hearing the aircraft.`.replace("on the last", "in the last")
        : "Nothing recorded yet. Try the full day on 22 December.");
    } catch {
      if (!still()) return;
      this.view.setRoutes(null);
      put($("paths-text"), "Could not load the paths. Choose a day to try again.");
    }
  }

  private async savePicture(): Promise<void> {
    const got = this.routes.get(this.sample);
    if (!got) return;
    const map = await this.view.picture();
    const canvas = document.createElement("canvas");
    const u = map.width / 1600;
    const band = Math.round(118 * u);
    canvas.width = map.width;
    canvas.height = map.height + band;
    const c = canvas.getContext("2d")!;
    const night = isDark(this.view.night);
    c.drawImage(map, 0, 0);
    c.fillStyle = night ? "#131a36" : "#f8fafa";
    c.fillRect(0, map.height, canvas.width, band);
    c.fillStyle = night ? "#eaf0ff" : "#1b2a4e";
    const line = (text: string, size: number, y: number, weight = 400) => {
      c.font = `${weight} ${size * u}px B612, sans-serif`;
      c.fillText(text, 28 * u, map.height + y * u, canvas.width - 56 * u);
    };
    line("Flight paths over India", 30, 42, 700);
    line(`${whole.format(got.data.aircraft)} aircraft, ${got.about}. Colour shows height.`, 19, 72);
    // The licences ask for these credits wherever the picture goes.
    const flights = this.sample ? "adsb.lol (ODbL)" : (this.feed.meta?.source ?? "");
    line(`VayuPath. Flights: ${flights}. Map: OpenFreeMap, OpenMapTiles, OpenStreetMap contributors. Terrain: Mapterhorn. Night lights: NASA.`, 13, 100);
    canvas.toBlob((blob) => {
      if (!blob) return put($("paths-text"), "Could not make the picture.");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "vayupath-flight-paths.png";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    }, "image/png");
  }

  select(hex: string | null): void {
    this.picked = hex;
    this.lost = "";
    if (hex) this.view.only = null;
    this.view.select(hex);
    this.hover = null;
    this.tip();
    $("strip").hidden = !hex;
    document.body.classList.toggle("picked", !!hex);
    this.buttons();
    this.tick();
  }

  private buttons(): void {
    for (const b of document.querySelectorAll<HTMLButtonElement>("[data-view]")) {
      b.setAttribute("aria-pressed", String(b.dataset.view === this.view.view));
      if (["follow", "window", "cockpit"].includes(b.dataset.view!)) {
        b.disabled = !this.picked;
        b.title = this.picked ? "" : "Select an aircraft first";
      }
    }
    const { view, riding, seated } = this.view;
    document.body.classList.toggle("riding", riding);
    document.body.classList.toggle("seated", !!seated);
    document.body.classList.toggle("in-cockpit", view === "cockpit");
    $("seat").hidden = !riding;
    $("sound").hidden = view === "tower";
    $("side").hidden = !this.view.seated;
    put($("side"), view === "window" ? "Other side" : this.view.inside.behind ? "Pilot's seat" : "Middle seat");
    this.awake();
    const zoom = matchMedia("(pointer: coarse)").matches ? "pinch" : "scroll";
    put($("seat-help"), view === "follow" ? `Drag to circle, ${zoom} to zoom` : view === "window" ? `Drag to look, ${zoom} to lean in` : view === "tower" ? `Drag to look, ${zoom} to zoom` : "Drag to look around");
  }

  private tick(): void {
    this.feed.step();
    this.view.setLight();
    this.clock();
    this.skyNote();
    this.alerts();
    $("haze").hidden = !this.view.seated || !this.view.below;
    this.status();
    this.list();
    this.listen();
    this.sift();
    this.nowPanel();
    this.tip();
    this.tapeTick();
    this.strip();
    this.ringCheck();
    const s = this.view.targetStretch;
    put(
      $("scale"),
      `${s > 1.05 ? `Heights drawn ${s < 3 ? s.toFixed(1) : Math.round(s)} times taller.` : "Heights to scale."}${this.speed()}`,
    );
  }

  /** Add ?debug to the address to see how often the aircraft are redrawn. */
  private speed(): string {
    if (!new URLSearchParams(location.search).has("debug")) return "";
    const n = this.view.frames - this.framesBefore;
    this.framesBefore = this.view.frames;
    return ` ${n} redraws a second.`;
  }

  private status(): void {
    const { meta, aircraft } = this.feed;
    const el = $("status");
    const say = (state: string, text: string) => {
      el.dataset.state = state;
      put(el, text);
    };
    if (!meta) {
      say("wait", performance.now() > 12_000
        ? "Cannot reach the VayuPath server. Trying again."
        : "Connecting to the flight feed");
      return;
    }
    if (this.replay) return this.replayStatus(say);
    const now = this.feed.now();
    const quiet = meta.last_ok === null ? null : now - meta.last_ok;
    const n = aircraft.size;
    const count = `${n} aircraft`;
    if (!this.feed.connected) say("down", "Connection lost. Positions are getting old.");
    else if (meta.mode === "recording")
      say("demo", `Recording, not live. From ${day.format((meta.recorded_at ?? 0) * 1000)} IST`);
    else if (meta.mode === "simulated") say("demo", `Simulation. ${count}, none of them real`);
    else if (meta.back_at)
      say("stale", `${meta.source}'s daily limit is used up. Live again at ${hour.format(meta.back_at * 1000)} IST`);
    else if (quiet === null) say("wait", meta.error ?? "Waiting for the first positions");
    else if (quiet > STALE_S) say("stale", `Old data. Nothing new for ${duration(quiet)}`);
    else say("live", `Live. ${count}`);

    const ages = [...aircraft.values()].map((m) => now - m.report.t).sort((a, b) => a - b);
    put($("age"), meta.mode === "recording" && meta.back_at
      ? `Daily data limit reached. Live again at ${hour.format(meta.back_at * 1000)} IST`
      : ages.length ? `Typical position is ${duration(ages[ages.length >> 1])} old` : "");
    const credit = $<HTMLAnchorElement>("credit");
    put(credit, meta.attribution);
    if (meta.attribution_url) credit.href = meta.attribution_url;
    else credit.removeAttribute("href");
  }

  private ringCheck(): void {
    const { check } = this.feed;
    const button = $("ring");
    const ready = !!check && check.held !== null && check.n >= 100;
    button.hidden = !check;
    if (!check) return;
    put(button, ready
      ? `Ring check: ${percent(check.held)} inside, goal ${percent(check.goal)}`
      : "Ring check: collecting data");
    if (!$("check").hidden) this.fillCheck(check);
  }

  private fillCheck(check: Check): void {
    const kinds = (Object.keys(FLIGHT) as Situation[]).filter((k) => check.groups[k]?.n);
    const lines = kinds.map((k) => [FLIGHT[k], check.groups[k]!] as const);
    $("check-rows").replaceChildren(...[...lines, ["All", check] as const].map(([name, c]) => {
      const tr = document.createElement("tr");
      for (const text of [name, percent(c.held), whole.format(c.n)]) {
        const td = document.createElement("td");
        td.textContent = text;
        tr.append(td);
      }
      return tr;
    }));
    const from = `From ${whole.format(check.aircraft)} aircraft, for guesses up to 2 minutes old.`;
    put($("check-note"), `The goal is ${percent(check.goal)}. ${from}${
      check.aircraft < ENOUGH_AIRCRAFT ? " This is an early result." : ""}`);
    const g = check.gain;
    put($("check-gain"), check.method === "model" && g
      ? `Model against the simple guess, one minute ahead: typical error ${distance(g.model_p50)} against ${distance(g.simple_p50)}. For the worst 1 in 10: over ${distance(g.model_p90)} against ${distance(g.simple_p90)}.`
      : "");
  }

  private toggleCheck(): void {
    const open = $("check").hidden;
    if (open) {
      this.closeOthers("check");
      this.select(null);
    }
    $("check").hidden = !open;
    $("ring").setAttribute("aria-expanded", String(open));
    if (!open || !this.feed.check) return;
    this.fillCheck(this.feed.check);
    put($("check-one"), "");
    this.feed.oneRing().then((one) => {
      if (one.busy?.n && this.feed.check?.method !== "model") {
        put($("check-one"), `With one ring size for every aircraft, low or turning flights would score ${percent(one.busy.held)}.`);
      }
    }, () => {});
  }

  private replayStatus(say: (state: string, text: string) => void): void {
    const r = this.replay!;
    say("demo", r.error || `Replay, not live. ${this.data.aircraft.size} aircraft`);
    put($("age"), r.loading ? "Loading more" : "Positions as they were received");
  }

  private async toggleReplay(): Promise<void> {
    const button = $<HTMLButtonElement>("replay");
    if (this.replay) {
      this.replay = null;
      this.view.use(this.feed);
    } else {
      button.disabled = true;
      const replay = new Replay(this.feed);
      try {
        if (!(await replay.open())) {
          put($("age"), "Nothing to replay yet. The log fills while live data arrives.");
          return;
        }
      } catch {
        put($("age"), "Could not load the replay. Try again.");
        return;
      } finally {
        button.disabled = false;
      }
      replay.setSpeed(Number($<HTMLSelectElement>("tape-speed").value));
      this.closeOthers("");
      this.replay = replay;
      this.view.use(replay);
    }
    const on = !!this.replay;
    button.setAttribute("aria-pressed", String(on));
    $("tape").hidden = !on;
    document.body.classList.toggle("replay", on);
    this.tick();
  }

  private tape(): void {
    const at = $<HTMLInputElement>("tape-at");
    $("tape-play").addEventListener("click", () => {
      this.replay?.play(!this.replay.playing);
      this.tapeTick();
    });
    at.addEventListener("input", () => {
      this.replay?.seek(Number(at.value));
      this.view.dataChanged();
      this.tapeTick();
    });
    $("tape-speed").addEventListener("change", (e) =>
      this.replay?.setSpeed(Number((e.target as HTMLSelectElement).value)));
    setInterval(() => this.tapeTick(), 250);
  }

  private tapeTick(): void {
    const r = this.replay;
    if (!r) return;
    this.view.setLight();
    const at = $<HTMLInputElement>("tape-at");
    at.min = String(Math.floor(r.from));
    at.max = String(Math.ceil(r.to));
    at.value = String(r.now());
    put($("tape-play"), r.playing ? "Pause" : "Play");
    const when = day.format(r.now() * 1000).replace(/ \d{4},/, ",");
    put($("tape-time"), `${when} IST`);
    at.setAttribute("aria-valuetext", when);
  }

  /** A short message that goes away by itself. */
  say(text: string, ms = 3500 + text.length * 45): void {
    if (!text) return;
    put($("said"), text);
    $("said").hidden = false;
    clearTimeout(this.saidTimer);
    this.saidTimer = window.setTimeout(() => ($("said").hidden = true), ms);
  }

  /** Shows only the aircraft that pass the filter. An open answer or a selection comes first. */
  private sift(): void {
    const { view } = this;
    if (this.listing === "asked" && this.asked) return void (view.hideOthers = false);
    if (!this.filter) {
      if (view.hideOthers) view.only = null;
      view.hideOthers = false;
      return;
    }
    const found = answer(this.filter, this.data.aircraft.values(), this.data.now()).found;
    view.only = new Set(found.map((f) => f.m.report.hex));
    view.hideOthers = true;
    put($("f-count"), `Showing ${found.length} of ${this.data.aircraft.size} aircraft`);
  }

  /** How much of the real traffic is on the map. */
  private whole(): void {
    put($("whole"), `We hear about ${OUT_OF_TEN} in 10 flights in India`);
    put($("whole-text"), `No. We hear aircraft through receivers that volunteers run. On ${COUNT.when} we counted ${COUNT.heard} take-offs and landings an hour. Officially there are ${COUNT.official}, as an average of day and night in October. We mostly counted by day, when more fly, so our real share is about ${OUT_OF_TEN} in 10.`);
    $("whole-rows").replaceChildren(...COUNT.airports.map((cells) => {
      const tr = document.createElement("tr");
      for (const text of cells) tr.append(Object.assign(document.createElement("td"), { textContent: String(text) }));
      return tr;
    }));
    const deaf = AIRPORTS.filter((a) => DEAF.has(a.code)).map((a) => a.name);
    put($("whole-deaf"), `Near ${deaf.slice(0, 5).join(", ")} and ${deaf.length - 5} more airports on our list we hear nobody land. Aircraft that are on the map are real: their positions come from the aircraft themselves.`);
    $("whole").addEventListener("click", () => this.openWhole(!!$("whole-box").hidden));
    $("whole-close").addEventListener("click", () => this.openWhole(false));
  }

  private openWhole(open: boolean): void {
    if (open) {
      this.closeOthers("whole");
      this.select(null);
    }
    $("whole-box").hidden = !open;
    $("whole").setAttribute("aria-expanded", String(open));
  }

  private openFilter(open: boolean): void {
    if (open) {
      this.closeOthers("filter");
      this.select(null);
      this.airlines();
    }
    $("filter-box").hidden = !open;
    $("filter").setAttribute("aria-expanded", String(open));
  }

  /** The airlines in the sky now, busiest first. */
  private airlines(): void {
    const counts = new Map<string, number>();
    for (const { report: r } of this.data.aircraft.values()) {
      const code = r.callsign?.match(/^([A-Z]{3})\d/)?.[1];
      if (code) counts.set(code, (counts.get(code) ?? 0) + 1);
    }
    const select = $<HTMLSelectElement>("f-airline");
    const now = select.value;
    if (now && !counts.has(now)) counts.set(now, 0);
    select.replaceChildren(new Option("Every airline", ""), ...[...counts].sort((a, b) => b[1] - a[1]).slice(0, 40)
      .map(([code, n]) => new Option(`${AIRLINES.find((a) => a[1] === code)?.[2] ?? code} (${n})`, code)));
    select.value = now;
  }

  private filters(): void {
    const box = (id: string) => $<HTMLSelectElement>(id);
    const all = ["f-airline", "f-shape", "f-height", "f-doing"];
    const change = () => {
      const [low, high] = box("f-height").value.split("-");
      const some = all.some((id) => box(id).value);
      this.filter = some ? {
        ...NOTHING, airline: box("f-airline").value || null, shape: (box("f-shape").value || null) as Search["shape"],
        doing: (box("f-doing").value || null) as Search["doing"], above_m: low ? Number(low) : null, below_m: high ? Number(high) : null,
      } : null;
      // "Below 3,000 m" starts at zero, but aircraft over the coast can read a little less.
      if (this.filter?.above_m === 0) this.filter.above_m = null;
      $("filter").setAttribute("aria-pressed", String(some));
      $<HTMLButtonElement>("f-clear").disabled = !some;
      if (!some) put($("f-count"), "");
      this.sift();
      this.view.dataChanged();
    };
    for (const id of all) box(id).addEventListener("change", change);
    $("f-clear").addEventListener("click", () => {
      for (const id of all) box(id).value = "";
      change();
    });
    $("f-close").addEventListener("click", () => this.openFilter(false));
    $("filter").addEventListener("click", () => this.openFilter(!!$("filter-box").hidden));
  }

  /** What the mouse points at. */
  private tip(): void {
    const m = this.hover && this.data.aircraft.get(this.hover.hex);
    $("tip").hidden = !m;
    if (!m || !this.hover) return;
    const r = m.report;
    const name = document.createElement("b");
    name.textContent = r.callsign ?? r.hex;
    const facts = [
      r.ground ? "On the ground" : r.alt === undefined ? "Height unknown" : `${whole.format(Math.round(m.place(this.data.now()).alt / 10) * 10)} m`,
      r.speed === undefined ? "" : `${whole.format(r.speed * 3.6)} km/h`, r.type ?? "",
    ].filter(Boolean).join(", ");
    const way = wayText(m);
    $("tip").replaceChildren(name, ...(way ? [`${way}, probably`, document.createElement("br")] : []), facts);
    // Near an edge it goes to the other side of the mouse.
    const { offsetWidth: w, offsetHeight: h } = $("tip");
    $("tip").style.left = `${this.hover.x + w + 24 > innerWidth ? this.hover.x - w - 28 : this.hover.x}px`;
    $("tip").style.top = `${this.hover.y + h + 24 > innerHeight ? this.hover.y - h - 28 : this.hover.y}px`;
  }

  /** Save or forget a flight or an airport. */
  private keep(what: string | { hex: string; callsign: string }): void {
    const next = flip(this.saved, what);
    if (!store(next)) return this.say("This browser does not allow saving.");
    this.saved = next;
    this.tick();
  }

  /** What stands out just now. Doubtful values are left out, as one bad report would win every time. */
  private nowPanel(): void {
    const box = $("now");
    box.hidden = !this.data.aircraft.size;
    if (box.hidden || $("now-rows").hidden || !box.offsetParent) return;
    const now = this.data.now();
    const movers = [...this.data.aircraft.values()];
    const fresh = movers.filter((m) => !m.report.ground && now - m.report.t < 90);
    const most = (get: (m: Mover) => number | undefined, limit: number) =>
      fresh.filter((m) => (get(m) ?? Infinity) < limit).sort((a, b) => get(b)! - get(a)!)[0] as Mover | undefined;
    const name = (m: Mover) => m.report.callsign ?? m.report.hex;
    const rows: { key: string; title: string; side?: string; small?: string; drop?: string }[] = [];
    const landing = pickArrival(movers, now);
    if (landing) rows.push({
      key: "land", title: "Watch a landing", side: `about ${Math.max(1, Math.round(landing.visit.minutes![1]))} min`, small: `${name(landing.visit.m)} into ${landing.airport.name}`,
    });
    const high = most((m) => m.report.alt, 15_500);
    if (high) rows.push({ key: high.report.hex, title: "Highest", side: `${whole.format(Math.round(high.report.alt! / 10) * 10)} m`, small: [name(high), wayText(high)].filter(Boolean).join(", ") });
    const fast = most((m) => m.report.speed, 345);
    if (fast) rows.push({ key: fast.report.hex, title: "Fastest", side: `${whole.format(fast.report.speed! * 3.6)} km/h`, small: [name(fast), wayText(fast)].filter(Boolean).join(", ") });
    const flightKm = (m: Mover) => {
      const t = this.view.tripOf(m);
      return t ? distanceKm(t.from[2], t.from[3], t.to[2], t.to[3]) : 0;
    };
    const long = most((m) => flightKm(m) || undefined, 25_000);
    if (long) rows.push({ key: long.report.hex, title: "Longest flight", side: `${whole.format(Math.round(flightKm(long) / 10) * 10)} km`, small: [name(long), wayText(long)].filter(Boolean).join(", ") });
    const busy = [...everywhere(movers, now)].map(([code, v]) => ({ a: AIRPORTS.find((x) => x.code === code)!, n: v.length })).filter((x) => x.n).sort((x, y) => y.n - x.n).slice(0, 4);
    if (busy.length) rows.push({ key: "", title: "Busiest airports" }, ...busy.map(({ a, n }) => ({ key: `airport:${a.code}`, title: a.name, side: `${n} aircraft` })));
    if (!this.replay) {
      const { reports, delays } = this.view.reports;
      const slow = AIRPORTS.filter((a) => (delays[a.code]?.minutes ?? 0) >= 4).sort((a, b) => delays[b.code].minutes - delays[a.code].minutes)[0];
      if (slow) rows.push({ key: `airport:${slow.code}`, title: "Longest wait to land", side: `about ${Math.round(delays[slow.code].minutes)} min`, small: slow.name });
      const worst = AIRPORTS.map((a) => ({ a, r: this.view.reports.near(a.lat, a.lon, now)?.report })).filter((x) => reports.length && x.r?.visibility != null && x.r.visibility < 1500)
        .sort((x, y) => x.r!.visibility! - y.r!.visibility!)[0];
      if (worst) rows.push({ key: `airport:${worst.a.code}`, title: "Poorest sight", side: sight(worst.r!.visibility!), small: [worst.a.name, weatherWords(worst.r!.weather)].filter(Boolean).join(", ") });
    }
    const { flights, airports } = this.saved;
    if (flights.length || airports.length) {
      rows.push({ key: "", title: "Saved by you" });
      if (flights.length) rows.push({ key: "alerts", title: "Alert me", side: this.alertsOn ? "On" : "Off" });
      for (const f of flights) {
        // The flight, whatever aircraft flies it today.
        const m = movers.find((x) => x.report.callsign === f.callsign);
        rows.push({ key: m ? m.report.hex : `gone:${f.callsign}`, title: f.callsign, side: m ? (m.report.ground ? "On the ground" : "In the air") : "Not heard now", small: m ? wayText(m) : "", drop: f.callsign });
      }
      for (const code of airports) {
        const a = AIRPORTS.find((x) => x.code === code);
        if (a) rows.push({ key: `airport:${code}`, title: `${a.name} (${code})`, side: "Airport", drop: code });
      }
    }
    const print = JSON.stringify(rows);
    const ul = $("now-rows");
    // A new list under a moving finger or the keyboard would lose its place.
    if (ul.dataset.key === print) return;
    const focused = ul.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.row : null;
    ul.dataset.key = print;
    ul.replaceChildren(...rows.map(({ key, title, side, small, drop }, i) => {
      const li = document.createElement("li");
      if (!key) {
        li.className = "head";
        li.textContent = title;
        return li;
      }
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.row = String(i);
      const about = document.createElement("span");
      about.textContent = side ?? "";
      b.append(title, about);
      if (small) b.append(Object.assign(document.createElement("small"), { textContent: small }));
      b.addEventListener("click", () => this.go(key));
      li.append(b);
      if (drop) {
        li.className = "kept";
        const x = Object.assign(document.createElement("button"), { type: "button", textContent: "×", ariaLabel: `Remove ${drop}` });
        x.addEventListener("click", () => this.keep(key.startsWith("airport:") ? drop : { hex: "", callsign: drop }));
        li.append(x);
      }
      return li;
    }));
    if (focused) ul.querySelector<HTMLElement>(`[data-row="${focused}"]`)?.focus();
  }

  private readonly sky = new SkyView(
    () => ({ here: this.me ?? { lat: 28.6, lon: 77.2 }, movers: this.data.aircraft.values(), now: this.data.now() }),
    (hex) => this.go(hex),
  );
  private readonly watch = new Watch();
  private alertsOn = wanted();

  /** News about saved flights, while this page is open somewhere. */
  private alerts(): void {
    if (!this.alertsOn || this.replay || !this.feed.connected || this.feed.meta?.mode === "recording") return;
    const news = this.watch.look(this.saved.flights.map((f) => f.callsign), this.feed.aircraft.values(), this.feed.now(), (m) => this.view.tripOf(m));
    if (!news.length) return;
    const texts = news.map((n) => {
      const m = this.feed.aircraft.get(n.hex);
      const text = newsText(n, m ? wayText(m) : "");
      notify(text, () => this.go(n.hex));
      return text;
    });
    this.say(texts.slice(0, 3).join(" "), 12_000);
  }

  private async switchAlerts(): Promise<void> {
    this.alertsOn = !this.alertsOn;
    want(this.alertsOn);
    this.nowPanel();
    if (!this.alertsOn) return this.say("Alerts are off.");
    let outside = false;
    try {
      outside = "Notification" in window && (Notification.permission === "granted" || (Notification.permission === "default" && (await Notification.requestPermission()) === "granted"));
    } catch {
      // Not allowed here. The page can still tell.
    }
    this.say(`Alerts are on, as long as this page stays open${outside ? "" : ". Your browser shows them only on this page"}.`, 7000);
  }

  private go(key: string): void {
    if (key === "alerts") return void this.switchAlerts();
    if (key === "land") return void this.landing.start();
    if (key.startsWith("gone:")) return this.say(`We do not hear ${key.slice(5)} now. It stays on your list.`);
    const airport = !key.startsWith("airport:") ? undefined : AIRPORTS.find((a) => a.code === key.slice(8));
    if (airport) return this.over(airport);
    this.closeOthers("");
    this.select(key);
    this.view.flyTo(key);
  }

  private listen(): void {
    const m = this.picked ? this.data.aircraft.get(this.picked) : undefined;
    const { view } = this;
    if (!m || !view.riding || this.data.rate !== 1) return this.sound.follow(null);
    const r = m.report;
    this.sound.follow({
      view: view.view, speed: r.speed ?? 0, climb: r.vrate ?? 0, ground: r.ground,
      propeller: ["prop", "heli"].includes(kindOf(r.type)), metres: view.cameraDistance,
    });
  }

  private weather(on: boolean): void {
    $("weather").setAttribute("aria-pressed", String(on));
    this.view.weather.toggle(on);
  }

  private skyNote(): void {
    const { on, sky } = this.view.weather;
    const { seated, below } = this.view;
    // The view from a seat uses the cloud picture too, whatever the Weather button says.
    const clouds = on || (seated && !!this.view.weather.sheet);
    const mist = seated && this.view.realHaze && below && below.report.visibility !== null ? below : null;
    $("credit-sky").hidden = !clouds && !mist;
    const at = (t: number) => hour.format(t * 1000);
    const parts: string[] = [];
    if (clouds) parts.push(sky.clouds !== null ? `High clouds at ${at(sky.clouds)}` : sky.loading ? "" : "No cloud picture");
    if (on) parts.push(sky.rain !== null ? `rain at ${at(sky.rain)} IST, darker where no radar looks` : sky.loading ? "" : "no rain picture");
    if (mist) {
      const a = AIRPORTS.find((x) => distanceKm(x.lat, x.lon, mist.report.lat, mist.report.lon) < 15);
      parts.push(`${a?.name ?? mist.report.station} at ${at(mist.report.at)}: one can see ${sight(mist.report.visibility!)}`);
    }
    const said = parts.filter(Boolean);
    put($("sky-text"), said.length ? `${said.join(", ")}.` : "Loading the weather.");
  }

  /** Where we are now, as a link. */
  private async share(): Promise<void> {
    const { view } = this;
    const m = this.picked ? this.data.aircraft.get(this.picked) : undefined;
    if (this.replay) return this.say("Links open the live map. Leave the replay first.");
    const p = m?.place(this.data.now());
    const c = view.map.getCenter();
    const moment: Moment = {
      hex: m?.report.hex, callsign: m?.report.callsign, view: view.view === "runway" ? "follow" : view.view === "tower" ? "tilt" : view.view,
      airport: typeof this.listing === "object" ? this.listing?.code : undefined,
      at: view.riding && p ? { lat: p.lat, lon: p.lon, zoom: 8, pitch: 50, bearing: 0 }
        : { lat: c.lat, lon: c.lng, zoom: view.map.getZoom(), pitch: view.map.getPitch(), bearing: view.map.getBearing() },
      satellite: view.satellite, weather: view.weather.on,
    };
    const url = `${location.origin}${location.pathname}#${write(moment)}`;
    const text = await send(url, m ? `${m.report.callsign ?? "An aircraft"} on VayuPath` : "VayuPath");
    if (text.startsWith("Could not")) history.replaceState(null, "", url);
    this.say(text);
  }

  /** Opens what a link describes. The aircraft may have landed since it was sent. */
  async open(m: Moment): Promise<void> {
    if (this.replay) await this.toggleReplay();
    this.landing.stop();
    this.select(null);
    this.satellite(!!m.satellite);
    this.weather(!!m.weather);
    if (m.view === "top" || m.view === "tilt") this.view.setView(m.view);
    if (m.at) this.view.map.jumpTo({ center: [m.at.lon, m.at.lat], zoom: m.at.zoom, pitch: m.at.pitch, bearing: m.at.bearing });
    const airport = AIRPORTS.find((a) => a.code === m.airport);
    if (airport && !m.hex) {
      this.openList(airport);
      if (!m.at) this.over(airport);
    }
    if (!m.hex) return;
    const patience = performance.now() + 20_000;
    while (!(this.feed.meta && this.view.drawn && (this.feed.aircraft.size || performance.now() > patience - 14_000))) {
      if (performance.now() > patience) return this.say("The flights are not loading, so the link could not be opened.");
      await new Promise((r) => setTimeout(r, 200));
    }
    const found = this.feed.aircraft.get(m.hex);
    const name = m.callsign ?? "That aircraft";
    // The same aircraft flies several times a day, each time under another name.
    if (!found || (m.callsign && found.report.callsign && found.report.callsign !== m.callsign)) {
      return this.say(found ? `${name} has ended. The same aircraft now flies as ${found.report.callsign}.`
        : `${name} is not on the map now. It may have landed, or flown where we cannot hear it.`);
    }
    this.select(m.hex);
    if (m.view === "follow" || m.view === "window" || m.view === "cockpit") this.view.setView(m.view);
  }

  /** Reads a question, by rules first, and shows the answer as a list. */
  async ask(question: string): Promise<void> {
    const turn = ++this.asking;
    const cities = [...this.data.aircraft.values()].flatMap((m) => (m.report.route ?? []).map(cityOf));
    const { search, unread } = read(question, cities);
    let got = search;
    let note = "";
    if (unread.length && this.canAsk) {
      this.asked = null;
      this.openList("asked");
      put($("list-title"), "Reading your question");
      try {
        got = await this.feed.ask(question);
        note = "A language model read the question. Plain code found the answer.";
      } catch (e) {
        note = `${(e as Error).message} `;
      }
      if (turn !== this.asking || this.listing !== "asked") return;
    }
    if (got === search && unread.length) {
      const some = JSON.stringify({ ...search, count: false }) !== JSON.stringify(NOTHING);
      note += some ? `I did not understand "${unread.join(" ")}", so I left it out.` : "";
      if (!some) {
        this.asked = null;
        this.openList("asked");
        return this.examples(note);
      }
    }
    this.asked = { search: got, note };
    this.openList("asked");
    const found = answer(got, this.data.aircraft.values(), this.data.now(), !!this.replay).found;
    this.view.showAll(found.map((f) => f.m));
  }

  private examples(note: string): void {
    put($("list-title"), "I did not understand that");
    put($("list-note"), `${note}Ask about height, speed, place, airline or type. For example:`);
    this.fill(EXAMPLES.map((q) => [`ask:${q}`, q, ""]));
  }

  /** The list on the right: aircraft near an airport, or flying unusually. */
  openList(what: Airport | "odd" | "airports" | "asked" | "me" | null): void {
    if (what) {
      this.closeOthers("list");
      this.select(null);
    }
    this.listing = what;
    this.view.only = null;
    if (what !== "asked") this.asked = null;
    $("list").hidden = !what;
    $("odd").setAttribute("aria-expanded", String(what === "odd"));
    $("airports").setAttribute("aria-pressed", String(what === "airports"));
    $("near-me").setAttribute("aria-pressed", String(what === "me"));
    $("list").scrollTop = 0;
    this.list();
  }

  /** Ask the browser where we are. Without an answer, the middle of the map will do. */
  private nearMe(): void {
    if (this.listing === "me") return this.openList(null);
    const show = (lat: number, lon: number, exact: boolean) => {
      this.me = { lat, lon, exact };
      this.openList("me");
      if (exact) this.view.goTo(lat, lon, 8.5);
    };
    const c = this.view.map.getCenter();
    const middle = () => show(c.lat, c.lng, false);
    if (!navigator.geolocation) return middle();
    this.say("Your browser asks if this page may know where you are. It is not sent to us.");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => show(coords.latitude, coords.longitude, true), middle, { timeout: 12_000, maximumAge: 600_000 });
  }

  private satellite(on: boolean): void {
    $("satellite").setAttribute("aria-pressed", String(on));
    this.view.setSatellite(on);
  }

  /** An airport from straight above. Sharp pictures come on by themselves, unless switched off by hand. */
  private over(a: Airport): void {
    this.openList(a);
    if (this.view.sharp && !this.hidSatellite) this.satellite(true);
    this.view.overAirport(a.lat, a.lon);
  }

  private list(): void {
    const odd = [...this.data.aircraft.values()].filter((m) => m.report.notes?.length);
    const button = $("odd");
    button.hidden = !odd.length && this.listing !== "odd";
    put(button, odd.length === 1 ? "1 aircraft worth a look" : `${odd.length} aircraft worth a look`);
    if (!this.listing) return;
    let rows: [string, string, string][];
    const airport = typeof this.listing === "object" ? this.listing : null;
    $("list-over").hidden = !airport;
    $("list-sky").hidden = this.listing !== "me";
    const { reports } = this.view;
    const seen = airport && reports.near(airport.lat, airport.lon, this.data.now());
    const words = seen ? reportWords(seen.report) : "";
    $("list-weather").hidden = !words;
    if (seen) put($("list-weather"), `Weather at ${hour.format(seen.report.at * 1000)}: ${words}`);
    const delay = airport && !this.replay ? reports.delays[airport.code] : undefined;
    $("list-delay").hidden = !delay;
    if (delay) put($("list-delay"), delayWords(delay));
    $("list-land").hidden = !airport;
    $("list-save").hidden = !airport;
    $("list-tower").hidden = !airport || !TOWERS.some((t) => t.code === airport.code);
    if (airport) {
      const has = this.saved.airports.includes(airport.code);
      put($("list-save"), has ? "Saved" : "Save");
      $("list-save").setAttribute("aria-pressed", String(has));
    }
    if (airport) put($("list-over"), `See ${airport.name} from above`);
    if (this.listing === "airports") {
      put($("list-title"), "Airports");
      put($("list-note"), "Busiest first, by the aircraft we hear now. Choose one to see it from above.");
      const visits = everywhere(this.data.aircraft.values(), this.data.now());
      rows = AIRPORTS.map((a) => ({ a, n: visits.get(a.code)!.length }))
        .sort((x, y) => y.n - x.n || x.a.name.localeCompare(y.a.name))
        .map(({ a, n }) => {
          const lost = this.replay ? 0 : Math.round(reports.delays[a.code]?.minutes ?? 0);
          return [`airport:${a.code}`, `${a.name} (${a.code})`, (n ? `${n} aircraft` : "Quiet") + (lost >= 4 ? `, ${lost} min wait` : "")];
        });
    } else if (this.listing === "me") {
      if (!this.me) return;
      const found = overhead(this.me, this.data.aircraft.values(), this.data.now());
      put($("list-title"), this.me.exact ? "Near you" : "Near the middle of the map");
      const place = this.me.exact ? "" : "Your place is not known, so this is the middle of the map. Move the map and press Near me again. ";
      put($("list-note"), place + rows0(found.length, "Where to look, if the sky is clear. Times assume each flies straight on."));
      rows = found.map((p) => [p.m.report.hex, p.m.report.callsign ?? p.m.report.hex, where(p)]);
    } else if (this.listing === "odd") {
      put($("list-title"), "Worth a look");
      put($("list-note"), rows0(odd.length, "Simple rules picked these out. They are observations, not confirmed incidents."));
      rows = odd.map((m) => [m.report.hex, m.report.callsign ?? m.report.hex, m.report.notes!.join(". ")]);
    } else if (this.listing === "asked") {
      if (!this.asked) return;
      const { search, note } = this.asked;
      const got: Answer = answer(search, this.data.aircraft.values(), this.data.now(), !!this.replay);
      put($("list-title"), got.text);
      put($("list-note"), search.cannot ? note : `Looked for: ${inWords(search)}. ${got.note ?? ""} ${note}`.replace(/\s+/g, " ").trim());
      this.view.only = search.cannot || this.picked ? null : new Set(got.found.map((f) => f.m.report.hex));
      rows = got.found.slice(0, 40).map(({ m, fact }) => [m.report.hex, m.report.callsign ?? m.report.hex, fact]);
    } else {
      const a = this.listing;
      const found = near(a, this.data.aircraft.values(), this.data.now());
      put($("list-title"), `${a.name} (${a.code})`);
      put($("list-note"), DEAF.has(a.code) ? "No receiver is close enough here, so aircraft that land or leave are missing."
        : rows0(found.length, "Guesses from height, climb and direction. We have no flight plans or timetables."));
      const part = (phase: Phase, title: string, say: (v: Visit) => string): [string, string, string][] => {
        const some = found.filter((v) => v.phase === phase);
        return some.length ? [["", `${title}, ${some.length}`, ""], ...some.slice(0, 20).map((v): [string, string, string] => [
          v.m.report.hex, v.m.report.callsign ?? v.m.report.hex, say(v)])] : [];
      };
      rows = [
        ...part("Coming in", "Probably arriving", ({ minutes }) => {
          const [soon, , late] = minutes!.map(Math.round);
          return late <= 3 ? "Landing now" : `${soon < 1 ? "Under" : `${soon} to`} ${late} min`;
        }),
        ...part("Leaving", "Probably departing", ({ km }) => `${Math.round(km)} km out`),
        ...part("On the ground", "On the ground", () => ""),
      ];
    }
    this.fill(rows);
  }

  private fill(rows: [string, string, string][]): void {
    const key = JSON.stringify(rows);
    const ul = $("list-rows");
    if (ul.dataset.key === key) return;
    ul.dataset.key = key;
    ul.replaceChildren(...rows.map(([hex, name, what]) => {
      const li = document.createElement("li");
      if (!hex) {
        li.className = "head";
        li.textContent = name;
        return li;
      }
      const b = document.createElement("button");
      const more = document.createElement("span");
      more.textContent = what;
      b.append(name, more);
      b.addEventListener("click", () => {
        if (hex.startsWith("ask:")) return void this.ask(hex.slice(4));
        const code = hex.startsWith("airport:") ? hex.slice(8) : null;
        const airport = code && AIRPORTS.find((a) => a.code === code);
        if (airport) return this.over(airport);
        this.select(hex);
        this.view.flyTo(hex);
      });
      li.append(b);
      return li;
    }));
  }

  private buildStrip(): void {
    const cell = (cls: string, title: string, small = true) =>
      `<div class="${cls}"><dl><dt>${title}</dt><dd></dd>${small ? '<dd class="small"></dd>' : ""}</dl></div>`;
    $("strip").innerHTML =
      cell("call", "Callsign") + cell("alt", "Altitude") + cell("fast", "Ground speed") +
      cell("way", "Heading") + cell("climb", "Climb rate") + cell("heard", "Last contact") +
      '<button type="button" aria-label="Close">×</button>' +
      '<div class="way-row" hidden><span></span><div class="bar"><i></i></div><span></span><small></small></div>' +
      '<div class="sure"><span></span><button id="keep" type="button" aria-pressed="false">Save</button></div>';
    $("keep").addEventListener("click", () => {
      const r = this.picked ? this.data.aircraft.get(this.picked)?.report : undefined;
      if (r?.callsign) this.keep({ hex: r.hex, callsign: r.callsign });
      else this.say("This aircraft sends no callsign, so it cannot be saved.");
    });
    $("strip").querySelector("button")!.addEventListener("click", () => this.select(null));
  }

  private set(cls: string, big: string, small: string): void {
    const [a, b] = $("strip").querySelectorAll<HTMLElement>(`.${cls} dd`);
    put(a, big);
    put(b, small);
  }

  private strip(): void {
    if (!this.picked) return;
    const m = this.data.aircraft.get(this.picked);
    const sure = $("strip").querySelector<HTMLElement>(".sure span")!;
    const row = $("strip").querySelector<HTMLElement>(".way-row")!;
    if (!m) {
      row.hidden = true;
      put(sure, `Signal lost${this.lost ? ` from ${this.lost}` : ""}. No position for over 5 minutes, so it left the map.`);
      if (this.view.riding) this.view.setView("tilt");
      return;
    }
    const r = m.report;
    const now = this.data.now();
    this.lost = r.callsign ?? r.hex;
    this.set("call", r.callsign ?? "No callsign",
      [r.type, r.reg, `ICAO ${r.hex}`].filter(Boolean).join(", "));
    if (r.ground) this.set("alt", "On the ground", "");
    else if (r.alt === undefined) this.set("alt", "Not reported", "");
    else {
      const alt = m.place(now).alt;
      this.set("alt", `${whole.format(Math.round(alt / 10) * 10)} m`,
        `${whole.format(Math.round(alt / 0.3048 / 100) * 100)} ft, ${r.alt_src === "geo" ? "GPS height" : "pressure height"}`);
    }
    if (r.speed === undefined) this.set("fast", "Not reported", "");
    else this.set("fast", `${whole.format(r.speed * 3.6)} km/h`, `${whole.format(r.speed / 0.514444)} knots`);
    if (r.track === undefined) this.set("way", "Unknown", "");
    else this.set("way", `${Math.round(r.track) % 360}°`, WINDS[Math.round(r.track / 45) % 8]);
    if (r.vrate === undefined) this.set("climb", r.ground ? "None" : "Not reported", "");
    else {
      const v = r.vrate;
      this.set("climb", Math.abs(v) < 0.5 ? "Level" : `${v > 0 ? "+" : "−"}${Math.abs(v).toFixed(1)} m/s`,
        Math.abs(v) < 0.5 ? "" : `${whole.format(Math.abs(v) * 196.85)} ft/min ${v > 0 ? "up" : "down"}`);
    }
    this.set("heard", clock.format(r.seen * 1000), `IST, ${duration(now - r.seen)} ago`);
    this.sureness(sure, m, now);
    const kept = this.saved.flights.some((f) => f.callsign === r.callsign);
    put($("keep"), kept ? "Saved" : "Save");
    $("keep").setAttribute("aria-pressed", String(kept));
    this.way(row, m);
  }

  /** From, to and how far along, when the route we know fits what the aircraft does. */
  private way(row: HTMLElement, m: Mover): void {
    const trip = this.view.tripOf(m);
    row.hidden = !trip;
    if (!trip) return;
    const [from, to] = row.querySelectorAll<HTMLElement>(":scope > span");
    put(from, `${cityOf(trip.from)} (${trip.from[0]})`);
    put(to, `${cityOf(trip.to)} (${trip.to[0]})`);
    row.querySelector<HTMLElement>(".bar i")!.style.width = `${Math.round(trip.done * 100)}%`;
    const n = minutesLeft(m.report, trip);
    // To the nearest five, because it is seldom closer than that.
    const near5 = n === null ? 0 : Math.max(5, Math.round(n / 5) * 5);
    const left = n === null ? "" : near5 < 60 ? `About ${near5} min left. ` : `About ${Math.floor(near5 / 60)} h ${near5 % 60} min left. `;
    put(row.querySelector("small")!, `${left}Probable route, looked up by callsign. Aircraft do not send it.`);
  }

  private sureness(el: HTMLElement, m: Mover, now: number): void {
    const age = now - m.report.t;
    const notes = m.report.notes?.length ? `${m.report.notes.join(". ")}. ` : "";
    if (this.replay) return put(el, `Reported ${duration(age)} earlier. ${age > MAX_GUESS_S
        ? "Too old to keep guessing, so it is held in place."
        : "Between reports, the position is a guess."}`);
    const e = errorRadius(age, m.report.speed, this.feed.rings, m.report.situation, m.report.path);
    const old = `${notes}Last position is ${duration(age)} old.`;
    if (m.report.ground) return put(el, old);
    if (m.report.speed === undefined || m.report.track === undefined)
      return put(el, `${old} Speed or heading is missing, so it is shown where it was last seen.`);
    const who = `${FLIGHT[m.report.situation].toLowerCase()} aircraft`;
    const ring = this.view.haloVisible(e.metres) ? " The ring shows that distance." : "";
    const text = e.measured
      ? `${old} ${m.report.path
          ? `The model expects it within ${distance(e.metres)}, 9 times in 10.`
          : `For ${who}, 9 in 10 guesses this old were within ${distance(e.metres)}.`}${ring}`
      : `${old} Assumed to be within ${distance(e.metres)}, until enough real errors are measured.${ring}`;
    put(el, age > MAX_GUESS_S ? `${text} Too old to keep guessing, so it is held in place and the distance includes how far it may have flown since.` : text);
  }

  private async toggleGaps(): Promise<void> {
    const button = $("coverage");
    const on = button.getAttribute("aria-pressed") !== "true";
    button.setAttribute("aria-pressed", String(on));
    $("legend").hidden = !on;
    if (on) this.closeOthers("coverage");
    if (!on) return this.view.setCoverage(null);
    put($("legend-text"), "Loading where we have heard aircraft");
    try {
      const { cells, hours } = await this.feed.coverage();
      if (button.getAttribute("aria-pressed") !== "true") return;
      this.view.setCoverage(cells);
      put($("legend-text"), cells.length
        ? `Dark squares: we listened and heard no aircraft. That can mean no receiver, not an empty sky. Teal squares: heard, stronger where we hear more. Based on ${hours} ${hours === 1 ? "hour" : "hours"} of listening.${hours < 24 ? " Too short to judge yet." : ""}`
        : "Nothing recorded yet. This fills in while live data arrives.");
    } catch {
      put($("legend-text"), "Could not load this. Switch it off and on to try again.");
    }
  }

  private search(): void {
    const q = $<HTMLInputElement>("q");
    const list = $("hits");
    const options = () => [...list.querySelectorAll<HTMLElement>('[role="option"]')];
    const close = () => {
      list.hidden = true;
      this.active = -1;
      q.setAttribute("aria-expanded", "false");
      q.removeAttribute("aria-activedescendant");
    };
    const pick = (li: HTMLElement) => {
      const airport = findAirports(li.dataset.code ?? "-")[0];
      if (li.dataset.ask) {
        const question = li.dataset.ask;
        q.value = "";
        close();
        q.blur();
        return void this.ask(question);
      }
      if (li.dataset.hex) return choose(li.dataset.hex);
      if (!airport) return;
      q.value = "";
      close();
      q.blur();
      this.openList(airport);
      this.view.goTo(airport.lat, airport.lon, 8.5);
    };
    const choose = (hex: string) => {
      q.value = "";
      close();
      q.blur();
      this.select(hex);
      this.view.flyTo(hex);
    };
    const mark = () => options().forEach((li, i) => {
      li.setAttribute("aria-selected", String(i === this.active));
      if (i === this.active) {
        q.setAttribute("aria-activedescendant", li.id);
        li.scrollIntoView({ block: "nearest" });
      }
    });
    const option = (i: number, name: string, about: string, data: Record<string, string>) => {
      const li = document.createElement("li");
      li.id = `hit-${i}`;
      li.role = "option";
      const more = document.createElement("span");
      more.textContent = about;
      li.append(name, more);
      Object.assign(li.dataset, data);
      li.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        pick(li);
      });
      return li;
    };
    /** With nothing typed yet, show what can be asked. */
    const suggest = () => {
      list.replaceChildren(...EXAMPLES.slice(0, 4).map((x, i) => option(i, x, "", { ask: x })));
      list.hidden = false;
      q.setAttribute("aria-expanded", "true");
      this.active = -1;
      q.removeAttribute("aria-activedescendant");
    };
    q.addEventListener("focus", () => {
      if (!q.value) suggest();
    });
    q.addEventListener("input", () => {
      const want = q.value.replace(/\s/g, "").toUpperCase();
      if (!want) return suggest();
      const question = isQuestion(q.value);
      const airports = findAirports(want);
      const found = [...this.data.aircraft.values()]
        .map((m) => m.report)
        .filter((r) => [r.callsign, r.reg?.replace("-", ""), r.reg, r.hex.toUpperCase()].some((v) => v?.includes(want)))
        .sort((a, b) => Number(!a.callsign?.startsWith(want)) - Number(!b.callsign?.startsWith(want))
          || (a.callsign ?? "~").localeCompare(b.callsign ?? "~"))
        .slice(0, 8 - airports.length);
      list.replaceChildren(
        ...airports.map((a, i) => option(i, a.name, `Airport ${a.code}`, { code: a.code })),
        ...found.map((r, i) => option(airports.length + i, r.callsign ?? r.hex,
          [r.type, r.reg].filter(Boolean).join(" "), { hex: r.hex })),
        // Last, because "port bl" is more likely the start of Port Blair than a question.
        ...(question ? [option(99, q.value.trim(), "Ask", { ask: q.value.trim() })] : []),
      );
      const total = airports.length + found.length + Number(question);
      if (!total) {
        const li = document.createElement("li");
        li.textContent = "Not on the map right now";
        list.append(li);
      }
      list.hidden = false;
      q.setAttribute("aria-expanded", "true");
      this.active = total ? 0 : -1;
      mark();
    });
    q.addEventListener("keydown", (e) => {
      const n = options().length;
      if (e.key === "Escape") return close();
      if (!n || list.hidden) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        this.active = (this.active + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
        mark();
      } else if (e.key === "Enter") {
        const li = options()[this.active];
        if (li) pick(li);
      }
    });
    q.addEventListener("blur", close);
  }
}
