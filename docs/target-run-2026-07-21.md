# Target run — 21 July 2026

This run is the first full calibration. Preserve the experience by keeping the
game moving; do not try to preserve untested balance at the expense of the
event.

## Before participants arrive

1. Stop changing source code. Run `npm test`; start only if all tests pass.
2. Connect the server laptop and organizer devices to the dedicated LAN. Disable
   laptop sleep and connect its charger.
3. Before event day, reproduce the validated candidate map if the ignored
   runtime file is not already present, then print and freeze that exact file:

   ```sh
   npm run map:generate -- \
     --seed candidate-1 --id candidate-1 --name "Target candidate 1" \
     --width 200 --height 200 --grid 151 --pois 40 \
     --center-density-bias 2.2 --third-connection-ratio 0.35 \
     --loop-ratio 0.32 --lakes 3 --mountains 5 --forests 11 \
     --road-reuse 0.38 --forest-cost 1.65 \
     --output data/maps/candidate-1.json
   ```

4. Start the server with an event-specific data directory and the frozen map as
   the initial draft:

   ```sh
   RECON_DATA_DIR=data/live-2026-07-21 \
   RECON_SEED=live-2026-07-21 \
   RECON_MAP_FILE=data/maps/candidate-1.json \
   PORT=8787 \
   node dist/server/main.js
   ```

5. In `/admin`, verify the active draft and saved-game selector. Clicking
   **Spustit hru** creates the uniquely named live match archive; record the ID
   shown in the UI. Do not switch to an older `demo`, `nova-hra3`, or
   `nova-hra5` archive.
6. Open `/admin`, one team page, and `/depo-mux`. From a phone on the game LAN,
   open the LAN address printed by the server and confirm that its team page
   loads.
7. Confirm the intended map is visible before starting. Do not generate a new
   map on event day.
8. Set simulation speed to **1 TPS** and bandit count to **36**. Confirm scout
   prices start 5/6/7/8/9/10 silver, patrol prices start 6/7/9/10/12 silver,
   travel rates are 0.03/0.04 provisions/km, bait costs 5 silver plus one-way
   scout-rate travel, and outposts start at 15/30/20 then 21/42/28
   silver/hide/lumber.
   Confirm the curves appear in the printed price card and
   that the scout search radius is 35 km.
   The base deployment radius is map-scaled and should show 100 road km on the
   fallback target map; outposts deploy within 75 road km, three quarters of
   the base radius rounded up.
9. Connect and assign every DEPO. Before starting, physically preload each team
   chest with exactly 15 provisions and 15 silver, no hide, and no lumber.
   Confirm the displayed team color and balance.
   Arrange the mining loop for roughly 15 seconds of one-way movement between
   the DEPO/play area and a mine; the validated high-output economy depends on
   that short cadence.
10. Open all six team URLs once. Confirm the correct team name/color and that no
   team can see the camp or bandits.
11. Print maps and keep one spare organizer copy that may be marked by the GM.

## Briefing promises

- The game lasts at most 90 minutes.
- Reports are evidence, not exact coordinates.
- Teams should explain their camp hypothesis before sending their final search.
- The GM may pause or change simulation speed to keep the event playable.

## During the run

- Keep the admin page visible, but do not let players see it.
- Check report queues, active missions, and DEPO connections every five minutes.
- Write down the real time of the first report, each major team hypothesis, the
  first discovery, any pause, and any intervention.
- At 60 minutes, assess whether any team has a credible camp region.
- At 75 minutes, begin the final phase. End and reveal by 90 minutes.

## Recovery rules

| Symptom | Immediate action |
| --- | --- |
| Organizer or phone disconnects | Pause; reconnect it; resume. |
| Server exits | Run the exact same launch command. Recovery opens paused; inspect the admin page, then resume. |
| Game is too slow | Raise TPS from 1 to 2. Return to 1 when activity recovers. |
| Reports arrive too quickly | Lower TPS to 0.5 or pause briefly so organizers can catch up. |
| No useful report after 15 minutes | Raise TPS to 2 for five real minutes. If still silent, give every team the same GM-authored regional clue. |
| DEPO or Web Serial fails | Keep playing digitally and set every recruitment, construction, and travel price to zero in **Sklad a hospodářství**. Do not troubleshoot hardware while teams wait. |
| A team makes an input mistake | Pause and use the smallest available admin correction. Resume immediately. |
| No credible hypothesis at 75 minutes | Announce a final phase and give all teams the same broad half-map clue. |
| Nobody discovers the camp by 90 minutes | End, reveal, and score teams by the distance of their declared hypothesis. |

## Hard constraints

- Do not regenerate or replace the map after players have received paper copies.
- Do not restart under a different match ID after play begins.
- Do not debug code, firmware, or the LAN while simulated time continues.
- Do not let an unlimited match drift past the promised ending.
- Prefer an acknowledged GM intervention over several minutes of dead play.

## Shutdown

1. End and reveal through the admin page.
2. Stop the server with Ctrl-C and wait for it to exit.
3. Copy `data/live-2026-07-21/` to separate storage before inspecting or
   modifying the archive.
4. Record three answers from participants: when they were most engaged, when
   they were waiting, and which report changed their plan.
