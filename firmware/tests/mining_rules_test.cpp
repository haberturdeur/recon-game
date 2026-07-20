#include "box_hardware/mining_rules.hpp"

#include <array>
#include <cassert>
#include <cstdint>

int main() {
    const auto minimum = recon::mining_parameters(recon::mining_stats({0, 0, 0, 0}));
    assert(minimum.tick_interval_ms == 8'000);
    assert(minimum.session_duration_ms == 30'000);
    assert(minimum.recovery_duration_ms == 120'000);
    assert(minimum.success_per_10000 == 3'000);
    assert(minimum.carry_capacity == 0);

    const auto maximum = recon::mining_parameters(recon::mining_stats({255, 255, 255, 255}));
    assert(maximum.tick_interval_ms == 3'000);
    assert(maximum.session_duration_ms == 120'000);
    assert(maximum.recovery_duration_ms == 30'000);
    assert(maximum.success_per_10000 == 8'000);
    assert(maximum.carry_capacity == 255);

    const auto first_upgrade = recon::mining_parameters(recon::mining_stats({2, 2, 2, 2}));
    assert(first_upgrade.tick_interval_ms == 7'000);
    assert(first_upgrade.session_duration_ms == 35'000);
    assert(first_upgrade.recovery_duration_ms == 110'000);
    assert(first_upgrade.success_per_10000 == 4'000);
    assert(first_upgrade.carry_capacity == 2);

    const auto gameplay_caps = recon::mining_parameters(recon::mining_stats({20, 20, 20, 20}));
    assert(gameplay_caps.session_duration_ms == 120'000);
    assert(gameplay_caps.recovery_duration_ms == 30'000);
    assert(gameplay_caps.success_per_10000 == 8'000);

    const auto individual = recon::mining_parameters(recon::mining_stats({255, 0, 0, 0}));
    assert(individual.tick_interval_ms == minimum.tick_interval_ms);
    assert(individual.session_duration_ms == minimum.session_duration_ms);
    assert(individual.recovery_duration_ms == minimum.recovery_duration_ms);
    assert(individual.success_per_10000 == minimum.success_per_10000);
    assert(individual.carry_capacity == 255);

    const auto intelligence_only = recon::mining_parameters(recon::mining_stats({0, 255, 0, 0}));
    assert(intelligence_only.tick_interval_ms == 3'000);
    assert(intelligence_only.session_duration_ms == minimum.session_duration_ms);
    assert(intelligence_only.recovery_duration_ms == minimum.recovery_duration_ms);
    assert(intelligence_only.success_per_10000 == minimum.success_per_10000);
    assert(intelligence_only.carry_capacity == minimum.carry_capacity);

    assert(recon::mining_roll(0, 1));
    assert(!recon::mining_roll(UINT32_MAX, 9'999));
    assert(recon::mining_roll(UINT32_MAX, 10'000));

    assert(recon::mining_has_capacity(4, 5));
    assert(!recon::mining_has_capacity(5, 5));
    assert(!recon::mining_has_capacity(6, 5));
}
