# Target run — 21 July 2026

This run is the first full calibration. Preserve the experience by keeping the
game moving; do not try to preserve untested balance at the expense of the
event.

## Before participants arrive

1. Stop changing source code. Run `npm test`; start only if all tests pass.
2. Connect the server laptop and organizer devices to the dedicated LAN. Disable
   laptop sleep and connect its charger.
3. Use the smaller existing candidate map and a new match archive:

   ```sh
   RECON_DATA_DIR=data \
   RECON_MATCH_ID=live-2026-07-21 \
   RECON_SEED=live-2026-07-21 \
   RECON_MAP_FILE=data/maps/candidate-1.json \
   PORT=8787 \
   node dist/server/main.js
   ```

4. Never substitute `demo`, `nova-hra3`, or `nova-hra5` for the match ID.
5. Open `/admin`, one team page, and `/depo-mux`. From a phone on the game LAN,
   open the LAN address printed by the server and confirm that its team page
   loads.
6. Confirm the intended map is visible before starting. Do not generate a new
   map on event day.
7. Set simulation speed to **1 TPS** and bandit count to **12**.
8. Connect and assign every DEPO. Confirm that each displayed team color and
   resource balance is correct.
9. Open all six team URLs once. Confirm the correct team name/color and that no
   team can see the camp or bandits.
10. Print maps and keep one spare organizer copy that may be marked by the GM.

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
