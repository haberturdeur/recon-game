#pragma once

#include <array>
#include <cstdint>

namespace recon {

struct MiningStats {
    uint8_t strength = 0;
    uint8_t intelligence = 0;
    uint8_t agility = 0;
    uint8_t luck = 0;
};

struct MiningParameters {
    uint32_t tick_interval_ms = 0;
    uint32_t session_duration_ms = 0;
    uint32_t recovery_duration_ms = 0;
    uint16_t success_per_10000 = 0;
    uint8_t carry_capacity = 0;
};

MiningStats mining_stats(const std::array<uint8_t, 4> &slots);
MiningParameters mining_parameters(const MiningStats &stats);

// Maps the full 32-bit random range uniformly onto [0, 9999] before applying
// the configured probability. Keeping this pure makes the balance math easy
// to test independently of ESP hardware.
bool mining_roll(uint32_t random_value, uint16_t chance_per_10000);
bool mining_has_capacity(uint8_t resource_quantity, uint8_t carry_capacity);

}  // namespace recon
