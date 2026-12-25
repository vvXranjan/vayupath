import "@fontsource/b612/latin-400.css";
import "@fontsource/b612/latin-700.css";
import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";
import { Feed } from "./feed";
import { Panel } from "./panel";
import { parse } from "./share";
import { Tour } from "./tour";
import { MapView } from "./view";

function start(): void {
  const feed = new Feed();
  const view = new MapView("map", feed);
  const panel = new Panel(feed, view);
  const tour = new Tour(feed, view, panel);
  view.onPick = (hex) => panel.select(hex);
  feed.onChange = () => view.dataChanged();
  feed.start();
  // A link leads somewhere already, so the introduction would only be in the way.
  const follow = () => {
    const moment = parse(location.hash);
    if (!moment) return false;
    // Cleared, so that the address does not claim to be where the map has moved on from.
    history.replaceState(null, "", location.pathname + location.search);
    tour.stop();
    void panel.open(moment);
    return true;
  };
  if (!follow()) tour.welcome();
  addEventListener("hashchange", follow);
  // The satellite pictures get sharper if this server has a key for them. All works without.
  // Without our own copies of NASA's pictures, ask NASA.
  fetch("/api/config").then((r) => (r.ok ? r.json() : null)).then((c) => {
    if (typeof c?.arcgis_key === "string") view.sharpenPictures(c.arcgis_key);
    panel.canAsk = c?.ask === true;
    if (c && c.pictures !== true) view.askNasa();
  }).catch(() => {});
  if (import.meta.env.DEV || new URLSearchParams(location.search).has("debug")) {
    Object.assign(window, { vayu: { feed, view, panel, tour } });
  }
}

try {
  start();
} catch (error) {
  // Almost always a browser without WebGL, which the map cannot do without.
  console.error(error);
  document.body.classList.add("broken");
  const status = document.getElementById("status")!;
  status.dataset.state = "down";
  status.textContent =
    "This browser cannot draw the 3D map. Turn on hardware acceleration, or try another browser.";
}
