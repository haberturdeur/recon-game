#pragma once

#include "box_hardware/rfid_reader.hpp"

#include <array>
#include <cstdint>

namespace recon {

struct WorldResources {
    uint8_t provisions = 0;
    uint8_t silver = 0;
    uint8_t hide = 0;
    uint8_t lumber = 0;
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
    uint8_t transaction_flags = 0;
    std::array<uint8_t, 8> state_slots{};
};

// Gwenlian payload starts at Ultralight page 4. Its world area starts at payload
// byte 28, therefore these two 8-byte banks occupy pages 11-14.
bool world_resources_read(RfidReader &reader, WorldResourceState &state,
                          const std::string &expected_uid = {});
bool world_resources_commit(RfidReader &reader, const WorldResourceState &current,
                            const WorldResources &resources, WorldResourceState &committed,
                            const std::string &expected_uid = {});

// Validates the Gwenlian header and both transactional state banks, then
// returns the newest committed bank. False means the card must not be used by
// a normal world box.
bool gwenlian_card_read(RfidReader &reader, GwenlianCardState &state,
                        const std::string &expected_uid = {});

// Commits all eight Gwenlian core state slots through the inactive core bank.
// The event count and committed status bits are preserved from the current
// bank, while the revision/CRC switch is the final write.
bool gwenlian_card_commit(RfidReader &reader, const GwenlianCardState &current,
                          const std::array<uint8_t, 8> &state_slots,
                          GwenlianCardState &committed,
                          const std::string &expected_uid = {});

// Formats a blank Ultralight card as a Gwenlian player card. The header is
// published last, so an interrupted initialization remains invalid and can be
// safely retried. The four player stats start at one and world resources at zero.
bool gwenlian_card_initialize(RfidReader &reader, const std::string &expected_uid,
                              uint8_t player_numeric_id);

}  // namespace recon
