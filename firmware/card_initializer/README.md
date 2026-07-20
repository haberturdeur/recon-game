# Recon card initializer firmware

Dedicated ESP-IDF image for forcibly formatting Gwenlian player cards. Keeping
this separate from DEPO prevents normal chest operation from overwriting cards.

Presenting any writable Ultralight card overwrites it with:

- Gwenlian magic `0x47`, format version `1`, and a nonzero player number;
- two valid transactional core banks with Strength, Intelligence, Agility, and
  Luck all set to `1`;
- four remaining core slots set to zero;
- two empty transactional world-resource banks.

Player numbers are allocated sequentially from 1 through 255 and the next value
is retained in NVS. Initialization is journaled before the first card write. If
power or card presence is interrupted, the same card must return; the player
number advances only after the formatted card has been verified. Existing valid
Gwenlian payloads are deliberately overwritten and their resources are lost.

```sh
source ~/esp-idf/export.sh
idf.py build
idf.py -p /dev/ttyUSB1 flash monitor
```
