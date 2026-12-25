import "@fontsource/b612/latin-400.css";
import "@fontsource/b612/latin-700.css";
import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";
import { Feed } from "./feed";
import { Panel } from "./panel";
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
  tour.welcome();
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
