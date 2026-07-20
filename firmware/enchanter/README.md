# Recon Enchanter firmware

ESP-IDF project for the offline Gwenlian card upgrade box. Presenting a valid
card shows four touch buttons in the same visual family as MINE and DEPO. Each
button shows the current and next stat, its price, and the matching resource
currently on the card. Unaffordable and maximum-level upgrades are greyed out.

Each press raises one stat byte by one point, up to 255. Every upgrade costs the
card's full per-resource carrying capacity, which is its current Strength value.
For example, a card with Strength 5 must pay 5 of the resource assigned to the
selected stat. A zero-Strength card cannot be enchanted because it cannot make
a resource payment:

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
