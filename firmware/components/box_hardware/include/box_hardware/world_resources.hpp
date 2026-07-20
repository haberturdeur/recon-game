#pragma once

#include "box_hardware/rfid_reader.hpp"

#include <array>
#include <cstdint>

namespace recon {

struct WorldResources {
    uint8_t provisions = 0;
    uint8_t silver = 0;
    uint8_t gold = 0;
    uint8_t stone = 0;
    uint8_t cut_stone = 0;
    uint8_t lumber = 0;
    uint8_t hardwood = 0;
};

struct WorldResourceState {
    uint8_t revision = 0;
    uint8_t bank = 0;
    WorldResources resources;
};

struct GwenlianCardState {
    uint8_t player_numeric_id = 0;
    uint16_t revision = 0;
    uint8_t bank = 0;
    std::array<uint8_t, 8> state_slots{};
};

// Gwenlian payload starts at Ultralight page 4. Its world area starts at payload
// byte 28, therefore these two 8-byte banks occupy pages 11-14.
bool world_resources_read(RfidReader &reader, WorldResourceState &state);
bool world_resources_commit(RfidReader &reader, const WorldResourceState &current,
                            const WorldResources &resources, WorldResourceState &committed);

// Validates the Gwenlian header and both transactional state banks, then
// returns the newest committed bank. False means the card must not be used by
// a normal world box.
bool gwenlian_card_read(RfidReader &reader, GwenlianCardState &state);

}  // namespace recon
