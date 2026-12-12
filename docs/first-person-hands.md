# First-person hand visual checks

From the repo root, prepare the office assets and install the Chromium build pinned by Playwright.

```sh
git lfs pull
npm ci --ignore-scripts
npx --no-install playwright install chromium
npm run visual:hands
```

The runner starts a loopback game server and headless Chromium at 1280 × 800 in Balanced graphics mode. It enters the live office, grants the two additional weapons to the local test player, then uses the game's normal equip, fire and reload controls. Fixed 60 Hz steps hold the scene at each capture pose.

| Output | Pose |
| --- | --- |
| `carbine.png` | Patrol carbine ready grip |
| `alley-ready.png`, `alley-pump.png`, `alley-reload.png` | Alley shotgun ready, rear pump travel and shell insertion |
| `bazooka.png`, `bazooka-recoil.png` | Bazooka ready and after launch |
| `report.json` | Ammo, action state, pump and grip transforms, visible pixels, geometry counts and failures |

The default output directory is `visual-results/hands/`. Use `npm run visual:hands -- --out /absolute/path` to keep the captures elsewhere. The command returns a nonzero exit status on browser or assertion failures and keeps the captures available for inspection.

The check renders each pose with and without each glove. It checks visibility, camera near-plane clearance, two meshes per visible glove, pump attachment, shell insertion and shot state. Inspect the PNGs for finger fit, material and cuff silhouette. The sampled poses cover the three weapons in solo play at one viewport.
