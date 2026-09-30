# Recon Enchanter firmware

ESP-IDF project for the offline Gwenlian card upgrade box. Presenting a valid
card shows four touch buttons in the same visual family as MINE and DEPO. Each
button shows the current and next stat, its price, and the matching resource
currently on the card. Unaffordable and maximum-level upgrades are greyed out.

Each press raises one stat byte by one point, up to 255. Every upgrade costs the
selected stat's current level, independent of Strength and the other stats. For
example, upgrading Agility from 5 to 6 costs 5 hides. A level-zero stat cannot
be upgraded because zero is not a valid payment:

| Upgrade | Paid with |
|---|---|
| Strength | Provisions |
| Intelligence | Silver |
| Agility | Hide |
| Luck | Lumber |

The box records an NVS journal before changing the card, deducts the resource
through the transactional world bank, and then commits the upgraded stat through
the transactional Gwenlian core bank. If power or card presence is interrupted,
the same card must return and the operation resumes without charging twice.

```sh
source ~/esp-idf/export.sh
idf.py build
idf.py -p /dev/ttyUSB1 flash monitor
```
