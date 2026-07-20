#pragma once

#include "box_hardware/enchantment_rules.hpp"

#include <array>
#include <cstdint>
#include <string>

namespace recon {

enum class DisplayRole {
    mine,
    depo,
    enchanter,
    initializer,
};

enum class MineResourceKind {
    provisions,
    silver,
    hide,
    lumber,
};

void status_display_init(DisplayRole role, uint8_t reader_version, bool reader_online);
void status_display_set_card(const std::string &uid, bool present);
void status_display_set_state(const char *state);
void status_display_set_detail(const char *detail);
void status_display_set_progress(int percent);
void status_display_set_session_remaining(int remaining_seconds);
void status_display_set_team(const char *team_id, uint32_t rgb);
void status_display_set_depo_storage(const std::array<uint32_t, 4> &resources);
// Returns how long the popup needs to remain visible so a scrolling body can
// reach its final line. The caller should not acknowledge it before then.
uint32_t status_display_show_notification(const char *title, const char *detail);
void status_display_clear_notification();
void status_display_set_mine_kind(MineResourceKind kind);
bool status_display_take_mine_kind_selection(MineResourceKind &kind);
void status_display_set_mine_contents(MineResourceKind kind,
                                      const std::array<uint8_t, 4> &stats,
                                      const std::array<uint8_t, 4> &resources);
void status_display_clear_mine_contents();
void status_display_set_enchantment_contents(
    const std::array<EnchantmentOffer, 4> &offers,
    const std::array<uint8_t, 4> &resources);
void status_display_clear_enchantment_contents();
bool status_display_take_enchantment_selection(EnchantmentKind &kind);
void status_display_tick();

}  // namespace recon
