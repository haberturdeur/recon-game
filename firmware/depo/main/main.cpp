#include <box_hardware/rfid_reader.hpp>
#include <box_hardware/sound_effects.hpp>
#include <box_hardware/status_display.hpp>
#include <box_hardware/world_resources.hpp>

#include <driver/uart.h>
#include <esp_log.h>
#include <esp_mac.h>
#include <esp_timer.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>

#include <array>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <string>

namespace {
constexpr const char *tag = "recon_depo";
constexpr int64_t hello_interval_us = 5'000'000;
constexpr int64_t host_timeout_us = 15'000'000;
constexpr int64_t retry_interval_us = 3'000'000;
constexpr int64_t commit_retry_us = 2'000'000;

struct PendingDeposit {
    bool active = false;
    bool acknowledged = false;
    std::string request_id;
    std::string card_uid;
    uint8_t player_numeric_id = 0;
    recon::WorldResourceState source{};
    recon::WorldResources deposited{};
    int64_t next_action_us = 0;
};

struct SerialInput {
    std::array<char, 384> line{};
    size_t size = 0;
};

std::string depo_id;
PendingDeposit pending{};
SerialInput serial_input{};
bool host_online = false;
int64_t last_host_message_us = 0;
int64_t next_hello_us = 0;

std::array<uint8_t, 7> resource_values(const recon::WorldResources &resources) {
    return {resources.provisions, resources.silver, resources.gold, resources.stone,
            resources.cut_stone, resources.lumber, resources.hardwood};
}

bool resources_empty(const recon::WorldResources &resources) {
    for (uint8_t value : resource_values(resources)) if (value) return false;
    return true;
}

unsigned resource_total(const recon::WorldResources &resources) {
    unsigned total = 0;
    for (uint8_t value : resource_values(resources)) total += value;
    return total;
}

std::string make_depo_id() {
    uint8_t mac[6]{};
    ESP_ERROR_CHECK(esp_read_mac(mac, ESP_MAC_WIFI_STA));
    char value[32];
    snprintf(value, sizeof(value), "depo_%02x%02x%02x%02x%02x%02x",
             mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
    return value;
}

std::string make_request_id(const std::string &uid, const recon::WorldResourceState &world) {
    const auto values = resource_values(world.resources);
    char value[96];
    snprintf(value, sizeof(value), "%s_r%02X_%02X%02X%02X%02X%02X%02X%02X",
             uid.c_str(), world.revision, values[0], values[1], values[2], values[3],
             values[4], values[5], values[6]);
    return value;
}

void protocol_send(const char *format, ...) {
    std::fputs("RECON/1 ", stdout);
    va_list args;
    va_start(args, format);
    std::vfprintf(stdout, format, args);
    va_end(args);
    std::fputc('\n', stdout);
    std::fflush(stdout);
}

void send_hello() {
    protocol_send("HELLO %s", depo_id.c_str());
}

void send_pending() {
    const auto values = resource_values(pending.deposited);
    protocol_send("DEPOSIT %s %s %s %u %u %u %u %u %u %u %u %u",
                  depo_id.c_str(), pending.request_id.c_str(), pending.card_uid.c_str(),
                  static_cast<unsigned>(pending.player_numeric_id),
                  static_cast<unsigned>(pending.source.revision),
                  static_cast<unsigned>(values[0]), static_cast<unsigned>(values[1]),
                  static_cast<unsigned>(values[2]), static_cast<unsigned>(values[3]),
                  static_cast<unsigned>(values[4]), static_cast<unsigned>(values[5]),
                  static_cast<unsigned>(values[6]));
    pending.next_action_us = esp_timer_get_time() + retry_interval_us;
    recon::status_display_set_state("ODESILAM");
    recon::status_display_set_detail("CEKAM NA SERVER");
    recon::status_display_set_progress(55);
}

void handle_protocol_line(const char *line) {
    const char *payload = std::strstr(line, "RECON/1 ");
    if (!payload) return;
    payload += 8;

    char command[16]{};
    char first[128]{};
    if (std::sscanf(payload, "%15s %127s", command, first) < 2) return;
    const int64_t now_us = esp_timer_get_time();

    if (!std::strcmp(command, "READY") && depo_id == first) {
        unsigned sequence = 0;
        unsigned rgb = 0;
        char team_id[64]{};
        char color[16]{};
        if (std::sscanf(payload, "%15s %127s %u %63s %15s", command, first,
                        &sequence, team_id, color) != 5 ||
            std::strlen(color) != 6 || std::sscanf(color, "%06x", &rgb) != 1) {
            ESP_LOGW(tag, "USB hub READY response has no valid team color");
            return;
        }
        host_online = true;
        last_host_message_us = now_us;
        recon::status_display_set_team(team_id, rgb);
        ESP_LOGI(tag, "Organizer USB hub connected: team=%s color=#%06x sequence=%u",
                 team_id, rgb, sequence);
        if (!pending.active) {
            recon::status_display_set_state("READY");
            recon::status_display_set_detail("USB HUB PRIPOJEN");
        }
        return;
    }
    if (!pending.active || pending.request_id != first) return;
    last_host_message_us = now_us;
    host_online = true;
    if (!std::strcmp(command, "ACK")) {
        pending.acknowledged = true;
        pending.next_action_us = now_us;
        recon::status_display_set_state("POTVRZENO");
        recon::status_display_set_detail("UKLADAM KARTU");
        recon::status_display_set_progress(80);
    } else if (!std::strcmp(command, "ERROR")) {
        pending.next_action_us = now_us + retry_interval_us;
        recon::status_display_set_state("CHYBA SERVERU");
        recon::status_display_set_detail("OPAKUJI PRENOS");
        recon::status_display_set_progress(0);
        recon::sound_failure();
    }
}

void poll_serial_input() {
    uint8_t bytes[96];
    const int count = uart_read_bytes(UART_NUM_0, bytes, sizeof(bytes), 0);
    for (int index = 0; index < count; ++index) {
        const char value = static_cast<char>(bytes[index]);
        if (value == '\n') {
            serial_input.line[serial_input.size] = '\0';
            handle_protocol_line(serial_input.line.data());
            serial_input.size = 0;
        } else if (value != '\r') {
            if (serial_input.size + 1 < serial_input.line.size())
                serial_input.line[serial_input.size++] = value;
            else
                serial_input.size = 0;
        }
    }
}

bool subtract_deposit(recon::WorldResources &current, const recon::WorldResources &deposited) {
    auto values = resource_values(current);
    const auto remove = resource_values(deposited);
    for (size_t index = 0; index < values.size(); ++index)
        if (values[index] < remove[index]) return false;
    current.provisions -= deposited.provisions;
    current.silver -= deposited.silver;
    current.gold -= deposited.gold;
    current.stone -= deposited.stone;
    current.cut_stone -= deposited.cut_stone;
    current.lumber -= deposited.lumber;
    current.hardwood -= deposited.hardwood;
    return true;
}

bool commit_acknowledged_deposit(recon::RfidReader &reader) {
    if (!reader.card_present() || reader.card_uid() != pending.card_uid) return false;

    recon::GwenlianCardState card{};
    recon::WorldResourceState world{};
    if (!recon::gwenlian_card_read(reader, card) ||
        !recon::world_resources_read(reader, world)) return false;

    recon::WorldResources remaining = world.resources;
    if (!subtract_deposit(remaining, pending.deposited)) {
        recon::status_display_set_state("KONFLIKT KARTY");
        recon::status_display_set_detail("OBSAH KARTY SE ZMENIL");
        recon::sound_failure();
        pending.next_action_us = esp_timer_get_time() + commit_retry_us;
        return false;
    }

    recon::WorldResourceState committed{};
    if (!recon::world_resources_commit(reader, world, remaining, committed)) {
        recon::status_display_set_state("CHYBA ZAPISU");
        recon::status_display_set_detail("NEODEBIREJTE KARTU");
        recon::sound_failure();
        pending.next_action_us = esp_timer_get_time() + commit_retry_us;
        return false;
    }

    protocol_send("COMMITTED %s", pending.request_id.c_str());
    ESP_LOGI(tag, "Deposit %s committed to card; world revision %u -> %u",
             pending.request_id.c_str(), world.revision, committed.revision);
    pending = {};
    recon::status_display_set_state("ULOZENO");
    recon::status_display_set_detail("ODEBERTE KARTU");
    recon::status_display_set_progress(100);
    recon::sound_success();
    return true;
}

bool read_deposit_card(recon::RfidReader &reader, const std::string &uid,
                       recon::GwenlianCardState &card,
                       recon::WorldResourceState &world) {
    if (!recon::gwenlian_card_read(reader, card) ||
        !recon::world_resources_read(reader, world)) return false;
    ESP_LOGI(tag, "Deposit card %s: player=%u world=%u total=%u", uid.c_str(),
             card.player_numeric_id, world.revision, resource_total(world.resources));
    return true;
}

void begin_deposit(const std::string &uid, const recon::GwenlianCardState &card,
                   const recon::WorldResourceState &world, int64_t now_us) {
    pending = {
        .active = true,
        .request_id = make_request_id(uid, world),
        .card_uid = uid,
        .player_numeric_id = card.player_numeric_id,
        .source = world,
        .deposited = world.resources,
        .next_action_us = now_us,
    };
    char detail[32];
    snprintf(detail, sizeof(detail), "NAKLAD %u JEDNOTEK", resource_total(world.resources));
    recon::status_display_set_state("KARTA NACTENA");
    recon::status_display_set_detail(detail);
    recon::status_display_set_progress(25);
    recon::sound_card_presented();
}

void init_usb_serial() {
    std::setvbuf(stdout, nullptr, _IONBF, 0);
    uart_config_t config{};
    config.baud_rate = 115200;
    config.data_bits = UART_DATA_8_BITS;
    config.parity = UART_PARITY_DISABLE;
    config.stop_bits = UART_STOP_BITS_1;
    config.flow_ctrl = UART_HW_FLOWCTRL_DISABLE;
    config.source_clk = UART_SCLK_DEFAULT;
    ESP_ERROR_CHECK(uart_param_config(UART_NUM_0, &config));
    const esp_err_t installed = uart_driver_install(UART_NUM_0, 1024, 0, 0, nullptr, 0);
    ESP_ERROR_CHECK(installed == ESP_OK || installed == ESP_ERR_INVALID_STATE ? ESP_OK : installed);
}
}  // namespace

extern "C" void app_main() {
    recon::RfidReader reader;
    reader.init();
    recon::status_display_init(recon::DisplayRole::depo, reader.version(), reader.healthy());
    recon::sound_effects_init();
    init_usb_serial();
    depo_id = make_depo_id();
    ESP_LOGI(tag, "Depo ID: %s", depo_id.c_str());

    if (!reader.healthy()) {
        ESP_LOGE(tag, "MFRC522 is not responding (version 0x%02X)", reader.version());
        recon::status_display_set_state("CHYBA HW");
        recon::status_display_set_detail("MFRC522 NEODPOVIDA");
    } else {
        ESP_LOGI(tag, "Depo ready; MFRC522 version 0x%02X", reader.version());
        recon::status_display_set_state("READY");
        recon::status_display_set_detail("CEKAM NA USB HUB");
    }

    while (true) {
        const int64_t now_us = esp_timer_get_time();
        poll_serial_input();

        if (host_online && now_us - last_host_message_us > host_timeout_us) {
            host_online = false;
            if (!pending.active) {
                recon::status_display_set_state("READY");
                recon::status_display_set_detail("CEKAM NA USB HUB");
            }
        }
        if (now_us >= next_hello_us) {
            send_hello();
            next_hello_us = now_us + hello_interval_us;
        }

        const recon::CardEvent event = reader.poll();
        if (event.type == recon::CardEventType::presented) {
            ESP_LOGI(tag, "Card presented: %s", event.uid.c_str());
            recon::status_display_set_card(event.uid, true);
            if (pending.active) {
                if (pending.card_uid == event.uid) {
                    pending.next_action_us = now_us;
                    recon::status_display_set_state(pending.acknowledged ? "POTVRZENO" : "CEKA NA SERVER");
                    recon::status_display_set_detail(pending.acknowledged ? "UKLADAM KARTU" : "OBNOVUJI PRENOS");
                } else {
                    recon::status_display_set_state("JINA KARTA");
                    recon::status_display_set_detail("VRATTE PUVODNI KARTU");
                    recon::sound_failure();
                }
            } else {
                recon::GwenlianCardState card{};
                recon::WorldResourceState world{};
                if (!read_deposit_card(reader, event.uid, card, world)) {
                    recon::status_display_set_state("KARTA ODMITNUTA");
                    recon::status_display_set_detail("NEPLATNA KARTA GWENLIAN");
                    recon::status_display_set_progress(0);
                    recon::sound_failure();
                } else if (resources_empty(world.resources)) {
                    recon::status_display_set_state("KARTA PRAZDNA");
                    recon::status_display_set_detail("ZADNE SUROVINY");
                    recon::status_display_set_progress(0);
                    recon::sound_card_presented();
                } else {
                    begin_deposit(event.uid, card, world, now_us);
                }
            }
        } else if (event.type == recon::CardEventType::removed) {
            ESP_LOGI(tag, "Card removed: %s", event.uid.c_str());
            recon::status_display_set_card(event.uid, false);
            recon::status_display_set_state("READY");
            recon::status_display_set_detail(pending.active ? "VRATTE KARTU K DOKONCENI" :
                                              host_online ? "USB HUB PRIPOJEN" : "CEKAM NA USB HUB");
            recon::status_display_set_progress(0);
            recon::sound_card_removed();
        }

        if (pending.active && pending.acknowledged && now_us >= pending.next_action_us) {
            commit_acknowledged_deposit(reader);
        } else if (pending.active && !pending.acknowledged && host_online &&
                   reader.card_present() && reader.card_uid() == pending.card_uid &&
                   now_us >= pending.next_action_us) {
            send_pending();
        }

        recon::status_display_tick();
        vTaskDelay(pdMS_TO_TICKS(10));
    }
}
