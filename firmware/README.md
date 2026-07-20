# Resource box firmware

This directory contains four independent ESP-IDF projects:

- `mine/`: offline resource production while a player card remains present.
- `depo/`: USB-connected persistent main resource chest.
- `enchanter/`: offline, touch-operated player-card stat upgrades.
- `card_initializer/`: dedicated forced formatting of player cards.

Both projects use `components/box_hardware`, which matches the existing routing
box and Gwenlian NFC peripheral:

| Peripheral | ESP32 pins |
|---|---|
| MFRC522 | MISO 19, MOSI 18, SCK 23, SS 5 |
| ST7789 display | MOSI 13, SCK 14, CS 15, DC 2, backlight 21 |
| Audio | DAC channel 1, GPIO 25 |

The mine initializes the XPT2046 touch controller. Long-pressing the mine icon
opens an on-device resource selector; the selected type is stored in NVS and
survives reboots. The compile-time resource option is the first-boot default.
This board wires both XPT2046 clock and DAC channel 1 to GPIO 25; as in the
original routing-box firmware, touch and audio share that pin at runtime. The
DEPO does not initialize touch; the Enchanter does.

The shared RFID layer provides actual-length UIDs, debounced presence, raw
four-byte page reads, and verified page writes. `world_resources` validates the
Gwenlian card header, reads the player numeric ID, and implements the two-bank
transactional resource layout.

The mine applies independent linear modifiers from the four Gwenlian stats:

| Stat | At 0 | At 255 |
|---|---:|---:|
| Strength | 0 of each resource | 255 of each resource |
| Luck | 20% success | 80% success |
| Agility | 30 s mining / 120 s recovery | 120 s mining / 30 s recovery |

Mining attempts occur every 8 seconds. Intelligence has no mining effect. The
Strength value is the per-resource carrying capacity: for example, capacity 5
allows the card to hold 5 provisions, 5 silver, 5 hides, and 5 lumber at once.

Every successful tick is committed immediately through the inactive resource
bank. A completed session that produced nothing receives one resource
before recovery begins. Partial sessions and recovery deadlines are retained in
RAM for the 32 most recently seen card UIDs, so removing and immediately
re-presenting a card does not reset its session.

The depo stores its authoritative balance in NVS and uses a line-oriented
`RECON/1` protocol over USB. Non-empty cards deposit locally; empty cards receive
each resource up to their Strength capacity. The server can only submit
idempotent withdrawals for game costs. Card operations are journaled so an
interrupted transaction requires the same card to return. Private spotting
reports appear automatically with their web-report narrative as timed DEPO
popups, play an arrival sound, and are acknowledged after they have been visible
for at least ten seconds and any scrolling body has reached its final line.

The Enchanter reads the four stat levels and displays one touch button for each
upgrade. Strength costs provisions, Intelligence costs silver, Agility costs
hides, and Luck costs lumber. A press raises the selected stat by one. Every
upgrade costs the card's full per-resource carrying capacity (its current
Strength value); zero-capacity, unaffordable, and maximum-level choices are
greyed out. Payment and the stat update use the card's transactional banks, with an NVS journal
allowing the same card to safely finish an operation interrupted by removal or
power loss.

The Card Initializer forcibly writes a complete default Gwenlian payload to any
writable card: format version 1, four stats at 1, four empty reserved state
slots, and empty world resources. It assigns persistent sequential player
numbers from 1 to 255. Initialization is journaled, invalidates any existing
header first, and publishes the replacement header last, so the same card can
safely resume after power loss. Already-valid cards are deliberately overwritten.
