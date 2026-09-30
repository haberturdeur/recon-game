#include "box_hardware/enchantment_rules.hpp"

#include <array>
#include <cassert>

int main() {
    using recon::enchantment_cost;
    assert(enchantment_cost(0) == 0);
    assert(enchantment_cost(31) == 31);
    assert(enchantment_cost(255) == 255);

    const auto offers = recon::enchantment_offers(
        std::array<uint8_t, 4>{31, 32, 254, 255},
        std::array<uint8_t, 4>{31, 30, 31, 255});
    assert(offers[0].affordable && offers[0].next_level == 32 && offers[0].cost == 31);
    assert(!offers[1].affordable && offers[1].cost == 32);
    assert(!offers[2].affordable && offers[2].next_level == 255 && offers[2].cost == 254);
    assert(offers[3].maxed && !offers[3].affordable && offers[3].next_level == 255);

    const auto independent_levels = recon::enchantment_offers(
        std::array<uint8_t, 4>{0, 10, 20, 30},
        std::array<uint8_t, 4>{0, 10, 19, 30});
    assert(independent_levels[0].cost == 0 && !independent_levels[0].affordable);
    assert(independent_levels[1].cost == 10 && independent_levels[1].affordable);
    assert(independent_levels[2].cost == 20 && !independent_levels[2].affordable);
    assert(independent_levels[3].cost == 30 && independent_levels[3].affordable);
}
