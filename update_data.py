#!/usr/bin/env python3
"""Rebuild both Teleport leaderboard histories from the judge's commits.

The leaderboard at https://mazesofmenace.ai/leaderboard/ renders
leaderboard/data.json from the davidbau/mazesofmenace repository, which the
contest judge commits to roughly every six hours. Every commit to that file is
one snapshot. Phase two publishes leaderboard/phase2/data.json instead.
This script makes a throwaway blobless clone, fetches every
version of data.json in one request, and writes one CSV row per
(snapshot, team). It keeps no state between runs, so a missed run loses nothing.
"""

import csv
import json
import subprocess
import sys
import tempfile
from pathlib import Path

UPSTREAM = "https://github.com/davidbau/mazesofmenace"
DATA_PATH = "leaderboard/data.json"
GRANDFATHERED_PATH = "leaderboard/grandfathered.json"
PHASE_TWO_PATH = "leaderboard/phase2/data.json"
# Phase one closed at 00:00 UTC on November 29, 2026. This run, the first after
# that, scored the deadline commits and gives the official final standings:
# https://mazesofmenace.ai/leaderboard/phase1/. The judge's later runs scored
# commits made after the deadline, so they are left out.
PHASE_ONE_FINAL_RUN = "2026-11-29T01:44:14.248Z"
# Phase two closed at 00:00 UTC on January 1, 2027. The judge labelled this run
# "final readability"; it has the last scores of every eligible team.
PHASE_TWO_FINAL_RUN = "2027-01-01T02:35:23.322Z"
OUT = Path(__file__).resolve().parent / "data" / "leaderboard.csv"

# Same order and fallback as resolveCategory() in the leaderboard page.
CATEGORIES = ("transpiled", "agentic", "other", "none")

POOL_FIELDS = [
    ("points", "points"),
    ("max_points", "maxPoints"),
    ("passing", "passing"),
    ("total", "total"),
    ("rng_pct", "rngPct"),
    ("rng_steps_pct", "rngStepsPct"),
    ("screen_pct", "screenPct"),
    ("anim_matched", "animMatched"),
    ("anim_total", "animTotal"),
]
SPEED_FIELDS = ["startup_ms", "per_move_ms", "r2", "sessions"]
PLAYABILITY_FIELDS = [
    "playable",
    "not_playable_reason",
    "browser_ok",
    "ms_per_move",
    "threshold_ms_per_move",
]

COLUMNS = (
    ["snapshot_ts", "commit", "contest_phase", "team", "fork", "category", "last_scored"]
    + [f"pub_{name}" for name, _ in POOL_FIELDS]
    + [f"held_{name}" for name, _ in POOL_FIELDS]
    + [f"speed_{name}" for name in SPEED_FIELDS]
    + PLAYABILITY_FIELDS
    + ["scoring_error"]
)


def git(repo, *args, stdin=None):
    return subprocess.run(
        ["git", "-C", repo, *args], input=stdin, capture_output=True, check=True
    ).stdout


def cell(value):
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float):
        # Percentages carry ~15 significant digits upstream; 4 decimals is
        # far below anything the leaderboard displays.
        return f"{value:.4f}".rstrip("0").rstrip(".")
    return value


def team_rows(snapshot, commit, grandfathered):
    for team in snapshot.get("teams") or []:
        category = team.get("category")
        if category not in CATEGORIES:
            category = "none"
        if category == "none" and grandfathered.get(team.get("name")) in CATEGORIES:
            category = grandfathered[team["name"]]
        pub = team.get("public") or {}
        held = team.get("heldOut") or {}
        speed = team.get("speed") or {}
        play = team.get("playability") or {}
        row = {
            "snapshot_ts": snapshot.get("timestamp"),
            "commit": commit[:12],
            "contest_phase": snapshot.get("contestPhase"),
            "team": team.get("name"),
            "fork": team.get("fork"),
            "category": category,
            "last_scored": team.get("lastScored"),
            "scoring_error": (team.get("scoringError") or {}).get("error"),
        }
        for name, key in POOL_FIELDS:
            row[f"pub_{name}"] = pub.get(key)
            row[f"held_{name}"] = held.get(key)
        for name in SPEED_FIELDS:
            row[f"speed_{name}"] = speed.get(name)
        for name in PLAYABILITY_FIELDS:
            row[name] = play.get(name)
        yield {k: cell(v) for k, v in row.items()}


PHASE_TWO_COMPONENTS = ("base", "livesnap", "undo", "extension")
PHASE_TWO_COLUMNS = [
    "snapshot_ts", "commit", "team", "fork", "revision", "maximum_score",
    "composite", "rank_eligible", "correctness", "correctness_status",
    "maintainability", "maintainability_status", "code_delta", "weighted_delta_bytes",
    "readability", "readability_status", "diff_readability_points",
] + [f"{component}_{field}" for component in PHASE_TWO_COMPONENTS
     for field in ("points", "max_points", "passing", "cases", "status")]


def phase_two_rows(snapshot, commit, grandfathered):
    for team in snapshot.get("teams") or []:
        correctness = team.get("correctness") or {}
        maintainability = team.get("maintainability") or {}
        delta = team.get("codeDelta") or {}
        readability = team.get("readability") or {}
        row = {
            "snapshot_ts": snapshot.get("generatedAt"), "commit": commit[:12],
            "team": team.get("owner"), "fork": team.get("repository"),
            "revision": team.get("commit"), "maximum_score": snapshot.get("maximumScore"),
            "composite": team.get("composite"), "rank_eligible": team.get("rankEligible"),
            "correctness": correctness.get("score"), "correctness_status": correctness.get("status"),
            "maintainability": maintainability.get("score"),
            "maintainability_status": maintainability.get("status"),
            "code_delta": delta.get("rawPoints"), "weighted_delta_bytes": delta.get("weightedDeltaBytes"),
            "readability": readability.get("score"), "readability_status": readability.get("status"),
            "diff_readability_points": maintainability.get("diffReadabilityPoints"),
        }
        for component in correctness.get("components") or []:
            if component["id"] not in PHASE_TWO_COMPONENTS:
                continue
            for field, key in (("points", "pointsEarned"), ("max_points", "points"),
                               ("passing", "passing"), ("cases", "cases"), ("status", "status")):
                row[f"{component['id']}_{field}"] = component.get(key)
        yield {k: cell(v) for k, v in row.items()}


def read_blobs(repo, specs):
    """Yield the contents of each `<commit>:<path>` spec, or None if absent."""
    proc = subprocess.Popen(
        ["git", "-C", repo, "cat-file", "--batch"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
    )
    for spec in specs:
        proc.stdin.write(spec.encode() + b"\n")
        proc.stdin.flush()
        header = proc.stdout.readline().split()
        if header[-1] == b"missing":
            yield None
            continue
        body = proc.stdout.read(int(header[2]))
        proc.stdout.read(1)  # trailing newline
        yield body
    proc.stdin.close()
    proc.wait()


def rebuild(repo, data_path, out, columns, row_builder, timestamp, last=None):
    commits = git(repo, "log", "--reverse", "--format=%H", "--", data_path).decode().split()
    # A blobless clone fetches each missing blob in its own request when it
    # is read; asking for all of them up front takes one request instead.
    blobs = set(
        git(repo, "rev-parse", *(f"{c}:{data_path}" for c in commits)).decode().split()
    )
    for line in git(
        repo, "log", "--raw", "--no-abbrev", "--format=", "--", GRANDFATHERED_PATH
    ).decode().splitlines():
        blobs.add(line.split()[3])
    blobs.discard("0" * 40)
    git(
        repo,
        "-c", "fetch.negotiationAlgorithm=noop",
        "fetch", "-q", "--no-tags", "--no-write-fetch-head",
        "--filter=blob:none", "--stdin", "origin",
        stdin="\n".join(sorted(blobs)).encode(),
    )

    specs = [s for c in commits for s in (f"{c}:{data_path}", f"{c}:{GRANDFATHERED_PATH}")]
    contents = read_blobs(repo, specs)
    # Keyed by snapshot timestamp: when two commits carry the same
    # snapshot, the later commit wins.
    snapshots = {}
    for commit in commits:
        snapshot = json.loads(next(contents))
        grandfathered_raw = next(contents)
        grandfathered = json.loads(grandfathered_raw) if grandfathered_raw else {}
        snapshots[snapshot.get(timestamp)] = list(row_builder(snapshot, commit, grandfathered))

    if last is not None:
        snapshots = {ts: rows for ts, rows in snapshots.items() if ts <= last}

    rows = [row for team_rows_ in snapshots.values() for row in team_rows_]
    rows.sort(key=lambda r: (r["snapshot_ts"], r["team"].lower()))
    out.parent.mkdir(exist_ok=True)
    with out.open("w", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=columns, lineterminator="\n")
        writer.writeheader()
        writer.writerows(rows)
    print(f"{len(snapshots)} snapshots, {len(rows)} rows -> {out}", file=sys.stderr)


def main():
    with tempfile.TemporaryDirectory() as tmp:
        repo = f"{tmp}/upstream.git"
        subprocess.run(
            ["git", "clone", "-q", "--bare", "--filter=blob:none", UPSTREAM, repo],
            check=True,
        )
        rebuild(repo, DATA_PATH, OUT, COLUMNS, team_rows, "timestamp",
                last=PHASE_ONE_FINAL_RUN)
        rebuild(repo, PHASE_TWO_PATH, OUT.with_name("phase-two.csv"),
                PHASE_TWO_COLUMNS, phase_two_rows, "generatedAt",
                last=PHASE_TWO_FINAL_RUN)


if __name__ == "__main__":
    main()
