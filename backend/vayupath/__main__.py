"""Command line. Run with: python -m vayupath <command>"""

import argparse
import asyncio
import contextlib
import gzip
import logging
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from vayupath.accuracy import SITUATIONS, Accuracy
from vayupath.config import Settings
from vayupath.coverage import CELLS, Coverage
from vayupath.recorder import read_log
from vayupath.service import Service

IST = timezone(timedelta(hours=5, minutes=30))


def serve(s: Settings, args: argparse.Namespace) -> None:
    import uvicorn

    from vayupath.app import create_app

    if s.source == "adsbfi" and args.host != "127.0.0.1" and not s.adsbfi_public_allowed:
        raise SystemExit("adsb.fi is for personal use. Use adsblol for a public site.")
    if s.source == "adsblol" and s.always_poll:
        logging.warning("adsb.lol allows 500 requests a day. Polling non-stop uses them in an hour")
    app = create_app(s)

    class Server(uvicorn.Server):
        async def startup(self, *a: object, **k: object) -> None:
            self.loop = asyncio.get_running_loop()
            await super().startup(*a, **k)

        def handle_exit(self, sig: int, frame: object) -> None:
            # Live streams never end by themselves. Close them, or stopping prints errors.
            if service := getattr(app.state, "service", None):
                self.loop.call_soon_threadsafe(service.end_streams)
            super().handle_exit(sig, frame)

    config = uvicorn.Config(app, host=args.host, port=args.port, timeout_graceful_shutdown=5)
    with contextlib.suppress(KeyboardInterrupt):
        Server(config).run()


def collect(s: Settings, args: argparse.Namespace) -> None:
    """Log positions without a web server. Used for the coverage study."""
    if s.source not in ("adsblol", "adsbfi", "opensky"):
        raise SystemExit("Collecting needs a live source.")
    svc = Service(s.model_copy(update={"always_poll": True, "demo_after_s": 1e12}))

    async def go() -> None:
        try:
            await asyncio.wait_for(svc.run(), args.hours * 3600 if args.hours else None)
        except TimeoutError:
            pass
        finally:
            await svc.close()

    asyncio.run(go())


def demo(s: Settings, args: argparse.Namespace) -> None:
    """Cut the last minutes of the log into the demo recording."""
    if s.source != "adsblol":
        raise SystemExit("Only adsb.lol data may be published. Set VAYU_SOURCE=adsblol.")
    batches = list(read_log(s.log_dir, time.time() - 48 * 3600))
    if not batches:
        raise SystemExit("The log is empty. Run the app or 'collect' first.")
    end = max(b.t for b in batches)
    cut = sorted((b for b in batches if b.t > end - args.minutes * 60), key=lambda b: b.t)
    s.demo_file.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(s.demo_file, "wt", encoding="utf-8") as f:
        for b in cut:
            f.write(b.model_dump_json(exclude_none=True, exclude_defaults=True) + "\n")
    minutes = (cut[-1].t - cut[0].t) / 60
    print(f"Saved {len(cut)} batches ({minutes:.0f} min) to {s.demo_file}")


def report(s: Settings, args: argparse.Namespace) -> None:
    """Print coverage and accuracy for everything in the log."""
    acc, cov, n, first, last = Accuracy(keep=1_000_000), Coverage(), 0, None, 0.0
    who: set[str] = set()
    for b in read_log(s.log_dir):
        first, last, n = first or b.t, b.t, n + 1
        cov.add(b)
        who.update(f.hex for f in b.fixes)
        for f in sorted(b.fixes, key=lambda f: f.t):
            acc.add(f)
        acc.prune()
    if first is None:
        raise SystemExit("The log is empty.")
    cells = cov.summary()["cells"]
    silent = sum(1 for c in cells if c[3] == 0)
    print("# Data report\n")
    print(
        f"- From {datetime.fromtimestamp(first, IST):%d %b %Y %H:%M} "
        f"to {datetime.fromtimestamp(last, IST):%d %b %Y %H:%M} IST, {n} requests"
    )
    print(f"- Different aircraft heard: {len(who)}")
    print(f"- Grid squares checked: {len(cells)} of {len(CELLS)}. Heard nothing in {silent}\n")
    summary = acc.summary()
    names = {"cruise": "Cruising", "changing": "Climbing or descending", "busy": "Low or turning"}
    print("## Error of the simple guess\n")
    print("| Flight | Seconds ahead | Samples | Median (m) | 90th percentile (m) |")
    print("| --- | --- | --- | --- | --- |")
    for name, rows in [("All", summary["rows"])] + [
        (names[g], summary["groups"][g]) for g in SITUATIONS
    ]:
        for r in rows:
            note = "" if r["enough"] else " (too few)"
            print(f"| {name} | {r['ahead_s']} | {r['n']}{note} | {r['p50_m']} | {r['p90_m']} |")
    check = summary["check"]
    one = check["one_ring_for_all"]

    def pct(row: dict | None) -> str:
        return f"{row['held']:.1%}" if row and row["n"] else "no data"

    print(f"\n## Is the ring honest? Goal: {check['goal']:.0%} inside\n")
    print("| Flight | Checks | Inside our ring | Inside one ring for all |")
    print("| --- | --- | --- | --- |")
    print(f"| All | {check['n']} | {pct(check)} | {pct(one)} |")
    for g in SITUATIONS:
        row = check["groups"].get(g)
        if row:
            print(f"| {names[g]} | {row['n']} | {pct(row)} | {pct(one['groups'].get(g))} |")
    print(f"\nFrom {check['aircraft']} different aircraft, for guesses up to 120 s ahead.")
    print(f"\nImpossible jumps left out: {summary['jumps_excluded']}")


def ask_check(s: Settings, args: argparse.Namespace) -> None:
    """Score the language model on questions whose right answer we know."""
    import json

    from vayupath.ask import Asker, AskError, Search

    cases = json.loads(Path(args.cases).read_text(encoding="utf-8"))
    cases = [c for c in cases if args.all or c["by"] == "model"]
    # Paced below the limit a free plan gives, and without our own.
    asker = Asker(s.llm_url, s.llm_key, s.llm_model, 1000, 1000)
    if not asker.ready:
        raise SystemExit("Set VAYU_LLM_KEY first.")
    empty = dict.fromkeys(Search.model_fields) | {"count": False}

    async def go() -> None:
        right = 0
        for i, case in enumerate(cases):
            if i:
                await asyncio.sleep(args.pause)
            try:
                got = await asker.read(case["q"])
            except AskError as e:
                print(f"no    {case['q']}\n        {e}")
                continue
            want = empty | case["want"]
            wrong = {k: (got[k], want[k]) for k in want if got[k] != want[k]}
            right += not wrong
            print(f"{'no   ' if wrong else 'yes  '} {case['q']}")
            for k, (g, w) in wrong.items():
                print(f"        {k}: got {g}, wanted {w}")
        print(f"\n{right} of {len(cases)} exactly right with {s.llm_model}")
        await asker.close()

    asyncio.run(go())


def main() -> None:
    p = argparse.ArgumentParser(prog="vayupath")
    sub = p.add_subparsers(dest="command", required=True)
    c = sub.add_parser("serve", help="run the web app")
    c.add_argument("--host", default="127.0.0.1")
    c.add_argument("--port", type=int, default=8000)
    c.set_defaults(run=serve)
    c = sub.add_parser("collect", help="log positions without a web server")
    c.add_argument("--hours", type=float, default=0, help="stop after this long (0 = never)")
    c.set_defaults(run=collect)
    c = sub.add_parser("demo", help="save the end of the log as the demo recording")
    c.add_argument("--minutes", type=float, default=20)
    c.set_defaults(run=demo)
    c = sub.add_parser("report", help="summarise coverage and accuracy")
    c.set_defaults(run=report)
    c = sub.add_parser("ask-check", help="score the language model on known questions")
    c.add_argument("--all", action="store_true", help="also the ones that rules can read")
    c.add_argument("--pause", type=float, default=7, help="seconds between questions")
    root = Path(__file__).resolve().parents[2]
    c.add_argument("--cases", default=root / "shared" / "ask_cases.json")
    c.set_defaults(run=ask_check)
    args = p.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    args.run(Settings(), args)


if __name__ == "__main__":
    main()
