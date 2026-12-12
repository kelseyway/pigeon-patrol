# First-person legs visual checks

Use Node.js 20 or later with the Git LFS office assets and the Chromium build pinned by the Playwright version in the lockfile.

```sh
git lfs pull
npm ci --ignore-scripts
npx --no-install playwright install chromium
npm run visual:legs
```

Playwright starts a local-only game server on an available port. It enters the ground-floor lift gallery in solo mode, uses the game's drag-to-look control and walks with **W**. It repeats the standing and walking captures at the spawn heading and at 30° to either side, restarting the round between headings. The game advances in fixed 60 Hz steps and holds still for each screenshot. Select **Balanced** with `--quality balanced`, or use `--headless` to run without a Chromium window on a system with WebGL 2 support.

The runner writes the following files to `visual-results/legs/`. Use `--out` to keep captures elsewhere.

| File | What it captures |
| --- | --- |
| `forward.png` | Ordinary aim from the spawn, with the office and weapon in view |
| `idle.png` | Maximum downward pitch (−84.22°), with both soles planted |
| `walk.png` | Maximum downward pitch during a stride, with one planted foot and one lifted foot |
| `idle-left.png`, `walk-left.png` | The same poses after turning 30° left |
| `idle-right.png`, `walk-right.png` | The same poses after turning 30° right |
| `report.json` | Browser, camera and gait state, visible pixel counts, projected bounds, floor clearance and failures |

```sh
npm run visual:legs -- --out "$HOME/pigeon-patrol-artifacts/legs"
```

The runner exits nonzero on load errors, unexpected camera or movement state, missing mesh or pixel coverage, boots overlapping or leaving the view, near-plane intersections in look-down poses, or invalid floor contact. It tests visibility by rendering each part with the same office, lighting and weapon and comparing pixels with that part hidden. Captures written before an assertion failure stay in the output directory.

Inspect the PNGs for garment folds, lacing, lighting and silhouette quality. The geometry checks sample standing and one point in the stride on a flat floor and measure ground clearance at the lowest vertex of each boot. Stairs, jumps, other weapons and GPU performance are outside this check.
