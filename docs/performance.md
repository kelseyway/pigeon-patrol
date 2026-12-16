# Performance testing

The runner launches pinned Chromium headless and verifies hardware acceleration
for every capture. The reference machine is the M5 Max. Plug it in and close
competing GPU workloads. Compare both revisions headless in the same run. Older
reports used windowed Chromium and can have different frame pacing. Record display refresh
and power settings when calibrating a runner. Fetch the office asset with Git LFS.

```sh
git lfs pull
npm ci --ignore-scripts
npx playwright install chromium
npm run perf
npm run perf -- --scenario stairs --repetitions 3
npm run perf:compare -- --base main --head HEAD
```

The first two benchmark commands measure the current working tree, including
uncommitted changes. The comparison command takes **committed, instrumented**
revisions, checks out disposable worktrees and runs their servers on loopback
ports. Use the first harness commit as the base until main includes it. The
invoking checkout supplies the driver and pinned Chromium for both revisions.
A single suite uses five fresh browser contexts and leaves an existing game
server alone.

## Multiplayer

Run `npm run perf:multiplayer` for two players or `npm run perf:multiplayer -- 8`
for a full room. The runner starts an isolated loopback server, joins the shared
room, waits for live play, then turns and sprints for ten seconds. It reports
received bytes on the last player's socket, including WebSocket framing and
compression, and the gaps between full snapshots and intermediate avatar
updates. World snapshots remain at 15 Hz. Moving avatars can update at 30 Hz.
The time to live play includes the buy phase.

This test measures server and transport behavior on one computer. To check a
guest's actual load time and frame pacing, open the LAN invite on a second
computer. Record a cold load and a refresh separately in the browser's Network
panel, then try the same route on both graphics settings. Reload after choosing
High to include the full texture set.

### Office loading

The browser starts loading the office while the rendering modules load. It
keeps one model per quality in IndexedDB for that host and port and checks
the ETag before reuse. A warm load should return HTTP 304 for the model.
Storage limits, private browsing or switching between the LAN address and
localhost can cause a fresh download. Use a fresh browser context for cold
measurements. Measure until the Join room form is usable.

Balanced LAN guests use 384-pixel roughness maps. Colour textures and geometry
come directly from the original GLB. The server selects each smaller texture by
the SHA-256 of its source and falls back to the original for unknown maps.
After updating the office model, run `node multiplayer/pack-roughness.js` with
libwebp's `cwebp` installed and commit the resulting `multiplayer/guest-roughness.zip`.
Playing and hosting use the checked-in pack and require no new tools.

## Scenarios

Every measured run clicks a normal solo destination, warms up for 120 frames,
then records 300 animation frames. A browser-context seed controls game
randomness. Fixed scenarios advance simulation by 1/60 second per rendered
frame and verify the 1920 × 1080 drawing buffer and full effect scale. Frame
intervals always use elapsed wall time. Actual player sessions can take
different simulation paths.

| Scenario | Workload |
|---|---|
| office | Team office with pigeons, player and HUD active. Run High and Balanced. |
| stairs | Replay the manifest's stair path, place the player on each sampled floor point and verify start, midpoint and end. This camera workload measures visibility and rendering transitions. Walking input and collision avoidance need a separate scenario. |
| destruction | Start in Boardroom A. At capture frame 60 trigger a seeded room explosion at banquette ID 17. Require that banquette to be destroyed. Inspect raw samples around frames 60–90 for the impact and subsequent work. |
| adaptive | Team office in High with shipping time steps and adaptive scaling. Inspect drawing-buffer dimensions and effect scale alongside frame times. |

## Reports and interpretation

Each invocation writes `summary.md` and `report.json` to a timestamped
`perf-results/` directory. Use `--out <directory>` for a stable artifact path.
Use a new directory to preserve old results. JSON retains every repetition,
raw frame intervals, CPU elapsed time for simulation, HUD and render submission,
draw calls, triangles, effect scale and drawing-buffer dimensions. GPU queries
sample asynchronously roughly every fifth frame. Null means no fresh sample. JSON records timer availability and disjoint events.
Sample arrival can lag execution, so use GPU distributions for attribution.
Submission time can include driver waits. The first frame interval after a
stall reflects the previous frame's work.

Start with p95/p99 interval and counts over 25/50 ms. At 60 Hz, one display
interval is 16.67 ms. On a 120 Hz display it is 8.33 ms. Median draw calls and
triangles include shadow, post-processing and weapon draws. `readyMs` measures
navigation through asset preparation and shader warm-up. Browser process,
driver and OS caches can persist between contexts. Treat it as contextual
startup timing.

## Calibrating and comparing changes

Run `npm run perf:compare -- --base HEAD --head HEAD --repetitions 3` on the
designated hardware to estimate run-to-run variance. Repeat on another day.
Use the same runner, display, power configuration and browser version for
historical trends. Base and head alternate order between repetitions.

The default comparison reports median paired p95 differences. Review tails,
GPU time and adaptive image quality even when p95 looks steady. To gate p95
after calibration, pass both `--gate-ms N` and `--gate-percent P`. Exit code
2 indicates that a majority of at least three pairs exceeded both thresholds
in a scenario. When some pairs cross the thresholds and others do not, the
runner adds one confirmation pair before deciding. Invalid workload or
infrastructure returns an error. Preserve raw artifacts when investigating a suspected change.

## Monitoring changes

The Office performance workflow supports pushes to main and jordi and manual
dispatch with an instrumented baseline SHA. Enable the repository variable
`OFFICE_PERF_ENABLED=true` after provisioning a dedicated, logged-in macOS
ARM64 Actions runner labelled `pigeon-perf`. It needs Git LFS, enough disk
space for two checkouts and a hardware-accelerated graphical session. Keep
automatic jobs on trusted branches. The workflow publishes its summary and
JSON as a per-revision artifact. The first push from an uninstrumented base
records a standalone baseline. Use a single dedicated runner with this label
so queued push jobs run sequentially.

## Maintaining the harness

The driver lives in `perf/run.js`, metrics in `perf/metrics.js`, and the
loopback-only in-game observer in `walkthrough/performance-capture.js`.
Update the scenario version when semantics change. Preserve raw timings
before smoothing or clamping. Keep automation outside the per-frame path.
Verify checkpoints and trigger outcomes before comparing performance. Run
`npm test` for aggregation, gate and multiplayer checks, then exercise every
changed scenario on the reference GPU.

See the [initial M5 Max calibration](performance/m5-max-calibration.md) for reference measurements and raw samples.
