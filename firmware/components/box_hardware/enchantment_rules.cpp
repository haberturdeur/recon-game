#include "box_hardware/enchantment_rules.hpp"

#include <limits>

namespace recon {

uint8_t enchantment_cost(uint8_t current_level) {
    return current_level;
}

std::array<EnchantmentOffer, 4> enchantment_offers(
    const std::array<uint8_t, 4> &stats,
    const std::array<uint8_t, 4> &resources) {
    std::array<EnchantmentOffer, 4> offers{};
    for (std::size_t index = 0; index < offers.size(); ++index) {
        const bool maxed = stats[index] == std::numeric_limits<uint8_t>::max();
        const uint8_t cost = enchantment_cost(stats[index]);
        offers[index] = {
            .kind = static_cast<EnchantmentKind>(index),
            .current_level = stats[index],
            .next_level = static_cast<uint8_t>(maxed ? stats[index] : stats[index] + 1),
            .resource_index = static_cast<uint8_t>(index),
            .cost = cost,
            .affordable = cost > 0 && !maxed && resources[index] >= cost,
            .maxed = maxed,
        };
    }
    return offers;
}

}  // namespace recon
