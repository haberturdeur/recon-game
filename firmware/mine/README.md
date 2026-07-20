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
world-specific area. Strength is the capacity of each individual resource,
Luck controls success probability, and Agility controls session and recovery
duration. Mining attempts occur every eight seconds. Intelligence is unused.

```sh
source ~/esp-idf/export.sh
idf.py set-target esp32
idf.py build
idf.py -p /dev/ttyUSB0 flash monitor
```
