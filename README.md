# Pigeon Patrol

A browser game set in a two-floor office with roaming pigeons, movable furniture, breakable glass, and solo or LAN play.

![Pigeon Patrol gameplay](previews/pigeon-patrol.jpg)

## Run locally

Install Node.js 20 or later and Git LFS, then run:

```sh
git lfs install
git clone https://github.com/kelseyway/pigeon-patrol.git
cd pigeon-patrol
git lfs pull
npm ci --ignore-scripts
npm start
```

Open http://127.0.0.1:8787/walkthrough/ in your browser if it doesn't open automatically. On macOS, you can also start the game with [Walk the office.command](<walkthrough/Walk the office.command>) after cloning and fetching the assets.

Select **Enter office** for solo play. For LAN multiplayer, enter a player name, select **Create room**, and share the invite with up to seven other players on the same network. Select **Enter match** once you're in a room. Rounds begin when both teams have players.

| Control | Action |
| --- | --- |
| WASD and mouse | Move and look |
| Shift and Space | Sprint and jump |
| Left click and R | Fire and reload |
| Q | Swap between your primary weapon and the bazooka after 10 personal pigeon kills in the round |
| G | Throw a grenade |
| E | Open or close a nearby door |
| B | Buy weapons during the multiplayer buy phase |
| Tab or Esc | Open the menu |

Each pigeon spawn has a 1-in-10 chance of producing a larger pigeon with triple health. Listen for its call when you land a hit.

Use `npm start -- --local` to restrict the server to this computer. Run `npm test` to check the multiplayer room logic.

Third-party components and license notices are listed in [THIRD-PARTY.md](walkthrough/THIRD-PARTY.md).

<!-- performance commands from package.json and their agent runbook -->
Use `npm run perf` to measure the office at 1080p. See [Performance testing](docs/performance.md) for browser setup, change-set comparisons and report interpretation.
