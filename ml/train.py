"""Train the correction model and compare it with the simple guess.

Days are never mixed: the model learns on some days, its ring on another, the ring is
scaled on a third, and everything is judged on days that none of those steps saw.

    python train.py DATA_DIR --train 2026.12.02 ... --ring D --scale D --test D D
"""

import argparse
import json
from pathlib import Path

import joblib
import numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor as Boost

from features import FEATURES, HORIZONS, examples
from vayupath.model import Model

KINDS = ("Cruising", "Climbing or descending", "Low or turning")
OUT = Path(__file__).parents[1] / "backend" / "vayupath" / "model.npz"
GOAL = 0.9


def load(folder: Path, days: list[str], seed: int, per_start: int | None = None) -> dict:
    parts = [
        examples(folder / f"{d}.npz", HORIZONS, seed + i, per_start) for i, d in enumerate(days)
    ]
    keep = [k for k in parts[0] if k != "jumps"]
    return {k: np.concatenate([p[k] for p in parts]) for k in keep}


def flat(model: Boost, name: str) -> dict[str, np.ndarray]:
    """Copy scikit-learn's trees into plain arrays."""
    nodes, roots, at = [], [], 0
    for (tree,) in model._predictors:
        n = tree.nodes.copy()
        n["left"] += at
        n["right"] += at
        roots.append(at)
        at += len(n)
        nodes.append(n)
    n = np.concatenate(nodes)
    return {
        f"{name}_base": np.float64(model._baseline_prediction.ravel()[0]),
        f"{name}_roots": np.array(roots, np.int32),
        f"{name}_feature": n["feature_idx"].astype(np.int8),
        f"{name}_cut": n["num_threshold"].astype(np.float64),
        f"{name}_left": n["left"].astype(np.int32),
        f"{name}_right": n["right"].astype(np.int32),
        f"{name}_nan_left": n["missing_go_to_left"].astype(bool),
        f"{name}_leaf": n["is_leaf"].astype(bool),
        f"{name}_value": n["value"].astype(np.float32),
    }


def steady_turn(d: dict) -> np.ndarray:
    """A physics rival: assume the turn implied by the bank angle continues."""
    w = np.radians(d["turning"])
    a = w * d["dt"]
    small = np.abs(a) < 1e-4
    r = np.divide(d["flown"], a, out=np.zeros_like(a), where=~small)
    along = np.where(small, d["flown"], r * np.sin(a)) - d["flown"]
    cross = np.where(small, 0, r * (1 - np.cos(a)))
    return np.hypot(d["along"] - along, d["cross"] - cross)


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("folder", type=Path)
    p.add_argument("--train", nargs="+", required=True)
    p.add_argument("--ring", required=True)
    p.add_argument("--scale", required=True)
    p.add_argument("--test", nargs="+", required=True)
    p.add_argument("--only-test", action="store_true", help="score the saved model again")
    p.add_argument("--results", type=Path, default=Path(__file__).with_name("results.json"))
    a = p.parse_args()
    days = [*a.train, a.ring, a.scale, *a.test]
    if len(set(days)) != len(days):
        raise SystemExit("The same day appears twice. That would leak answers.")

    if a.only_test:
        return judge(a, *joblib.load(a.folder / "models.joblib"))

    d = load(a.folder, a.train, 1, per_start=2)
    print("training examples", len(d["dt"]), flush=True)
    settings = dict(
        loss="absolute_error", max_iter=300, learning_rate=0.08, max_leaf_nodes=63,
        min_samples_leaf=200, max_bins=255, early_stopping=False, random_state=0,
    )  # fmt: skip
    # Learn errors as a share of distance flown. Weight by distance so metres are what counts.
    models = {
        n: Boost(**settings).fit(d["x"], d[n] / d["flown"], sample_weight=d["flown"])
        for n in ("along", "cross")
    }
    print("correction trained", flush=True)

    def left_over(e: dict) -> np.ndarray:
        fix = [models[n].predict(e["x"]) * e["flown"] for n in ("along", "cross")]
        return np.hypot(e["along"] - fix[0], e["cross"] - fix[1])

    r = load(a.folder, [a.ring], 2)
    models["ring"] = Boost(
        **(settings | {"loss": "quantile", "quantile": GOAL, "max_iter": 200, "max_leaf_nodes": 31})
    ).fit(r["x"], np.log(left_over(r) + 10))
    c = load(a.folder, [a.scale], 3)
    ratio = left_over(c) / np.exp(models["ring"].predict(c["x"]))
    scale = [float(np.quantile(ratio[c["h"] == h], GOAL)) for h in HORIZONS]
    print("ring scale", np.round(scale, 3), flush=True)

    arrays = {}
    for name, m in models.items():
        arrays |= flat(m, name)
    trained_on = f"{len(a.train)} days, {a.train[0]} to {a.train[-1]}"
    np.savez_compressed(OUT, **arrays, ring_ages=np.array(HORIZONS, float),
                        ring_scale=np.array(scale),
                        features=np.array(FEATURES), trained_on=np.array(trained_on))  # fmt: skip

    # Keep a few answers, to prove below that the saved file gives the same ones.
    sample = c["x"][:5000]
    expected = {n: m.predict(sample) for n, m in models.items()}
    saved = Model(OUT)  # Exactly what the server loads
    for n, tree in (("along", saved.along), ("cross", saved.cross), ("ring", saved.ring)):
        gap = np.abs(tree.predict(sample) - expected[n]).max()
        assert gap < 1e-4, f"saved {n} trees disagree by {gap}"
    del d, r, c
    joblib.dump((models, scale), a.folder / "models.joblib")
    judge(a, models, scale)


def judge(a: argparse.Namespace, models: dict[str, Boost], scale: list[float]) -> None:
    """Score the test days. Uses scikit-learn for speed; main() proved the saved file agrees."""
    results = {"days": {k: getattr(a, k) for k in ("train", "ring", "scale", "test")}, "test": {}}
    for day in a.test:
        t = load(a.folder, [day], 4)
        along, cross = (models[n].predict(t["x"]) * t["flown"] for n in ("along", "cross"))
        ring = np.exp(models["ring"].predict(t["x"])) * np.interp(t["dt"], HORIZONS, scale)
        ways = {
            "simple": np.hypot(t["along"], t["cross"]),
            "steady_turn": steady_turn(t),
            "model": np.hypot(t["along"] - along, t["cross"] - cross),
        }
        rows = []
        for k, kind in enumerate((*KINDS, "All")):
            for h in HORIZONS:
                m = (t["h"] == h) & ((t["kind"] == k) | (kind == "All"))
                row = {
                    "flight": kind,
                    "ahead_s": h,
                    "n": int(m.sum()),
                    "aircraft": len(np.unique(t["plane"][m])),
                    "ring_holds": round(float((ways["model"][m] <= ring[m]).mean()), 3),
                }
                for name, e in ways.items():
                    row[name] = np.quantile(e[m], (0.5, 0.9)).round(1).tolist()
                rows.append(row)
        results["test"][day] = rows
        print(f"\n{day}: median / 90th percentile error in metres")
        for row in rows:
            print(f"{row['flight']:23}{row['ahead_s']:4}s n={row['n']:6} "
                  f"simple {row['simple'][0]:7.0f}/{row['simple'][1]:6.0f}  "
                  f"turn {row['steady_turn'][0]:7.0f}/{row['steady_turn'][1]:6.0f}  "
                  f"model {row['model'][0]:7.0f}/{row['model'][1]:6.0f}  "
                  f"ring {row['ring_holds']:.0%}")  # fmt: skip
    a.results.write_text(json.dumps(results, indent=1))


if __name__ == "__main__":
    main()
