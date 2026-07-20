# Resource box firmware

This directory contains two independent ESP-IDF projects:

- `mine/`: offline resource production while a player card remains present.
- `depo/`: USB-connected resource intake from a player card.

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
DEPO does not initialize touch.

The shared RFID layer provides actual-length UIDs, debounced presence, raw
four-byte page reads, and verified page writes. `world_resources` validates the
Gwenlian card header, reads the player numeric ID, and implements the two-bank
transactional resource layout.

The mine applies independent linear modifiers from the four Gwenlian stats:

| Stat | At 0 | At 255 |
|---|---:|---:|
| Strength | 8 s tick | 2 s tick |
| Luck | 20% success | 80% success |
| Agility | 30 s mining / 120 s recovery | 120 s mining / 30 s recovery |
| Intelligence | 5% premium resource | 50% premium resource |

Every successful tick is committed immediately through the inactive resource
bank. A completed session that produced nothing receives one standard resource
before recovery begins. Partial sessions and recovery deadlines are retained in
RAM for the 32 most recently seen card UIDs, so removing and immediately
re-presenting a card does not reset its session.

The depo uses a line-oriented `RECON/1` protocol over its USB console. An
organizer Web Serial page can own multiple boxes, multiplex their requests to
the server, and return acknowledgements to the correct port. Acknowledged
counters are subtracted transactionally; removing a card before completion
leaves a pending operation that requires the same card to return.
