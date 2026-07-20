# Recon mine firmware

ESP-IDF project for the offline resource-producing box. The current vertical
slice initializes the shared ESP32 hardware, reports reader health, detects
card presentation/removal, and shows a mining activity animation.

Long-press the mine graphic while no card is present to choose provisions,
silver, hides, or lumber. The selection is stored in
NVS and survives power cycles. `idf.py menuconfig` -> `Recon mine
configuration` controls only the first-boot default. The display shows the four
mining stats and only the counters belonging to the active mine type.

Successful mining ticks write resources transactionally to Gwenlian's
world-specific area. Strength is the capacity of each individual resource.
Intelligence removes one second from the eight-second interval between mining
attempts per level, capped at a three-second interval.
Luck starts at a 30% success probability and adds ten percentage points per
level up to 80%. Agility adds five seconds to the 30-second mining session and
removes ten seconds from the 120-second recovery per level, capped at a
120-second session and 30-second recovery. A session may finish without
producing a resource; there is no guaranteed pity yield.

```sh
source ~/esp-idf/export.sh
idf.py set-target esp32
idf.py build
idf.py -p /dev/ttyUSB0 flash monitor
```
