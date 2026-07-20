#include "box_hardware/mining_rules.hpp"

#include <algorithm>

namespace recon {
namespace {
uint32_t upgrade_levels(uint8_t stat) {
    return stat > 0 ? static_cast<uint32_t>(stat - 1) : 0;
}
}  // namespace

MiningStats mining_stats(const std::array<uint8_t, 4> &slots) {
    return {
        .strength = slots[0],
        .intelligence = slots[1],
        .agility = slots[2],
        .luck = slots[3],
    };
}

MiningParameters mining_parameters(const MiningStats &stats) {
    const uint32_t intelligence_levels = upgrade_levels(stats.intelligence);
    const uint32_t agility_levels = upgrade_levels(stats.agility);
    const uint32_t luck_levels = upgrade_levels(stats.luck);
    return {
        .tick_interval_ms = std::max<uint32_t>(3'000, 8'000 - std::min<uint32_t>(5'000, 1'000 * intelligence_levels)),
        .session_duration_ms = std::min<uint32_t>(120'000, 30'000 + 5'000 * agility_levels),
        .recovery_duration_ms = std::max<uint32_t>(30'000, 120'000 - std::min<uint32_t>(90'000, 10'000 * agility_levels)),
        .success_per_10000 = static_cast<uint16_t>(std::min<uint32_t>(8'000, 3'000 + 1'000 * luck_levels)),
        .carry_capacity = stats.strength,
    };
}

bool mining_roll(uint32_t random_value, uint16_t chance_per_10000) {
    const uint16_t sample = static_cast<uint16_t>(
        (static_cast<uint64_t>(random_value) * 10'000) >> 32);
    return sample < chance_per_10000;
}

bool mining_has_capacity(uint8_t resource_quantity, uint8_t carry_capacity) {
    return resource_quantity < carry_capacity;
}

}  // namespace recon
