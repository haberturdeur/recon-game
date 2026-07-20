#include "box_hardware/world_resources.hpp"

#include <algorithm>
#include <array>

namespace recon {
namespace {
constexpr uint8_t header_page = 4;
constexpr uint8_t core_bank_pages[2] = {5, 8};
constexpr uint8_t bank_pages[2] = {11, 13};
constexpr uint8_t card_magic = 0x47;
constexpr uint8_t card_format = 1;
constexpr uint8_t committed_status = 2;
constexpr uint8_t event_capacity = 18;

struct RawBank {
    uint8_t revision;
    WorldResources resources;
};

struct CoreBank {
    uint16_t revision = 0;
    uint8_t transaction_flags = 0;
    std::array<uint8_t, 8> slots{};
    bool valid = false;
};

uint8_t crc8(const uint8_t *bytes, size_t size) {
    uint8_t crc = 0;
    for (size_t index = 0; index < size; ++index) {
        crc ^= bytes[index];
        for (int bit = 0; bit < 8; ++bit) crc = crc & 0x80 ? (crc << 1) ^ 0x07 : crc << 1;
    }
    return crc;
}

bool newer(uint8_t candidate, uint8_t current) {
    const uint8_t delta = candidate - current;
    return delta > 0 && delta < 0x80;
}

bool newer(uint16_t candidate, uint16_t current) {
    const uint16_t delta = candidate - current;
    return delta > 0 && delta < 0x8000;
}

bool read_core_bank(RfidReader &reader, uint8_t index, CoreBank &bank,
                    const std::string &expected_uid) {
    std::array<uint8_t, 4> transaction{};
    std::array<uint8_t, 4> first_slots{};
    std::array<uint8_t, 4> second_slots{};
    const uint8_t page = core_bank_pages[index];
    if (!reader.read_page_for_uid(page, transaction, expected_uid) ||
        !reader.read_page_for_uid(page + 1, first_slots, expected_uid) ||
        !reader.read_page_for_uid(page + 2, second_slots, expected_uid)) return false;

    std::copy(first_slots.begin(), first_slots.end(), bank.slots.begin());
    std::copy(second_slots.begin(), second_slots.end(), bank.slots.begin() + 4);
    bank.revision = static_cast<uint16_t>(transaction[0]) << 8 | transaction[1];

    std::array<uint8_t, 11> crc_input{};
    std::copy_n(transaction.begin(), 3, crc_input.begin());
    std::copy(bank.slots.begin(), bank.slots.end(), crc_input.begin() + 3);
    const uint8_t packed = transaction[2];
    bank.transaction_flags = packed;
    const uint8_t event_count = packed >> 3;
    const uint8_t status = (packed >> 1) & 0x03;
    bank.valid = (packed & 0x01) == 0 && event_count <= event_capacity &&
                 status == committed_status && transaction[3] == crc8(crc_input.data(), crc_input.size());
    return true;
}

bool read_bank(RfidReader &reader, uint8_t index, RawBank &bank,
               const std::string &expected_uid) {
    std::array<uint8_t, 4> first{};
    std::array<uint8_t, 4> second{};
    if (!reader.read_page_for_uid(bank_pages[index], first, expected_uid) ||
        !reader.read_page_for_uid(bank_pages[index] + 1, second, expected_uid)) return false;
    bank.revision = first[0];
    const auto combined = [](uint8_t standard, uint8_t former_premium) {
        return static_cast<uint8_t>(std::min<unsigned>(UINT8_MAX, standard + former_premium));
    };
    bank.resources = {
        .provisions = first[1],
        .silver = combined(first[2], first[3]),
        .hide = combined(second[0], second[1]),
        .lumber = combined(second[2], second[3]),
    };
    return true;
}

std::array<uint8_t, 4> first_page(uint8_t revision, const WorldResources &value) {
    return {revision, value.provisions, value.silver, 0};
}

std::array<uint8_t, 4> second_page(const WorldResources &value) {
    return {value.hide, 0, value.lumber, 0};
}

std::array<uint8_t, 4> core_transaction(uint16_t revision, uint8_t transaction_flags,
                                        const std::array<uint8_t, 8> &slots) {
    std::array<uint8_t, 11> crc_input{};
    crc_input[0] = static_cast<uint8_t>(revision >> 8);
    crc_input[1] = static_cast<uint8_t>(revision);
    crc_input[2] = transaction_flags & 0xfe;
    std::copy(slots.begin(), slots.end(), crc_input.begin() + 3);
    return {crc_input[0], crc_input[1], crc_input[2], crc8(crc_input.data(), crc_input.size())};
}
}  // namespace

bool world_resources_read(RfidReader &reader, WorldResourceState &state,
                          const std::string &expected_uid) {
    RawBank banks[2]{};
    if (!read_bank(reader, 0, banks[0], expected_uid) ||
        !read_bank(reader, 1, banks[1], expected_uid)) return false;
    const uint8_t active = newer(banks[1].revision, banks[0].revision) ? 1 : 0;
    state = {.revision = banks[active].revision, .bank = active, .resources = banks[active].resources};
    return true;
}

bool world_resources_commit(RfidReader &reader, const WorldResourceState &current,
                            const WorldResources &resources, WorldResourceState &committed,
                            const std::string &expected_uid) {
    const uint8_t target = current.bank == 0 ? 1 : 0;
    RawBank previous{};
    if (!read_bank(reader, target, previous, expected_uid)) return false;

    // Keep the old revision while replacing both data pages. The final rewrite
    // changes only the logical commit marker and makes the completed bank newer.
    if (!reader.write_page_verified_for_uid(bank_pages[target] + 1, second_page(resources), expected_uid)) return false;
    if (!reader.write_page_verified_for_uid(bank_pages[target], first_page(previous.revision, resources), expected_uid)) return false;
    const uint8_t revision = current.revision + 1;
    if (!reader.write_page_verified_for_uid(bank_pages[target], first_page(revision, resources), expected_uid)) return false;

    committed = {.revision = revision, .bank = target, .resources = resources};
    return true;
}

bool gwenlian_card_read(RfidReader &reader, GwenlianCardState &state,
                        const std::string &expected_uid) {
    std::array<uint8_t, 4> header{};
    if (!reader.read_page_for_uid(header_page, header, expected_uid)) return false;
    if (header[0] != card_magic || header[1] != card_format || header[2] == 0 || crc8(header.data(), 3) != header[3]) return false;

    CoreBank banks[2]{};
    if (!read_core_bank(reader, 0, banks[0], expected_uid) ||
        !read_core_bank(reader, 1, banks[1], expected_uid)) return false;
    if (!banks[0].valid && !banks[1].valid) return false;
    const uint8_t active = !banks[0].valid ? 1 : !banks[1].valid ? 0 : newer(banks[1].revision, banks[0].revision) ? 1 : 0;
    state = {
        .player_numeric_id = header[2],
        .revision = banks[active].revision,
        .bank = active,
        .transaction_flags = banks[active].transaction_flags,
        .state_slots = banks[active].slots,
    };
    return true;
}


bool gwenlian_card_commit(RfidReader &reader, const GwenlianCardState &current,
                          const std::array<uint8_t, 8> &state_slots,
                          GwenlianCardState &committed,
                          const std::string &expected_uid) {
    CoreBank active{};
    if (!read_core_bank(reader, current.bank, active, expected_uid) || !active.valid ||
        active.revision != current.revision || active.slots != current.state_slots) return false;

    const uint8_t target = current.bank == 0 ? 1 : 0;
    std::array<uint8_t, 4> first_slots{};
    std::array<uint8_t, 4> second_slots{};
    std::copy_n(state_slots.begin(), 4, first_slots.begin());
    std::copy_n(state_slots.begin() + 4, 4, second_slots.begin());

    // Slot writes invalidate the old target CRC. Publishing the newer
    // transaction page is the commit point.
    if (!reader.write_page_verified_for_uid(core_bank_pages[target] + 1, first_slots, expected_uid) ||
        !reader.write_page_verified_for_uid(core_bank_pages[target] + 2, second_slots, expected_uid)) return false;
    const uint16_t revision = current.revision + 1;
    const auto transaction = core_transaction(revision, current.transaction_flags, state_slots);
    if (!reader.write_page_verified_for_uid(core_bank_pages[target], transaction, expected_uid)) return false;

    committed = {
        .player_numeric_id = current.player_numeric_id,
        .revision = revision,
        .bank = target,
        .transaction_flags = static_cast<uint8_t>(current.transaction_flags & 0xfe),
        .state_slots = state_slots,
    };
    return true;
}

bool gwenlian_card_initialize(RfidReader &reader, const std::string &expected_uid,
                              uint8_t player_numeric_id) {
    if (expected_uid.empty() || player_numeric_id == 0) return false;

    const std::array<uint8_t, 8> slots{1, 1, 1, 1, 0, 0, 0, 0};
    constexpr uint8_t committed_flags = committed_status << 1;
    const auto core0 = core_transaction(0, committed_flags, slots);
    const auto core1 = core_transaction(UINT16_MAX, committed_flags, slots);
    std::array<uint8_t, 4> first_slots{};
    std::array<uint8_t, 4> second_slots{};
    std::copy_n(slots.begin(), 4, first_slots.begin());
    std::copy_n(slots.begin() + 4, 4, second_slots.begin());
    const WorldResources empty{};
    const std::array<uint8_t, 4> invalid_header{};

    // Invalidate any previous card identity first, then publish every data bank
    // before the replacement header. Bank 0 is one modular revision newer than
    // bank 1, making it the deterministic initial active bank.
    if (!reader.write_page_verified_for_uid(header_page, invalid_header, expected_uid) ||
        !reader.write_page_verified_for_uid(core_bank_pages[0] + 1, first_slots, expected_uid) ||
        !reader.write_page_verified_for_uid(core_bank_pages[0] + 2, second_slots, expected_uid) ||
        !reader.write_page_verified_for_uid(core_bank_pages[0], core0, expected_uid) ||
        !reader.write_page_verified_for_uid(core_bank_pages[1] + 1, first_slots, expected_uid) ||
        !reader.write_page_verified_for_uid(core_bank_pages[1] + 2, second_slots, expected_uid) ||
        !reader.write_page_verified_for_uid(core_bank_pages[1], core1, expected_uid) ||
        !reader.write_page_verified_for_uid(bank_pages[0] + 1, second_page(empty), expected_uid) ||
        !reader.write_page_verified_for_uid(bank_pages[0], first_page(0, empty), expected_uid) ||
        !reader.write_page_verified_for_uid(bank_pages[1] + 1, second_page(empty), expected_uid) ||
        !reader.write_page_verified_for_uid(bank_pages[1], first_page(UINT8_MAX, empty), expected_uid)) return false;

    std::array<uint8_t, 4> header{card_magic, card_format, player_numeric_id, 0};
    header[3] = crc8(header.data(), 3);
    if (!reader.write_page_verified_for_uid(header_page, header, expected_uid)) return false;

    GwenlianCardState card{};
    WorldResourceState world{};
    return gwenlian_card_read(reader, card, expected_uid) &&
           world_resources_read(reader, world, expected_uid) &&
           card.player_numeric_id == player_numeric_id && card.state_slots == slots &&
           world.resources.provisions == 0 && world.resources.silver == 0 &&
           world.resources.hide == 0 && world.resources.lumber == 0;
}

}  // namespace recon
