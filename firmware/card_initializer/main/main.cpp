#include <box_hardware/rfid_reader.hpp>
#include <box_hardware/sound_effects.hpp>
#include <box_hardware/status_display.hpp>
#include <box_hardware/world_resources.hpp>

#include <esp_log.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <nvs.h>
#include <nvs_flash.h>

#include <array>
#include <cstdint>
#include <cstdio>
#include <string>

namespace {
constexpr const char *tag = "card_initializer";
constexpr const char *nvs_namespace = "recon_card_init";

nvs_handle_t state_handle = 0;
uint8_t next_player_id = 1;
bool pending = false;
std::string pending_uid;
uint8_t pending_player_id = 0;

std::string nvs_string(const char *key) {
    size_t size = 0;
    if (nvs_get_str(state_handle, key, nullptr, &size) != ESP_OK || size < 1) return {};
    std::string value(size, '\0');
    if (nvs_get_str(state_handle, key, value.data(), &size) != ESP_OK) return {};
    value.resize(size - 1);
    return value;
}

void save_state() {
    ESP_ERROR_CHECK(nvs_set_u8(state_handle, "next_player", next_player_id));
    ESP_ERROR_CHECK(nvs_set_u8(state_handle, "pending", pending ? 1 : 0));
    ESP_ERROR_CHECK(nvs_set_str(state_handle, "pending_uid", pending_uid.c_str()));
    ESP_ERROR_CHECK(nvs_set_u8(state_handle, "pending_id", pending_player_id));
    ESP_ERROR_CHECK(nvs_commit(state_handle));
}

void init_state() {
    // Player-number allocation is persistent identity state. Never erase NVS
    // automatically; fail closed if it needs migration or repair.
    ESP_ERROR_CHECK(nvs_flash_init());
    ESP_ERROR_CHECK(nvs_open(nvs_namespace, NVS_READWRITE, &state_handle));
    nvs_get_u8(state_handle, "next_player", &next_player_id);
    if (next_player_id == 0) next_player_id = 1;
    uint8_t stored_pending = 0;
    nvs_get_u8(state_handle, "pending", &stored_pending);
    pending = stored_pending == 1;
    pending_uid = nvs_string("pending_uid");
    nvs_get_u8(state_handle, "pending_id", &pending_player_id);
    ESP_ERROR_CHECK(!pending || (!pending_uid.empty() && pending_player_id != 0)
                        ? ESP_OK : ESP_ERR_INVALID_STATE);
}

void show_player(const char *state, uint8_t player_id) {
    char detail[40];
    snprintf(detail, sizeof(detail), "HRAC %03u  STATY 001/001/001/001", player_id);
    recon::status_display_set_state(state);
    recon::status_display_set_detail(detail);
}

void finish_pending() {
    const uint8_t completed = pending_player_id;
    next_player_id = completed == UINT8_MAX ? 1 : static_cast<uint8_t>(completed + 1);
    pending = false;
    pending_uid.clear();
    pending_player_id = 0;
    save_state();
}

bool read_valid(recon::RfidReader &reader, const std::string &uid,
                recon::GwenlianCardState &card, recon::WorldResourceState &world) {
    for (int attempt = 0; attempt < 3; ++attempt) {
        if (recon::gwenlian_card_read(reader, card, uid) &&
            recon::world_resources_read(reader, world, uid)) return true;
        vTaskDelay(pdMS_TO_TICKS(25));
    }
    return false;
}

bool has_default_payload(const recon::GwenlianCardState &card,
                         const recon::WorldResourceState &world,
                         uint8_t player_id) {
    const std::array<uint8_t, 8> expected_slots{1, 1, 1, 1, 0, 0, 0, 0};
    return card.player_numeric_id == player_id && card.state_slots == expected_slots &&
           world.resources.provisions == 0 && world.resources.silver == 0 &&
           world.resources.hide == 0 && world.resources.lumber == 0;
}

void handle_card(recon::RfidReader &reader, const std::string &uid) {
    recon::status_display_set_card(uid, true);
    if (pending) {
        if (pending_uid != uid) {
            recon::status_display_set_state("JINA KARTA");
            recon::status_display_set_detail("VRATTE ROZPRACOVANOU KARTU");
            recon::sound_failure();
            return;
        }
        recon::GwenlianCardState existing{};
        recon::WorldResourceState existing_world{};
        const bool valid = read_valid(reader, uid, existing, existing_world);
        if (valid && has_default_payload(existing, existing_world, pending_player_id)) {
            const uint8_t completed = pending_player_id;
            finish_pending();
            show_player("DOKONCENO", completed);
            recon::status_display_set_progress(100);
            recon::sound_success();
            return;
        }
    }

    if (!pending) {
        pending = true;
        pending_uid = uid;
        pending_player_id = next_player_id;
        save_state();
    }

    show_player("FORMATUJI", pending_player_id);
    recon::status_display_set_progress(25);
    if (!recon::gwenlian_card_initialize(reader, uid, pending_player_id)) {
        recon::status_display_set_state("CHYBA ZAPISU");
        recon::status_display_set_detail("VRATTE STEJNOU KARTU");
        recon::status_display_set_progress(0);
        recon::sound_failure();
        return;
    }

    const uint8_t completed = pending_player_id;
    finish_pending();
    show_player("KARTA HOTOVA", completed);
    recon::status_display_set_progress(100);
    recon::sound_success();
    ESP_LOGI(tag, "Initialized card %s as player %u", uid.c_str(), completed);
}
}  // namespace

extern "C" void app_main() {
    init_state();
    recon::RfidReader reader;
    reader.init();
    recon::status_display_init(
        recon::DisplayRole::initializer, reader.version(), reader.healthy());
    recon::sound_effects_init();
    recon::status_display_set_state(reader.healthy() ? "PRIPRAVENO" : "CHYBA HW");
    recon::status_display_set_detail(pending ? "VRATTE ROZPRACOVANOU KARTU"
        : reader.healthy() ? "PRILOZTE KARTU K PREPISU" : "MFRC522 NEODPOVIDA");

    while (true) {
        const recon::CardEvent event = reader.poll();
        if (event.type == recon::CardEventType::presented) {
            handle_card(reader, event.uid);
        } else if (event.type == recon::CardEventType::removed) {
            recon::status_display_set_card(event.uid, false);
            recon::status_display_set_state("PRIPRAVENO");
            recon::status_display_set_detail(pending ? "VRATTE ROZPRACOVANOU KARTU"
                                                     : "PRILOZTE KARTU K PREPISU");
            recon::status_display_set_progress(0);
            recon::sound_card_removed();
        }
        recon::status_display_tick();
        vTaskDelay(pdMS_TO_TICKS(10));
    }
}
