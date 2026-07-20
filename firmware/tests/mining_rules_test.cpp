#include "box_hardware/mining_rules.hpp"

#include <array>
#include <cassert>
#include <cstdint>

int main() {
    const auto minimum = recon::mining_parameters(recon::mining_stats({0, 0, 0, 0}));
    assert(minimum.tick_interval_ms == 8'000);
    assert(minimum.session_duration_ms == 30'000);
    assert(minimum.recovery_duration_ms == 120'000);
    assert(minimum.success_per_10000 == 2'000);
    assert(minimum.premium_per_10000 == 500);

    const auto maximum = recon::mining_parameters(recon::mining_stats({255, 255, 255, 255}));
    assert(maximum.tick_interval_ms == 2'000);
    assert(maximum.session_duration_ms == 120'000);
    assert(maximum.recovery_duration_ms == 30'000);
    assert(maximum.success_per_10000 == 8'000);
    assert(maximum.premium_per_10000 == 5'000);

    const auto individual = recon::mining_parameters(recon::mining_stats({255, 0, 0, 0}));
    assert(individual.tick_interval_ms == 2'000);
    assert(individual.session_duration_ms == minimum.session_duration_ms);
    assert(individual.recovery_duration_ms == minimum.recovery_duration_ms);
    assert(individual.success_per_10000 == minimum.success_per_10000);
    assert(individual.premium_per_10000 == minimum.premium_per_10000);

    assert(recon::mining_roll(0, 1));
    assert(!recon::mining_roll(UINT32_MAX, 9'999));
    assert(recon::mining_roll(UINT32_MAX, 10'000));
}
