#pragma once

#include <array>
#include <cstdint>

namespace recon {

enum class EnchantmentKind : uint8_t {
    strength,
    intelligence,
    agility,
    luck,
};

struct EnchantmentOffer {
    EnchantmentKind kind = EnchantmentKind::strength;
    uint8_t current_level = 0;
    uint8_t next_level = 0;
    uint8_t resource_index = 0;
    uint8_t cost = 0;
    bool affordable = false;
    bool maxed = false;
};

// Stats and resources share the order strength/provisions,
// intelligence/silver, agility/hide, luck/lumber. Each press adds one stat
// point. Every upgrade costs the card's full per-resource carrying capacity,
// which is its current Strength value.
uint8_t enchantment_cost(uint8_t carry_capacity);
std::array<EnchantmentOffer, 4> enchantment_offers(
    const std::array<uint8_t, 4> &stats,
    const std::array<uint8_t, 4> &resources);

}  // namespace recon
