#include "box_hardware/mining_rules.hpp"

namespace recon {
namespace {
uint32_t scaled_bonus(uint32_t range, uint8_t stat) {
    return (range * stat + 127) / 255;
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
    return {
        .tick_interval_ms = 8'000,
        .session_duration_ms = 30'000 + scaled_bonus(90'000, stats.agility),
        .recovery_duration_ms = 120'000 - scaled_bonus(90'000, stats.agility),
        .success_per_10000 = static_cast<uint16_t>(2'000 + scaled_bonus(6'000, stats.luck)),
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
