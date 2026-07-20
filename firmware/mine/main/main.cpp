#include <box_hardware/mining_rules.hpp>
#include <box_hardware/rfid_reader.hpp>
#include <box_hardware/sound_effects.hpp>
#include <box_hardware/status_display.hpp>
#include <box_hardware/world_resources.hpp>

#include <esp_log.h>
#include <esp_random.h>
#include <esp_timer.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <nvs.h>
#include <nvs_flash.h>
#include <sdkconfig.h>

#include <array>
#include <cstdint>
#include <cstdio>
#include <string>

namespace {
constexpr const char *tag = "recon_mine";
constexpr int64_t card_refresh_us = 2'000'000;
constexpr size_t tracked_card_count = 32;

#if CONFIG_RECON_MINE_RESOURCE_PROVISIONS
constexpr recon::MineResourceKind default_mine_resource_kind = recon::MineResourceKind::provisions;
#elif CONFIG_RECON_MINE_RESOURCE_STONE
constexpr recon::MineResourceKind default_mine_resource_kind = recon::MineResourceKind::stone;
#elif CONFIG_RECON_MINE_RESOURCE_LUMBER
constexpr recon::MineResourceKind default_mine_resource_kind = recon::MineResourceKind::lumber;
#else
constexpr recon::MineResourceKind default_mine_resource_kind = recon::MineResourceKind::silver;
#endif
recon::MineResourceKind mine_resource_kind = default_mine_resource_kind;

constexpr const char *nvs_namespace = "recon_mine";
constexpr const char *nvs_mine_kind_key = "mine_kind";

void init_settings() {
    esp_err_t result = nvs_flash_init();
    if (result == ESP_ERR_NVS_NO_FREE_PAGES || result == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_ERROR_CHECK(nvs_flash_erase());
        result = nvs_flash_init();
    }
    ESP_ERROR_CHECK(result);

    nvs_handle_t handle = 0;
    if (nvs_open(nvs_namespace, NVS_READONLY, &handle) != ESP_OK) return;
    uint8_t stored = 0;
    if (nvs_get_u8(handle, nvs_mine_kind_key, &stored) == ESP_OK &&
        stored <= static_cast<uint8_t>(recon::MineResourceKind::lumber)) {
        mine_resource_kind = static_cast<recon::MineResourceKind>(stored);
    }
    nvs_close(handle);
}

void save_mine_kind(recon::MineResourceKind kind) {
    nvs_handle_t handle = 0;
    ESP_ERROR_CHECK(nvs_open(nvs_namespace, NVS_READWRITE, &handle));
    ESP_ERROR_CHECK(nvs_set_u8(handle, nvs_mine_kind_key, static_cast<uint8_t>(kind)));
    ESP_ERROR_CHECK(nvs_commit(handle));
    nvs_close(handle);
}

struct CardMiningRuntime {
    bool occupied = false;
    std::string uid;
    recon::MiningParameters parameters{};
    int64_t used_session_us = 0;
    int64_t recovery_start_us = 0;
    int64_t recovery_end_us = 0;
    uint32_t committed_yields = 0;
    int64_t last_seen_us = 0;
};

struct ActiveCard {
    std::string uid;
    CardMiningRuntime *runtime = nullptr;
    recon::GwenlianCardState card{};
    recon::WorldResourceState world{};
    std::array<uint8_t, 4> stats{};
    bool readable = false;
    int64_t last_active_us = 0;
    int64_t tick_start_us = 0;
    int64_t next_tick_us = 0;
    int64_t next_refresh_us = 0;
};

std::array<CardMiningRuntime, tracked_card_count> card_runtimes{};

const char *resource_name(bool premium) {
    switch (mine_resource_kind) {
        case recon::MineResourceKind::provisions: return "provisions";
        case recon::MineResourceKind::silver: return premium ? "gold" : "silver";
        case recon::MineResourceKind::stone: return premium ? "cut_stone" : "stone";
        case recon::MineResourceKind::lumber: return premium ? "hardwood" : "lumber";
    }
    return "unknown";
}

void show_card_contents(const ActiveCard &active) {
    const auto &resources = active.world.resources;
    const std::array<uint8_t, 7> values = {
        resources.provisions, resources.silver, resources.gold, resources.stone,
        resources.cut_stone, resources.lumber, resources.hardwood,
    };
    recon::status_display_set_mine_contents(mine_resource_kind, active.stats, values);
}

void log_card_contents(const ActiveCard &active) {
    const auto &r = active.world.resources;
    ESP_LOGI(tag,
             "Card contents: player=%u core=%u world=%u stats=%u/%u/%u/%u resources=%u/%u/%u/%u/%u/%u/%u",
             active.card.player_numeric_id, active.card.revision, active.world.revision,
             active.stats[0], active.stats[1], active.stats[2], active.stats[3],
             r.provisions, r.silver, r.gold, r.stone, r.cut_stone, r.lumber, r.hardwood);
}

CardMiningRuntime &runtime_for(const std::string &uid,
                               const recon::MiningParameters &parameters,
                               int64_t now_us) {
    for (auto &runtime : card_runtimes) {
        if (runtime.occupied && runtime.uid == uid) {
            runtime.parameters = parameters;
            runtime.last_seen_us = now_us;
            return runtime;
        }
    }

    CardMiningRuntime *replacement = &card_runtimes[0];
    for (auto &runtime : card_runtimes) {
        if (!runtime.occupied) {
            replacement = &runtime;
            break;
        }
        if (runtime.last_seen_us < replacement->last_seen_us) replacement = &runtime;
    }
    *replacement = {
        .occupied = true,
        .uid = uid,
        .parameters = parameters,
        .last_seen_us = now_us,
    };
    return *replacement;
}

bool read_active_card(recon::RfidReader &reader, ActiveCard &active, int64_t now_us,
                      bool log_contents) {
    recon::GwenlianCardState card{};
    recon::WorldResourceState world{};
    if (!recon::gwenlian_card_read(reader, card) ||
        !recon::world_resources_read(reader, world)) return false;

    active.card = card;
    active.world = world;
    active.stats = {
        card.state_slots[0], card.state_slots[1], card.state_slots[2], card.state_slots[3],
    };
    const recon::MiningParameters parameters =
        recon::mining_parameters(recon::mining_stats(active.stats));
    if (!active.runtime) active.runtime = &runtime_for(active.uid, parameters, now_us);
    active.runtime->parameters = parameters;
    active.runtime->last_seen_us = now_us;
    show_card_contents(active);
    if (log_contents) log_card_contents(active);
    return true;
}

void schedule_tick(ActiveCard &active, int64_t now_us) {
    active.tick_start_us = now_us;
    active.next_tick_us = now_us + static_cast<int64_t>(active.runtime->parameters.tick_interval_ms) * 1'000;
}

void start_new_session(ActiveCard &active, int64_t now_us) {
    active.runtime->used_session_us = 0;
    active.runtime->committed_yields = 0;
    active.runtime->recovery_start_us = 0;
    active.runtime->recovery_end_us = 0;
    active.last_active_us = now_us;
    schedule_tick(active, now_us);
    recon::status_display_set_state("TEZBA");
}

void update_session_remaining(const CardMiningRuntime &runtime) {
    const int64_t duration_us =
        static_cast<int64_t>(runtime.parameters.session_duration_ms) * 1'000;
    const int64_t remaining_us = duration_us > runtime.used_session_us
        ? duration_us - runtime.used_session_us
        : 0;
    const int remaining_seconds = static_cast<int>((remaining_us + 999'999) / 1'000'000);
    recon::status_display_set_session_remaining(remaining_seconds);
}

bool is_recovering(const CardMiningRuntime &runtime, int64_t now_us) {
    return runtime.recovery_end_us > now_us;
}

void update_recovery_display(const CardMiningRuntime &runtime, int64_t now_us) {
    const int64_t remaining_us = runtime.recovery_end_us - now_us;
    const unsigned remaining_seconds = static_cast<unsigned>((remaining_us + 999'999) / 1'000'000);
    char detail[32];
    snprintf(detail, sizeof(detail), "ODPOCINEK %u S", remaining_seconds);
    recon::status_display_set_state("PAUZA");
    recon::status_display_set_detail(detail);
    recon::status_display_set_session_remaining(0);
    recon::status_display_set_progress(0);
}

void enter_recovery(ActiveCard &active, int64_t now_us) {
    auto &runtime = *active.runtime;
    runtime.recovery_start_us = now_us;
    runtime.recovery_end_us = now_us +
        static_cast<int64_t>(runtime.parameters.recovery_duration_ms) * 1'000;
    runtime.last_seen_us = now_us;
    update_recovery_display(runtime, now_us);
    ESP_LOGI(tag, "Mining session complete for %s: %lu resources; recovery %lu ms",
             active.uid.c_str(), static_cast<unsigned long>(runtime.committed_yields),
             static_cast<unsigned long>(runtime.parameters.recovery_duration_ms));
}

struct ResourceCounters {
    uint8_t *standard = nullptr;
    uint8_t *premium = nullptr;
};

ResourceCounters resource_counters(recon::WorldResources &resources) {
    switch (mine_resource_kind) {
        case recon::MineResourceKind::provisions:
            return {.standard = &resources.provisions};
        case recon::MineResourceKind::silver:
            return {.standard = &resources.silver, .premium = &resources.gold};
        case recon::MineResourceKind::stone:
            return {.standard = &resources.stone, .premium = &resources.cut_stone};
        case recon::MineResourceKind::lumber:
            return {.standard = &resources.lumber, .premium = &resources.hardwood};
    }
    return {};
}

enum class AwardResult { committed, full, io_error };

AwardResult award_resource(recon::RfidReader &reader, ActiveCard &active,
                           int64_t now_us, bool request_premium) {
    if (!read_active_card(reader, active, now_us, false)) return AwardResult::io_error;

    recon::WorldResources updated = active.world.resources;
    ResourceCounters counters = resource_counters(updated);
    uint8_t *selected = request_premium && counters.premium ? counters.premium : counters.standard;
    bool actual_premium = selected == counters.premium && counters.premium;
    if (!selected || *selected == UINT8_MAX) {
        uint8_t *alternate = actual_premium ? counters.standard : counters.premium;
        if (!alternate || *alternate == UINT8_MAX) return AwardResult::full;
        selected = alternate;
        actual_premium = selected == counters.premium;
    }
    ++*selected;

    recon::WorldResourceState committed{};
    if (!recon::world_resources_commit(reader, active.world, updated, committed))
        return AwardResult::io_error;

    active.world = committed;
    ++active.runtime->committed_yields;
    show_card_contents(active);
    ESP_LOGI(tag, "Mined 1 %s for %s (session total %lu)",
             resource_name(actual_premium), active.uid.c_str(),
             static_cast<unsigned long>(active.runtime->committed_yields));
    recon::sound_success();
    return AwardResult::committed;
}

void show_read_error() {
    recon::status_display_set_state("CHYBA CTENI");
    recon::status_display_set_detail("OPAKUJI CTENI KARTY");
    recon::status_display_set_progress(0);
    recon::status_display_set_session_remaining(-1);
}

void show_write_error() {
    recon::status_display_set_state("CHYBA ZAPISU");
    recon::status_display_set_detail("OPAKUJI ZAPIS NA KARTU");
    recon::status_display_set_progress(0);
    recon::status_display_set_session_remaining(-1);
}
}  // namespace

extern "C" void app_main() {
    init_settings();
    recon::RfidReader reader;
    reader.init();
    recon::status_display_init(recon::DisplayRole::mine, reader.version(), reader.healthy());
    recon::sound_effects_init();
    recon::status_display_set_mine_kind(mine_resource_kind);

    if (!reader.healthy()) {
        ESP_LOGE(tag, "MFRC522 is not responding (version 0x%02X)", reader.version());
        recon::status_display_set_state("CHYBA HW");
        recon::status_display_set_detail("MFRC522 NEODPOVIDA");
    } else {
        ESP_LOGI(tag, "Mine ready; MFRC522 version 0x%02X", reader.version());
        recon::status_display_set_state("READY");
        recon::status_display_set_detail("PRILOZTE KARTU HRACE");
    }

    ActiveCard active{};

    while (true) {
        const int64_t now_us = esp_timer_get_time();

        recon::MineResourceKind selected_kind{};
        if (recon::status_display_take_mine_kind_selection(selected_kind)) {
            mine_resource_kind = selected_kind;
            save_mine_kind(selected_kind);
            recon::status_display_set_mine_kind(selected_kind);
            recon::status_display_set_state("ULOZENO");
            recon::status_display_set_detail("TYP DOLU BYL ZMENEN");
            recon::sound_success();
            ESP_LOGI(tag, "Mine type changed to %u", static_cast<unsigned>(selected_kind));
        }

        if (active.runtime && active.readable &&
            !is_recovering(*active.runtime, now_us)) {
            active.runtime->used_session_us += now_us - active.last_active_us;
        }
        active.last_active_us = now_us;

        const recon::CardEvent event = reader.poll();
        if (event.type == recon::CardEventType::presented) {
            ESP_LOGI(tag, "Card presented: %s", event.uid.c_str());
            active = {.uid = event.uid, .last_active_us = now_us};
            recon::status_display_set_card(event.uid, true);
            if (read_active_card(reader, active, now_us, true)) {
                active.readable = true;
                if (active.runtime->recovery_end_us &&
                    !is_recovering(*active.runtime, now_us)) {
                    start_new_session(active, now_us);
                } else if (is_recovering(*active.runtime, now_us)) {
                    update_recovery_display(*active.runtime, now_us);
                } else {
                    schedule_tick(active, now_us);
                    recon::status_display_set_state("TEZBA");
                    update_session_remaining(*active.runtime);
                }
                recon::sound_card_presented();
            } else {
                ESP_LOGW(tag, "Rejected card %s: Gwenlian codec could not be read", event.uid.c_str());
                recon::status_display_set_state("KARTA ODMITNUTA");
                recon::status_display_clear_mine_contents();
                recon::status_display_set_detail("NEPLATNA KARTA GWENLIAN");
                recon::status_display_set_progress(0);
                recon::status_display_set_session_remaining(-1);
                recon::sound_failure();
            }
            active.next_refresh_us = now_us + card_refresh_us;
        } else if (event.type == recon::CardEventType::removed) {
            ESP_LOGI(tag, "Card removed: %s", event.uid.c_str());
            recon::status_display_set_card(event.uid, false);
            recon::status_display_set_state("READY");
            recon::status_display_clear_mine_contents();
            recon::status_display_set_detail("PRILOZTE KARTU HRACE");
            recon::status_display_set_progress(0);
            recon::status_display_set_session_remaining(-1);
            recon::sound_card_removed();
            active = {};
        }

        if (reader.card_present() && now_us >= active.next_refresh_us) {
            const bool was_readable = active.readable;
            if (read_active_card(reader, active, now_us, true)) {
                active.readable = true;
                active.last_active_us = now_us;
                if (!was_readable && active.runtime &&
                    !is_recovering(*active.runtime, now_us)) {
                    schedule_tick(active, now_us);
                    recon::status_display_set_state("TEZBA");
                }
            } else {
                active.readable = false;
                show_read_error();
            }
            active.next_refresh_us = now_us + card_refresh_us;
        }

        if (active.runtime && active.readable) {
            auto &runtime = *active.runtime;
            if (runtime.recovery_end_us) {
                if (is_recovering(runtime, now_us)) {
                    update_recovery_display(runtime, now_us);
                } else {
                    start_new_session(active, now_us);
                }
            } else {
                const int64_t session_duration_us =
                    static_cast<int64_t>(runtime.parameters.session_duration_ms) * 1'000;
                update_session_remaining(runtime);
                if (runtime.used_session_us >= session_duration_us) {
                    if (runtime.committed_yields == 0) {
                        const AwardResult result = award_resource(reader, active, now_us, false);
                        if (result == AwardResult::io_error) {
                            active.readable = false;
                            active.next_refresh_us = now_us + card_refresh_us;
                            show_write_error();
                            recon::sound_failure();
                        } else {
                            if (result == AwardResult::full)
                                recon::status_display_set_detail("KARTA JE PLNA");
                            enter_recovery(active, now_us);
                        }
                    } else if (runtime.committed_yields > 0) {
                        enter_recovery(active, now_us);
                    }
                } else if (now_us >= active.next_tick_us) {
                    const bool success = recon::mining_roll(esp_random(), runtime.parameters.success_per_10000);
                    if (success) {
                        const bool premium = mine_resource_kind != recon::MineResourceKind::provisions &&
                            recon::mining_roll(esp_random(), runtime.parameters.premium_per_10000);
                        const AwardResult result = award_resource(reader, active, now_us, premium);
                        if (result == AwardResult::io_error) {
                            active.readable = false;
                            active.next_refresh_us = now_us + card_refresh_us;
                            show_write_error();
                            recon::sound_failure();
                        } else if (result == AwardResult::full) {
                            recon::status_display_set_state("KARTA PLNA");
                            recon::status_display_set_detail("ODEBERTE KARTU");
                        }
                    }
                    if (active.readable) schedule_tick(active, now_us);
                } else {
                    const int64_t tick_duration = active.next_tick_us - active.tick_start_us;
                    const int progress = tick_duration > 0
                        ? static_cast<int>(100 * (now_us - active.tick_start_us) / tick_duration)
                        : 0;
                    recon::status_display_set_progress(progress);
                }
            }
        }

        recon::status_display_tick();
        vTaskDelay(pdMS_TO_TICKS(10));
    }
}
