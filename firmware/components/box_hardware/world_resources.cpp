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

bool read_core_bank(RfidReader &reader, uint8_t index, CoreBank &bank) {
    std::array<uint8_t, 4> transaction{};
    std::array<uint8_t, 4> first_slots{};
    std::array<uint8_t, 4> second_slots{};
    const uint8_t page = core_bank_pages[index];
    if (!reader.read_page(page, transaction) || !reader.read_page(page + 1, first_slots) ||
        !reader.read_page(page + 2, second_slots)) return false;

    std::copy(first_slots.begin(), first_slots.end(), bank.slots.begin());
    std::copy(second_slots.begin(), second_slots.end(), bank.slots.begin() + 4);
    bank.revision = static_cast<uint16_t>(transaction[0]) << 8 | transaction[1];

    std::array<uint8_t, 11> crc_input{};
    std::copy_n(transaction.begin(), 3, crc_input.begin());
    std::copy(bank.slots.begin(), bank.slots.end(), crc_input.begin() + 3);
    const uint8_t packed = transaction[2];
    const uint8_t event_count = packed >> 3;
    const uint8_t status = (packed >> 1) & 0x03;
    bank.valid = (packed & 0x01) == 0 && event_count <= event_capacity &&
                 status == committed_status && transaction[3] == crc8(crc_input.data(), crc_input.size());
    return true;
}

bool read_bank(RfidReader &reader, uint8_t index, RawBank &bank) {
    std::array<uint8_t, 4> first{};
    std::array<uint8_t, 4> second{};
    if (!reader.read_page(bank_pages[index], first) || !reader.read_page(bank_pages[index] + 1, second)) return false;
    bank.revision = first[0];
    bank.resources = {
        .provisions = first[1], .silver = first[2], .gold = first[3],
        .stone = second[0], .cut_stone = second[1], .lumber = second[2], .hardwood = second[3],
    };
    return true;
}

std::array<uint8_t, 4> first_page(uint8_t revision, const WorldResources &value) {
    return {revision, value.provisions, value.silver, value.gold};
}

std::array<uint8_t, 4> second_page(const WorldResources &value) {
    return {value.stone, value.cut_stone, value.lumber, value.hardwood};
}
}  // namespace

bool world_resources_read(RfidReader &reader, WorldResourceState &state) {
    RawBank banks[2]{};
    if (!read_bank(reader, 0, banks[0]) || !read_bank(reader, 1, banks[1])) return false;
    const uint8_t active = newer(banks[1].revision, banks[0].revision) ? 1 : 0;
    state = {.revision = banks[active].revision, .bank = active, .resources = banks[active].resources};
    return true;
}

bool world_resources_commit(RfidReader &reader, const WorldResourceState &current,
                            const WorldResources &resources, WorldResourceState &committed) {
    const uint8_t target = current.bank == 0 ? 1 : 0;
    RawBank previous{};
    if (!read_bank(reader, target, previous)) return false;

    // Keep the old revision while replacing both data pages. The final rewrite
    // changes only the logical commit marker and makes the completed bank newer.
    if (!reader.write_page_verified(bank_pages[target] + 1, second_page(resources))) return false;
    if (!reader.write_page_verified(bank_pages[target], first_page(previous.revision, resources))) return false;
    const uint8_t revision = current.revision + 1;
    if (!reader.write_page_verified(bank_pages[target], first_page(revision, resources))) return false;

    committed = {.revision = revision, .bank = target, .resources = resources};
    return true;
}

bool gwenlian_card_read(RfidReader &reader, GwenlianCardState &state) {
    std::array<uint8_t, 4> header{};
    if (!reader.read_page(header_page, header)) return false;
    if (header[0] != card_magic || header[1] != card_format || header[2] == 0 || crc8(header.data(), 3) != header[3]) return false;

    CoreBank banks[2]{};
    if (!read_core_bank(reader, 0, banks[0]) || !read_core_bank(reader, 1, banks[1])) return false;
    if (!banks[0].valid && !banks[1].valid) return false;
    const uint8_t active = !banks[0].valid ? 1 : !banks[1].valid ? 0 : newer(banks[1].revision, banks[0].revision) ? 1 : 0;
    state = {
        .player_numeric_id = header[2],
        .revision = banks[active].revision,
        .bank = active,
        .state_slots = banks[active].slots,
    };
    return true;
}

}  // namespace recon
