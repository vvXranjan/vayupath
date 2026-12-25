/** Everything around the map: status, search, view buttons and the selected aircraft. */

import { type Airport, findAirports, near } from "./airports";
import type { Check, Feed, Source } from "./feed";
import { errorRadius, MAX_GUESS_S, type Mover, type Situation } from "./motion";
import { Replay } from "./replay";
import { type RoutesData, unpack } from "./routes";
import { isDark, type LightMode } from "./theme";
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
  private listing: Airport | "odd" | null = null;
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
      document.querySelector('meta[name="theme-color"]')!.setAttribute("content", isDark(night) ? "#0b1126" : "#bcd5e1");
    };
    this.lightSwitch();
    $("side").addEventListener("click", () => view.otherSide());
    $("paths").addEventListener("click", () => void this.togglePaths());
    $("paths-own").addEventListener("click", () => void this.showPaths(false));
    $("paths-sample").addEventListener("click", () => void this.showPaths(true));
    $("paths-save").addEventListener("click", () => void this.savePicture());
    $("coverage").addEventListener("click", () => void this.toggleGaps());
    $("replay").addEventListener("click", () => void this.toggleReplay());
    $("odd").addEventListener("click", () => this.openList(this.listing === "odd" ? null : "odd"));
    $("list-close").addEventListener("click", () => this.openList(null));
    this.tape();
    $("ring").addEventListener("click", () => this.toggleCheck());
    this.buildStrip();
    this.search();
    addEventListener("keydown", (e) => {
      if (e.key === "Escape" && document.activeElement !== $("q")) this.select(null);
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
  }

  private lightSwitch(): void {
    const button = $("light");
    const order: LightMode[] = ["auto", "day", "night"];
    const show = (mode: LightMode) => {
      put(button, `Light: ${mode}`);
      button.title = mode === "auto" ? "Follows the real sun over the map" : "";
      this.view.setLight(mode);
    };
    let mode: LightMode = "auto";
    try {
      const saved = localStorage.getItem("vayupath-light") as LightMode;
      if (order.includes(saved)) mode = saved;
    } catch {
      // Storage can be blocked. Auto is fine.
    }
    show(mode);
    button.addEventListener("click", () => {
      mode = order[(order.indexOf(mode) + 1) % order.length];
      show(mode);
      try {
        localStorage.setItem("vayupath-light", mode);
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
    this.view.select(hex);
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
    $("side").hidden = view !== "window";
    const zoom = matchMedia("(pointer: coarse)").matches ? "pinch" : "scroll";
    put($("seat-help"), view === "follow" ? `Drag to circle, ${zoom} to zoom` : view === "window" ? `Drag to look, ${zoom} to lean in` : "Drag to look around");
  }

  private tick(): void {
    this.feed.step();
    this.view.setLight();
    this.status();
    this.list();
    this.tapeTick();
    this.strip();
    this.ringCheck();
    const s = this.view.targetStretch;
    put(
      $("scale"),
      `${s > 1 ? `Heights drawn ${s} times taller.` : "Heights to scale."}${this.speed()}`,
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

  /** The list on the right: aircraft near an airport, or flying unusually. */
  openList(what: Airport | "odd" | null): void {
    if (what) {
      this.closeOthers("list");
      this.select(null);
    }
    this.listing = what;
    $("list").hidden = !what;
    $("odd").setAttribute("aria-expanded", String(what === "odd"));
    this.list();
  }

  private list(): void {
    const odd = [...this.data.aircraft.values()].filter((m) => m.report.notes?.length);
    const button = $("odd");
    button.hidden = !odd.length && this.listing !== "odd";
    put(button, odd.length === 1 ? "1 aircraft worth a look" : `${odd.length} aircraft worth a look`);
    if (!this.listing) return;
    let rows: [string, string, string][];
    if (this.listing === "odd") {
      put($("list-title"), "Worth a look");
      put($("list-note"), rows0(odd.length, "Simple rules picked these out. They are observations, not confirmed incidents."));
      rows = odd.map((m) => [m.report.hex, m.report.callsign ?? m.report.hex, m.report.notes!.join(". ")]);
    } else {
      const a = this.listing;
      const found = near(a, this.data.aircraft.values(), this.data.now());
      put($("list-title"), `${a.name} (${a.code})`);
      put($("list-note"), rows0(found.length, "Guessed from height, climb and direction. We have no flight plans."));
      rows = found.slice(0, 30).map(({ m, phase, km }) => [
        m.report.hex, m.report.callsign ?? m.report.hex,
        phase === "On the ground" ? phase : `${phase}, ${Math.round(km)} km`,
      ]);
    }
    const key = JSON.stringify(rows);
    const ul = $("list-rows");
    if (ul.dataset.key === key) return;
    ul.dataset.key = key;
    ul.replaceChildren(...rows.map(([hex, name, what]) => {
      const li = document.createElement("li");
      const b = document.createElement("button");
      const more = document.createElement("span");
      more.textContent = what;
      b.append(name, more);
      b.addEventListener("click", () => {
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
      '<button type="button" aria-label="Close">×</button><div class="sure"></div>';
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
    const sure = $("strip").querySelector<HTMLElement>(".sure")!;
    if (!m) {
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
    q.addEventListener("input", () => {
      const want = q.value.replace(/\s/g, "").toUpperCase();
      if (!want) return close();
      const airports = findAirports(want);
      const found = [...this.data.aircraft.values()]
        .map((m) => m.report)
        .filter((r) => [r.callsign, r.reg?.replace("-", ""), r.reg, r.hex.toUpperCase()].some((v) => v?.includes(want)))
        .sort((a, b) => Number(!a.callsign?.startsWith(want)) - Number(!b.callsign?.startsWith(want))
          || (a.callsign ?? "~").localeCompare(b.callsign ?? "~"))
        .slice(0, 8 - airports.length);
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
      list.replaceChildren(
        ...airports.map((a, i) => option(i, a.name, `Airport ${a.code}`, { code: a.code })),
        ...found.map((r, i) => option(airports.length + i, r.callsign ?? r.hex,
          [r.type, r.reg].filter(Boolean).join(" "), { hex: r.hex })),
      );
      const total = airports.length + found.length;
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
