#include <box_hardware/enchantment_rules.hpp>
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
#include <string>

namespace {
constexpr const char *tag = "recon_enchanter";
constexpr const char *nvs_namespace = "recon_enchant";

struct UpgradeJournal {
    bool active = false;
    std::string uid;
    uint16_t core_revision = 0;
    uint8_t world_revision = 0;
    uint8_t stat_index = 0;
    uint8_t original_level = 0;
    uint8_t original_resource = 0;
    uint8_t cost = 0;
};

struct ActiveCard {
    std::string uid;
    recon::GwenlianCardState card{};
    recon::WorldResourceState world{};
    bool readable = false;
};

nvs_handle_t journal_handle = 0;
UpgradeJournal journal{};
ActiveCard active{};

std::string nvs_string(const char *key) {
    size_t size = 0;
    if (nvs_get_str(journal_handle, key, nullptr, &size) != ESP_OK || size < 1) return {};
    std::string value(size, '\0');
    if (nvs_get_str(journal_handle, key, value.data(), &size) != ESP_OK) return {};
    value.resize(size - 1);
    return value;
}

void save_journal() {
    ESP_ERROR_CHECK(nvs_set_u8(journal_handle, "active", journal.active ? 1 : 0));
    ESP_ERROR_CHECK(nvs_set_str(journal_handle, "uid", journal.uid.c_str()));
    ESP_ERROR_CHECK(nvs_set_u16(journal_handle, "core_rev", journal.core_revision));
    ESP_ERROR_CHECK(nvs_set_u8(journal_handle, "world_rev", journal.world_revision));
    ESP_ERROR_CHECK(nvs_set_u8(journal_handle, "stat", journal.stat_index));
    ESP_ERROR_CHECK(nvs_set_u8(journal_handle, "level", journal.original_level));
    ESP_ERROR_CHECK(nvs_set_u8(journal_handle, "resource", journal.original_resource));
    ESP_ERROR_CHECK(nvs_set_u8(journal_handle, "cost", journal.cost));
    ESP_ERROR_CHECK(nvs_commit(journal_handle));
}

void init_journal() {
    // Upgrade journals are economic state. Never erase them automatically when
    // NVS needs migration or repair; fail closed so an operator can recover it.
    ESP_ERROR_CHECK(nvs_flash_init());
    ESP_ERROR_CHECK(nvs_open(nvs_namespace, NVS_READWRITE, &journal_handle));
    uint8_t stored_active = 0;
    nvs_get_u8(journal_handle, "active", &stored_active);
    journal.active = stored_active == 1;
    journal.uid = nvs_string("uid");
    nvs_get_u16(journal_handle, "core_rev", &journal.core_revision);
    nvs_get_u8(journal_handle, "world_rev", &journal.world_revision);
    nvs_get_u8(journal_handle, "stat", &journal.stat_index);
    nvs_get_u8(journal_handle, "level", &journal.original_level);
    nvs_get_u8(journal_handle, "resource", &journal.original_resource);
    nvs_get_u8(journal_handle, "cost", &journal.cost);
    if (journal.active && (journal.stat_index >= 4 || journal.uid.empty() ||
                           journal.original_level == UINT8_MAX ||
                           journal.original_resource < journal.cost)) {
        journal = {};
        save_journal();
    } else if (!journal.active) {
        journal = {};
    }
}

std::array<uint8_t, 4> stats(const recon::GwenlianCardState &card) {
    return {card.state_slots[0], card.state_slots[1], card.state_slots[2], card.state_slots[3]};
}

std::array<uint8_t, 4> resources(const recon::WorldResourceState &world) {
    return {world.resources.provisions, world.resources.silver,
            world.resources.hide, world.resources.lumber};
}

void set_resource(recon::WorldResources &resources, size_t index, uint8_t value) {
    switch (index) {
        case 0: resources.provisions = value; break;
        case 1: resources.silver = value; break;
        case 2: resources.hide = value; break;
        case 3: resources.lumber = value; break;
    }
}

bool read_card(recon::RfidReader &reader, ActiveCard &card) {
    return recon::gwenlian_card_read(reader, card.card, card.uid) &&
           recon::world_resources_read(reader, card.world, card.uid);
}

void show_card(const ActiveCard &card) {
    const auto values = resources(card.world);
    recon::status_display_set_enchantment_contents(
        recon::enchantment_offers(stats(card.card), values), values);
    recon::status_display_set_state("VYBERTE STAT");
    recon::status_display_set_detail("DOSTUPNA VYLEPSENI JSOU ZVYRAZNENA");
}

bool payment_matches(const ActiveCard &card, bool paid) {
    const auto values = resources(card.world);
    const uint8_t expected_revision = static_cast<uint8_t>(journal.world_revision + (paid ? 1 : 0));
    const uint8_t expected_resource = static_cast<uint8_t>(journal.original_resource - (paid ? journal.cost : 0));
    return card.world.revision == expected_revision &&
           values[journal.stat_index] == expected_resource;
}

bool upgrade_matches(const ActiveCard &card, bool upgraded) {
    const uint16_t expected_revision = static_cast<uint16_t>(journal.core_revision + (upgraded ? 1 : 0));
    const uint8_t expected_level = static_cast<uint8_t>(journal.original_level + (upgraded ? 1 : 0));
    return card.card.revision == expected_revision &&
           card.card.state_slots[journal.stat_index] == expected_level;
}

bool finish_upgrade(recon::RfidReader &reader, ActiveCard &card) {
    if (!journal.active || journal.uid != card.uid || journal.stat_index >= 4 ||
        journal.original_level == UINT8_MAX || journal.original_resource < journal.cost) return false;

    if (payment_matches(card, false)) {
        recon::WorldResources remaining = card.world.resources;
        set_resource(remaining, journal.stat_index,
                     static_cast<uint8_t>(journal.original_resource - journal.cost));
        recon::WorldResourceState committed{};
        if (!recon::world_resources_commit(reader, card.world, remaining, committed, journal.uid)) return false;
        card.world = committed;
    } else if (!payment_matches(card, true)) {
        return false;
    }

    if (upgrade_matches(card, false)) {
        auto slots = card.card.state_slots;
        ++slots[journal.stat_index];
        recon::GwenlianCardState committed{};
        if (!recon::gwenlian_card_commit(reader, card.card, slots, committed, journal.uid)) return false;
        card.card = committed;
    } else if (!upgrade_matches(card, true)) {
        return false;
    }

    const uint8_t upgraded_stat = journal.stat_index;
    journal = {};
    save_journal();
    show_card(card);
    recon::status_display_set_state("VYLEPSENO");
    static constexpr const char *names[] = {"SILA", "INTELIGENCE", "OBRATNOST", "STASTI"};
    recon::status_display_set_detail(names[upgraded_stat]);
    recon::sound_success();
    ESP_LOGI(tag, "Card %s upgraded stat %u", card.uid.c_str(), upgraded_stat);
    return true;
}

void begin_upgrade(recon::RfidReader &reader, recon::EnchantmentKind kind) {
    if (!active.readable || !reader.card_present() || journal.active) return;
    ActiveCard fresh{.uid = active.uid};
    if (!read_card(reader, fresh)) {
        recon::status_display_set_state("CHYBA CTENI");
        recon::sound_failure();
        return;
    }
    const auto values = resources(fresh.world);
    const auto offers = recon::enchantment_offers(stats(fresh.card), values);
    const size_t index = static_cast<size_t>(kind);
    if (index >= offers.size() || !offers[index].affordable) {
        show_card(fresh);
        recon::status_display_set_state("NELZE VYLEPSIT");
        recon::sound_failure();
        active = fresh;
        active.readable = true;
        return;
    }

    journal = {
        .active = true,
        .uid = fresh.uid,
        .core_revision = fresh.card.revision,
        .world_revision = fresh.world.revision,
        .stat_index = static_cast<uint8_t>(index),
        .original_level = offers[index].current_level,
        .original_resource = values[index],
        .cost = offers[index].cost,
    };
    save_journal();
    recon::status_display_set_state("VYLEPSUJI");
    recon::status_display_set_detail("NEODEBIREJTE KARTU");
    if (!finish_upgrade(reader, fresh)) {
        recon::status_display_set_state("CHYBA ZAPISU");
        recon::status_display_set_detail("VRATTE STEJNOU KARTU");
        recon::status_display_clear_enchantment_contents();
        recon::sound_failure();
    }
    active = fresh;
    active.readable = true;
}

void handle_presented(recon::RfidReader &reader, const std::string &uid) {
    active = {.uid = uid};
    recon::status_display_set_card(uid, true);
    if (!read_card(reader, active)) {
        recon::status_display_set_state("KARTA ODMITNUTA");
        recon::status_display_set_detail("NEPLATNA KARTA GWENLIAN");
        recon::status_display_clear_enchantment_contents();
        recon::sound_failure();
        return;
    }
    active.readable = true;
    if (journal.active) {
        if (journal.uid != uid) {
            recon::status_display_set_state("JINA KARTA");
            recon::status_display_set_detail("VRATTE PUVODNI KARTU");
            recon::status_display_clear_enchantment_contents();
            recon::sound_failure();
            return;
        }
        if (!finish_upgrade(reader, active)) {
            recon::status_display_set_state("CHYBA OBNOVY");
            recon::status_display_set_detail("PONECHTE KARTU A ZKUSTE ZNOVU");
            recon::status_display_clear_enchantment_contents();
            recon::sound_failure();
            return;
        }
    } else {
        show_card(active);
        recon::sound_card_presented();
    }
}
}  // namespace

extern "C" void app_main() {
    init_journal();
    recon::RfidReader reader;
    reader.init();
    recon::status_display_init(recon::DisplayRole::enchanter, reader.version(), reader.healthy());
    recon::sound_effects_init();
    recon::status_display_set_state(reader.healthy() ? "PRIPRAVENO" : "CHYBA HW");
    recon::status_display_set_detail(journal.active ? "VRATTE ROZPRACOVANOU KARTU"
        : reader.healthy() ? "PRILOZTE KARTU HRACE" : "MFRC522 NEODPOVIDA");

    while (true) {
        recon::EnchantmentKind selected{};
        if (recon::status_display_take_enchantment_selection(selected)) begin_upgrade(reader, selected);

        const recon::CardEvent event = reader.poll();
        if (event.type == recon::CardEventType::presented) {
            handle_presented(reader, event.uid);
        } else if (event.type == recon::CardEventType::removed) {
            active = {};
            recon::status_display_set_card(event.uid, false);
            recon::status_display_clear_enchantment_contents();
            recon::status_display_set_state(journal.active ? "CEKAM NA KARTU" : "PRIPRAVENO");
            recon::status_display_set_detail(journal.active ? "VRATTE ROZPRACOVANOU KARTU"
                                                            : "PRILOZTE KARTU HRACE");
            recon::sound_card_removed();
        }

        recon::status_display_tick();
        vTaskDelay(pdMS_TO_TICKS(10));
    }
}
