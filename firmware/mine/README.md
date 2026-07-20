# Recon mine firmware

ESP-IDF project for the offline resource-producing box. The current vertical
slice initializes the shared ESP32 hardware, reports reader health, detects
card presentation/removal, and shows a mining activity animation.

Long-press the mine graphic while no card is present to choose provisions,
silver/gold, stone/cut stone, or lumber/hardwood. The selection is stored in
NVS and survives power cycles. `idf.py menuconfig` -> `Recon mine
configuration` controls only the first-boot default. The display shows the four
mining stats and only the counters belonging to the active mine type.

Successful mining ticks write resources transactionally to Gwenlian's
world-specific area. Strength controls tick interval, Luck controls success
probability, Agility controls session and recovery duration, and Intelligence
controls the premium-resource probability.

```sh
source ~/esp-idf/export.sh
idf.py set-target esp32
idf.py build
idf.py -p /dev/ttyUSB0 flash monitor
```
