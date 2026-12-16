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

Select **Enter office** for solo play. For LAN multiplayer, enter a player name and select **Join room**. The default code is **PIGEON**. The first player opens the shared room and other players on the same host join it. For a separate match, select **Create private room** and share its invite or five-character code. Rooms support up to eight players. Select **Enter match** once you're in a room. Rounds begin when both teams have players.

For office Wi-Fi, share the **Same-network players** address printed by the server or copy the invite in the lobby. A new guest defaults to **Balanced** graphics. This downloads a smaller model with the same geometry, caps rendering at 1.44 million pixels, and skips expensive lighting effects. To load all surface detail, choose **High** and refresh before joining. The browser remembers the graphics setting and caches the office model locally when storage is available. Reuse the same host address to benefit from faster reloads.

| Control | Action |
| --- | --- |
| WASD and mouse | Move and look |
| Shift and Space | Sprint and jump |
| Left click and R | Fire and reload |
| Q | Toggle the bazooka after 10 personal pigeon kills in the round |
| F | Pick up the alley shotgun when the prompt appears |
| 1 / 2 | Equip your normal primary / equip the collected alley shotgun |
| G | Throw a grenade |
| E | Open or close a nearby door |
| B | Buy weapons during the multiplayer buy phase |
| Tab or Esc | Open the menu with a copyable position and orientation snapshot |

Walk at 2.75 m/s or hold Shift to sprint at 4.1 m/s. Look down to see your uniform and boots. Grounded steps use five sound variations each for carpet and hard flooring on both levels.

<!-- Gallery roof access from walkthrough/gallery-roof.js -->
On the upper floor, walk through the **Roof Terrace** sign at the glazed end of the lift gallery. Four pigeons perch around the paved terrace, and a fifth, roughly two metres wide and two metres deep, occupies the centre. Follow **Lift Gallery** to return inside.

<!-- pigeon breeds, rare variant, and jackpot scoring from walkthrough/pigeon-breeds.js and walkthrough/pigeon-variants.js -->
- **Medlo Pigeon jackpots** gather in three rooms each round. Look for five or six cream-necked pigeons together and a drifting gold glint above the flock. One floor has two gatherings and the other has one. The birds stay on the ground when you approach. Each Medlo Pigeon awards two bonus hunt points and one kill toward the bazooka.
- **Corridor Sprinters** have bold wing stripes. They run along the floor around cover, then pause.
- **Lookouts** have bright green necks. When approached on a perch, they sound an alarm and scatter nearby birds.
- **Alley Buskers** are a coral-necked duet in the ground-floor back alley. They face an approaching audience, sway, fan their tails, and trade coos. Startle one and it turns away for two seconds before rejoining the performance.

Every breed has an independent 1-in-10 chance to spawn as a fat pigeon with triple health and a distinct hit call.

<!-- Timed pigeon breed rewards from walkthrough/bird-buffs.js and walkthrough/match-rules.js -->
Walk up to glowing food on either floor to collect it. Each food appears at a random spot along an office walking route. After collection it reappears elsewhere on that floor in 6–9 seconds. Players in a multiplayer room share the food, and the player who collects it gets the buff. Eating the same food again refreshes its countdown.

| Food | Active effect |
| --- | --- |
| Green apple | **Fleet Feet** boosts walking and sprinting speed by 25% for 12 seconds. Hold **Shift** to sprint at 5.5 m/s, up from 4.4 m/s. |
| Amber sandwich | **Bottomless Magazine** lets you fire your primary or alley shotgun for 8 seconds without using ammo or reloading. The bazooka uses its own ammo. |
| Violet doughnut | **Birdwatcher** lets you hear nearby hidden jackpot pigeons coo one at a time for 15 seconds. Walls and closed doors block their calls. |

<!-- Alley shotgun rules from walkthrough/weapon-rules.js, walkthrough/pigeon-game.js and multiplayer/room.js -->
The **Alley shotgun** is a collectible pump gun in the ground-floor back alley. Walk up and press **F** to collect and equip it with five shells. Your normal primary keeps its own ammo, including a Scattergun bought in a LAN match. **Q** returns from the bazooka to the field weapon you last selected.

In solo, the shotgun stays with you through respawns until you restart the hunt. In LAN, the room shares one pickup per live round. Once claimed, it reappears at the start of the next live round.

Once unlocked, the bazooka fires a visible rocket with a whirring flight sound. It travels at 22 m/s and bursts on impact or at its 43 m range limit.

To describe a specific spot, press **Tab**, select **Copy diagnostics**, and paste the snapshot into your prompt. It includes your floor and room, world-space feet and camera positions, yaw and pitch in degrees, and a facing vector.

Use `npm start -- --local` to restrict the server to this computer. Run `npm test` to check the solo and multiplayer game rules.

Third-party components and license notices are listed in [THIRD-PARTY.md](walkthrough/THIRD-PARTY.md).

<!-- performance commands from package.json and their agent runbook -->
Use `npm run perf` to measure the office at 1080p. See [Performance testing](docs/performance.md) for browser setup, change-set comparisons and report interpretation.

<!-- first-person legs visual command from package.json and its runbook -->
Use `npm run visual:legs` to capture and check the first-person legs in Chromium. See [First-person legs visual checks](docs/first-person-legs.md) for setup and output.

<!-- first-person hands visual command from package.json and its runbook -->
Use `npm run visual:hands` to capture and check both weapon grips in headless Chromium. See [First-person hand visual checks](docs/first-person-hands.md) for poses and output.
