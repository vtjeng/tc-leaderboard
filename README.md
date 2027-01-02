# tc-leaderboard

This repository keeps the scoring history of the
[Teleport Coding Challenge leaderboard](https://mazesofmenace.ai/leaderboard/)
and a dashboard that charts it.

## Data

`data/leaderboard.csv` has one row per team per scoring run. The contest judge
commits `leaderboard/data.json` to
[davidbau/mazesofmenace](https://github.com/davidbau/mazesofmenace) about every
six hours, and each commit is one run. `update_data.py` rebuilds the CSV from
every version of that file:

```sh
python3 update_data.py
```

The script needs Python 3 and git, and nothing else. It makes a temporary
blobless clone of the upstream repository and fetches every version of
`data.json` in one request. It keeps no state between runs, so a missed run
loses no data. A full rebuild took 11 seconds on 2026-09-29.

The history ends with the run of 2026-11-29 01:44 UTC, which scored the commits
at phase one's deadline (00:00 UTC that day) and gives the
[official final standings](https://mazesofmenace.ai/leaderboard/phase1/).
`update_data.py` leaves out the judge's later runs.

`data/phase-two.csv` separately tracks every version of
`leaderboard/phase2/data.json`, using `generatedAt` as the scoring-run timestamp.
It stores composite, correctness, maintainability, Delta Efficiency, readability,
and the four correctness components, including evaluation statuses. It ends with
the run of 2027-01-01 02:35 UTC, which the judge labelled "final readability";
later runs are left out too. Missing scores
stay empty; provisional scores retain the values published by the judge. The same
refresh job rebuilds and commits both CSVs.

The CSV stores the fields the leaderboard computes its columns from:

- `snapshot_ts` is the run's `timestamp`; `commit` is the upstream commit.
- `pub_*` and `held_*` cover the 44 public sessions and the held-out
  ones (44, then 56 for teams scored since October 25, 2026):
  points, maximum points, sessions passed and total, PRNG and screen match
  percentages, and animation frames.
- `speed_*` holds the judge's linear speed fit, and `playable` through
  `threshold_ms_per_move` hold its browser playability check.
- `category` falls back to `leaderboard/grandfathered.json` at the same commit,
  as the leaderboard does.
- `scoring_error` is set when the judge could not score the fork in that run;
  the row then carries the fork's last good numbers.

Floats are rounded to four decimal places. A field is empty in runs from before
the judge added it.

A GitHub Actions workflow, `.github/workflows/update.yml`, runs the script
and commits the CSVs if they changed. With both phases over, it no longer runs on
a schedule; start it with `gh workflow run update.yml`.

## Dashboard

`index.html` loads the CSV directly from GitHub's `main` branch and charts one
metric per team over time. Data updates need no dashboard deployment. The page
checks for new data every five minutes and when the reader returns to the tab
or window. Lines end at the latest run. Conditional
requests reuse the cached CSV when it has not changed.
GitHub's raw-file response currently advertises a five-minute cache lifetime,
so even a hard refresh does not guarantee an immediate update after a commit.

Cloudflare Workers Builds deploys the page to
<https://tc-leaderboard.vtjeng.com/> on pushes to `main` (`wrangler.toml`). To
skip CSV-only deployments, configure the Cloudflare Git integration's build
watch paths to include `*` and exclude `data/*.csv`. The Worker serves
only the files `.assetsignore` allows. Branch previews on `workers.dev` use the
CSV histories bundled with their commit; production reads current data from
GitHub. A new file the page loads must be added to `.assetsignore`.
To view it locally, serve this folder over HTTP and open
<http://localhost:8000/>; localhost uses the checked-in CSV:

```sh
python3 -m http.server
```

The page remembers each reader's view in local storage and also mirrors it in
the address bar, so a copied link reproduces the view:

- `as_of`: the standings as of this time (UTC, to the minute): the last run at
  or before it, held as new runs arrive. Absent, the standings follow the
  latest run. A window dragged back from the latest run fills it in with the
  window's end, and one made live again clears it; a run the reader picked
  stays. It need not be inside the chart window.
- `duration`: the chart window's length, such as `7d`, `36h`, `3d4h13m` or
  `all` (absent: `30d`).
- `utc_end`: where the window ends (absent: live, ending at the latest run).
- `y_range`: fixed Y-axis bounds as `minimum,maximum` (absent: automatic).
  **Fit highlighted** fits the highlighted teams in the current time window
  with padding, then holds those bounds as the window or highlights change.
  Values outside the bounds are clipped. Click it again to refit;
  **Reset**, or changing the metric or pool, restores automatic scaling.
- `scale`: `log` or `linear`, for the score axes of both plots and the overview.
  Absent, `log`, which spreads out the best scores. Where lower is better it is
  the log of the value; for matched and phase-two scores it is the log of what is
  left to the maximum, so 90, 99 and 99.9 are evenly spaced. It is d3's symlog, which shows the best score itself
  and is close to linear within the metric's `logFrom` of it. Count axes label
  ticks by the distance, such as `−10`, from the largest maximum in the window,
  while that maximum is on the axis.
- `display`: absent or `remaining` shows unmatched Points, PRNG, Sessions,
  and Anim in both the chart and standings; `matched` shows matched values.
  The global Matched/Remaining switch converts fixed bounds (98–100% PRNG
  matched becomes 0–2% remaining). Counts use the largest maximum in the chart's
  time window as the conversion reference; each plotted value and table cell
  uses its own run's maximum. Automatic scaling stays automatic. Timings and
  playability stay unchanged. Score sorts start with fewest remaining, and
  switching views reverses their direction to preserve that choice.
- `teams`: a comma-separated list of highlighted team names. Colours and bands
  belong to team identities, so selection order does not change their appearance.
- `plot`: `scatter` for the two-metric plot (absent: one metric over time).
- `trails`: `hide` leaves out the scatter plot's trails (absent: shown).
- `x_axis` and `y_axis`: the scatter plot's metrics, named as in `metric`.
  Phase two defaults to `correctness` and `maintainability`, as on the official
  leaderboard; phase one defaults to `points` and `permove`. Choosing the
  metric already on the other axis swaps the two.
- `metric`, `pool` (`combined`, `public`, `holdout`), `sort` (a table column:
  `team`, `speed`, `playable` or a score and pool such as `points-public`) and
  `dir` (`asc` or `desc`).

- `phase`: `2` (default) or `1`. Phase two shows the composite score and breaks
  down both totals. Maintainability adds Delta Efficiency and Diff Readability
  (50 points each). Underlined readability scores use an earlier result or
  the judge's provisional 25 points. Correctness adds Base, Livesnap, Undo/Redo,
  and Extension (25 points each). You can sort and chart each component. The pool and
  Matched/Remaining controls apply to phase one only. Switching phases retains
  each phase's settings during the visit; copied links and saved views include
  the selected phase.

`teams` is always present; the other parameters are left out at their
defaults, and `dir` when it is the column's usual direction. A link with parameters sets the whole view; only a bare link, such as
the site's own address, restores the reader's saved view. Other parameters a
shared link picks up (`utm_source`, `fbclid`) are left as they are.

## Browser checks

The standings have first, previous, play/pause, next, and last controls at the
top right. Click them, or focus the standings or chart and use the arrow keys,
to step through runs in the chart window. Home and End jump to its first and
last run; Escape restores the window's resting run. An unavailable direction
stays focusable so you can reverse with the keyboard.

Play advances one run every 800 ms and pauses at the window's end. The speed
button steps through 1×, 2×, 4× and 8× for the visit; movement shortens to match,
and score tints are left out above 2×. Playing from
the end restarts at the first run. Manual navigation, changing the window,
metric, pool, or sort, and hiding the browser tab pause playback. The speed
column reserves room for the startup + per-move expression, so changing a
startup value from four digits to three does not shift the column boundaries.

Rows move as opaque blocks. Holding an arrow waits for each visual change to
finish; fresh presses can reverse immediately. Changed points, PRNG, sessions,
and animation matches briefly tint green for improvements and red for regressions
relative to the outgoing view, including when ranks stay the same. Initial
loads, unchanged displayed values, missing values, and pool switches stay
neutral, as do Matched/Remaining switches. Reduced-motion preferences skip
movement and fading.

The chart card switches between two plots: **Over time**, one metric's history,
and **Two metrics**, a square scatter of one metric against another at the run
the table shows. Both fill the same frame and keep the plot switch, range and
legend in place. The stepped chart has the overview strip below it. The scatter
has the player there instead: the run buttons move up from the standings and
gain a slider over the selected range. Playback carries on across a switch.

In the scatter, highlighted teams leave a trail that thins and fades along its
length, from the dot back to where the team was at the start of the chart window; pointing at another team shows its
trail. The axes cover every run in the window, so they hold still during
playback. Metrics with a fixed maximum start at a quarter of it. Teams missing
either score have no dot, and labels without clear space are hidden until the
reader points at the dot.

Zoom with the buttons, a pinch, or Ctrl or ⌘ + scroll, and drag to pan. With
the plot focused, `+`, `-` and `0` zoom and reset, and Shift + arrows pan.
**Fit highlighted** zooms to where the highlighted teams are in the run shown.
Zoom lasts for the visit and resets when the axes' bounds change.

The Δ column compares each team's rank with the preceding
scoring run, using the current sort direction and pool. `new` means the team had
no rank in that order in the preceding run; a dash means unchanged, unranked, or
no preceding run. The comparison stays the same when you return to a run or
share its link.

`tests/y-axis.cjs` exercises fitting, dragging the time window, resetting,
keyboard controls, responsive layouts, and saved and shared bounds against
the served CSV. It also intercepts the CSV request to test delayed loading,
flat and missing values, zeroes, and percentage limits.

Install the browser-test dependencies from the lockfile using Node.js 20 or
later, then install Playwright's matching Chromium:

```sh
npm ci
npx playwright install chromium
```

With the local server running, run the checks from this directory:

```sh
node tests/y-axis.cjs http://localhost:8000/
node tests/standings.cjs http://localhost:8000/
node tests/navigation.cjs http://localhost:8000/
node tests/refresh.cjs
node tests/remaining.cjs http://localhost:8000/
```

`tests/standings.cjs` checks keyboard stepping and rank changes against the served
CSV. An intercepted CSV provides overtakes, an entering team, and missing scores
to check animation, rapid reversals, sort and pool changes, focus, shared links,
reduced motion, and responsive layouts.

`tests/navigation.cjs` uses controlled scoring runs to check the table's arrow
buttons, keyboard navigation, endpoints, playback, held-key pacing, green/red
cell tints, unchanged ranks and scores, focus, scroll, and responsive button
placement. The reported July 13 runs verify stable column widths on desktop
and phone layouts when startup time changes from four digits to three.

`tests/scatter.cjs` checks the scatter's default axes, square frame, label
placement, trails, zoom, highlighting, axis choices and links; that switching
plots, zooming and stepping through runs move nothing else; and that the player,
slider and table stay on the same run, with pointer, keyboard and touch. Run it
with the same server.

`tests/refresh.cjs` starts its own HTTP server to check conditional CSV requests,
five-minute polling, return-to-tab refreshes, overlapping requests, retained
selections and focus, and recovery after a failed refresh.

`tests/remaining.cjs` checks remaining values in the chart and standings,
fitted bounds, weighted pools, sorting, score tints, missing values, tiny
remainders, saved views, shared links, keyboard controls, and responsive
layouts with an intercepted CSV.

`tests/phases.cjs` checks phase switching against the served histories, including
phase-specific settings, shared links, keyboard controls, pending scores, and
responsive layouts. Run it with the same server as the other checks.

`python3 -m unittest discover -s tests -p import_data.py` checks phase-two field
mapping and the distinction between zero, missing, and provisional scores.

`tests/tooltips.cjs` checks the composite formula, introductory component help,
immediate tooltips with mouse, keyboard and touch, dismissal, viewport bounds,
and tablet table width. Run it with the same server.

`tests/axes.cjs` checks that axis labels stay whole and apart, and plots finite,
for every metric on both scales, fitted and zoomed. It also covers negative speed
estimates, teams on the same spot of the scatter, and the log scale's tooltip.
Run it with the same server.

`tests/latest.cjs` checks that lines stop at the final run in both phases,
including the overview, refreshes without new data, real scoring-run timestamps,
historical gaps, zero and missing scores, frozen windows, and phone layouts.
Run it with the same server.

The italic Atkinson Hyperlegible Next face used for scoring variables is bundled
in `fonts/` and preloaded. It is the Latin WOFF2 variable font (weights 400–700)
from Google Fonts, with its SIL Open Font License in `fonts/OFL.txt`. The other
font faces retain their existing Google Fonts stylesheet.

The introduction is collapsible under **About this leaderboard**, initially closed
on phones and open on larger screens. The latest scoring time stays visible.
Each phase has four introductory scoring rows. Both summaries and metric-control
groups share their layout space, so changing phase preserves the chart's vertical
position. The remaining phase-one explanations stay below the table.

Phase-one scoring terms in the introductory summary and metric selectors in both
phases share immediate definition tooltips. The phase-one footer retains the
historical scoring cutoff and the judge's carried-score caveat.

Team styles stay fixed across phases, rankings, selection changes, reloads, and
shared links. The 12 phase-two finalists each have a distinct solid colour. Other
teams receive a deterministic name-based style from the same colours and bands; repeats are allowed. All teams can be
highlighted. Lines, overview, markers, legend swatches, tooltip keys, and table
selection dots use the same style. Saved and shared selections contain names,
without colour slots.

`tests/colors.cjs` checks the real phase-two roster's distinct styles and their
stability across selections, phases, shared links, reloads, and themes. Synthetic
scores exercise all twelve lines, the overview, refreshes, history, and extra
teams. Run it with the same server as the other browser checks.
