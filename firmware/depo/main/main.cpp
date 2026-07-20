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
#include <nvs.h>
#include <nvs_flash.h>

#include <algorithm>
#include <array>
#include <cstdarg>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <limits>
#include <string>

namespace {
constexpr const char *tag = "recon_depo";
constexpr const char *nvs_namespace = "recon_chest";
constexpr int64_t hello_interval_us = 2'000'000;

struct ChestState {
    uint32_t revision = 0;
    std::array<uint32_t, 4> resources{};
    std::array<std::string, 8> server_withdrawals{};
    uint8_t server_withdrawal_cursor = 0;
    std::string pending_card_signature;
    std::string pending_card_after_signature;
    uint8_t pending_card_operation = 0;  // 1 deposit, 2 withdrawal
    std::array<uint8_t, 4> pending_card_transfer{};
};

struct SerialInput {
    std::array<char, 4096> line{};
    size_t size = 0;
};

std::string depo_id;
ChestState chest{};
SerialInput serial_input{};
nvs_handle_t chest_handle = 0;
int64_t next_hello_us = 0;
std::string active_notification_id;
std::string last_notification_id;
int64_t notification_end_us = 0;

std::array<uint8_t, 4> resource_values(const recon::WorldResources &resources) {
    return {resources.provisions, resources.silver, resources.hide, resources.lumber};
}

recon::WorldResources world_resources(const std::array<uint8_t, 4> &values) {
    return {.provisions = values[0], .silver = values[1], .hide = values[2], .lumber = values[3]};
}

bool resources_empty(const recon::WorldResources &resources) {
    for (uint8_t value : resource_values(resources)) if (value) return false;
    return true;
}

unsigned resource_total(const std::array<uint8_t, 4> &resources) {
    unsigned total = 0;
    for (uint8_t value : resources) total += value;
    return total;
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

std::string nvs_string(const char *key) {
    size_t size = 0;
    if (nvs_get_str(chest_handle, key, nullptr, &size) != ESP_OK || size < 1) return {};
    std::string value(size, '\0');
    if (nvs_get_str(chest_handle, key, value.data(), &size) != ESP_OK) return {};
    value.resize(size - 1);
    return value;
}

void save_chest() {
    ESP_ERROR_CHECK(nvs_set_u32(chest_handle, "revision", chest.revision));
    static constexpr const char *resource_keys[] = {"provisions", "silver", "hide", "lumber"};
    static constexpr const char *transfer_keys[] = {"transfer_p", "transfer_s", "transfer_h", "transfer_l"};
    for (size_t index = 0; index < chest.resources.size(); ++index) {
        ESP_ERROR_CHECK(nvs_set_u32(chest_handle, resource_keys[index], chest.resources[index]));
        ESP_ERROR_CHECK(nvs_set_u8(chest_handle, transfer_keys[index], chest.pending_card_transfer[index]));
    }
    ESP_ERROR_CHECK(nvs_set_u8(chest_handle, "server_cursor", chest.server_withdrawal_cursor));
    for (size_t index = 0; index < chest.server_withdrawals.size(); ++index) {
        char key[12];
        snprintf(key, sizeof(key), "server_%u", static_cast<unsigned>(index));
        ESP_ERROR_CHECK(nvs_set_str(chest_handle, key, chest.server_withdrawals[index].c_str()));
    }
    ESP_ERROR_CHECK(nvs_set_str(chest_handle, "card_sig", chest.pending_card_signature.c_str()));
    ESP_ERROR_CHECK(nvs_set_str(chest_handle, "card_after", chest.pending_card_after_signature.c_str()));
    ESP_ERROR_CHECK(nvs_set_u8(chest_handle, "card_op", chest.pending_card_operation));
    ESP_ERROR_CHECK(nvs_commit(chest_handle));
}

void init_chest() {
    // The chest is authoritative economic state. Never erase it automatically
    // when NVS needs migration or repair; fail closed instead.
    ESP_ERROR_CHECK(nvs_flash_init());
    ESP_ERROR_CHECK(nvs_open(nvs_namespace, NVS_READWRITE, &chest_handle));
    nvs_get_u32(chest_handle, "revision", &chest.revision);
    static constexpr const char *resource_keys[] = {"provisions", "silver", "hide", "lumber"};
    static constexpr const char *transfer_keys[] = {"transfer_p", "transfer_s", "transfer_h", "transfer_l"};
    for (size_t index = 0; index < chest.resources.size(); ++index) {
        nvs_get_u32(chest_handle, resource_keys[index], &chest.resources[index]);
        nvs_get_u8(chest_handle, transfer_keys[index], &chest.pending_card_transfer[index]);
    }
    nvs_get_u8(chest_handle, "server_cursor", &chest.server_withdrawal_cursor);
    chest.server_withdrawal_cursor %= chest.server_withdrawals.size();
    for (size_t index = 0; index < chest.server_withdrawals.size(); ++index) {
        char key[12];
        snprintf(key, sizeof(key), "server_%u", static_cast<unsigned>(index));
        chest.server_withdrawals[index] = nvs_string(key);
    }
    // Import the single retry ID used by the previous firmware revision.
    if (chest.server_withdrawals[0].empty()) chest.server_withdrawals[0] = nvs_string("server_id");
    chest.pending_card_signature = nvs_string("card_sig");
    chest.pending_card_after_signature = nvs_string("card_after");
    nvs_get_u8(chest_handle, "card_op", &chest.pending_card_operation);
    ESP_ERROR_CHECK(chest.pending_card_operation <= 2 &&
                    (chest.pending_card_operation == 0 || !chest.pending_card_signature.empty())
                        ? ESP_OK : ESP_ERR_INVALID_STATE);
}

std::string make_depo_id() {
    uint8_t mac[6]{};
    ESP_ERROR_CHECK(esp_read_mac(mac, ESP_MAC_WIFI_STA));
    char value[32];
    snprintf(value, sizeof(value), "depo_%02x%02x%02x%02x%02x%02x",
             mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
    return value;
}

std::string card_signature(const std::string &uid, const recon::WorldResourceState &world) {
    const auto values = resource_values(world.resources);
    char value[96];
    snprintf(value, sizeof(value), "%s_r%02X_%02X%02X%02X%02X", uid.c_str(), world.revision,
             values[0], values[1], values[2], values[3]);
    return value;
}

void send_hello() {
    protocol_send("HELLO %s %lu %lu %lu %lu %lu", depo_id.c_str(),
                  static_cast<unsigned long>(chest.revision),
                  static_cast<unsigned long>(chest.resources[0]),
                  static_cast<unsigned long>(chest.resources[1]),
                  static_cast<unsigned long>(chest.resources[2]),
                  static_cast<unsigned long>(chest.resources[3]));
}

void send_adjusted() {
    protocol_send("ADJUSTED %lu %lu %lu %lu %lu",
                  static_cast<unsigned long>(chest.revision),
                  static_cast<unsigned long>(chest.resources[0]),
                  static_cast<unsigned long>(chest.resources[1]),
                  static_cast<unsigned long>(chest.resources[2]),
                  static_cast<unsigned long>(chest.resources[3]));
}

void send_withdrawn(const char *withdrawal_id) {
    protocol_send("WITHDRAWN %s %lu %lu %lu %lu %lu", withdrawal_id,
                  static_cast<unsigned long>(chest.revision),
                  static_cast<unsigned long>(chest.resources[0]),
                  static_cast<unsigned long>(chest.resources[1]),
                  static_cast<unsigned long>(chest.resources[2]),
                  static_cast<unsigned long>(chest.resources[3]));
}

void apply_server_withdrawal(const char *withdrawal_id, const std::array<uint32_t, 4> &amounts) {
    if (std::find(chest.server_withdrawals.begin(), chest.server_withdrawals.end(),
                  withdrawal_id) != chest.server_withdrawals.end()) {
        send_withdrawn(withdrawal_id);
        return;
    }
    for (size_t index = 0; index < amounts.size(); ++index) {
        if (chest.resources[index] < amounts[index]) {
            ESP_LOGW(tag, "Withdrawal %s exceeds chest balance", withdrawal_id);
            protocol_send("WITHDRAW_ERROR %s", withdrawal_id);
            return;
        }
    }
    for (size_t index = 0; index < amounts.size(); ++index) chest.resources[index] -= amounts[index];
    ++chest.revision;
    chest.server_withdrawals[chest.server_withdrawal_cursor] = withdrawal_id;
    chest.server_withdrawal_cursor =
        (chest.server_withdrawal_cursor + 1) % chest.server_withdrawals.size();
    save_chest();
    recon::status_display_set_depo_storage(chest.resources);
    send_withdrawn(withdrawal_id);
    recon::status_display_set_state("VYDEJ SERVERU");
    recon::status_display_set_detail("SUROVINY ODECTENY");
    recon::sound_success();
}

int hex_digit(char value) {
    if (value >= '0' && value <= '9') return value - '0';
    if (value >= 'a' && value <= 'f') return value - 'a' + 10;
    if (value >= 'A' && value <= 'F') return value - 'A' + 10;
    return -1;
}

std::string decode_component(const char *begin, const char *end) {
    std::string decoded;
    decoded.reserve(static_cast<size_t>(end - begin));
    for (const char *cursor = begin; cursor < end; ++cursor) {
        if (*cursor == '%' && cursor + 2 < end) {
            const int high = hex_digit(cursor[1]);
            const int low = hex_digit(cursor[2]);
            if (high >= 0 && low >= 0) {
                decoded.push_back(static_cast<char>((high << 4) | low));
                cursor += 2;
                continue;
            }
        }
        decoded.push_back(*cursor);
    }
    return decoded;
}

void handle_protocol_line(const char *line) {
    const char *payload = std::strstr(line, "RECON/1 ");
    if (!payload) return;
    payload += 8;
    char command[20]{};
    char first[128]{};
    if (std::sscanf(payload, "%19s %127s", command, first) < 2) return;

    if (!std::strcmp(command, "READY") && depo_id == first) {
        unsigned sequence = 0;
        unsigned rgb = 0;
        char team_id[64]{};
        char color[16]{};
        if (std::sscanf(payload, "%19s %127s %u %63s %15s", command, first,
                        &sequence, team_id, color) == 5 && std::strlen(color) == 6 &&
            std::sscanf(color, "%06x", &rgb) == 1) {
            recon::status_display_set_team(team_id, rgb);
        }
        return;
    }
    if (!std::strcmp(command, "WITHDRAW")) {
        std::array<unsigned long, 4> parsed{};
        if (std::sscanf(payload, "%19s %127s %lu %lu %lu %lu", command, first,
                        &parsed[0], &parsed[1], &parsed[2], &parsed[3]) != 6) return;
        std::array<uint32_t, 4> amounts{};
        for (size_t index = 0; index < amounts.size(); ++index) {
            if (parsed[index] > std::numeric_limits<uint32_t>::max()) return;
            amounts[index] = static_cast<uint32_t>(parsed[index]);
        }
        apply_server_withdrawal(first, amounts);
        return;
    }
    if (!std::strcmp(command, "ADJUST")) {
        std::array<long, 4> deltas{};
        if (std::sscanf(payload, "%19s %ld %ld %ld %ld", command,
                        &deltas[0], &deltas[1], &deltas[2], &deltas[3]) != 5) return;
        if (chest.pending_card_operation != 0) {
            protocol_send("ADJUST_ERROR BUSY");
            return;
        }
        std::array<uint32_t, 4> adjusted{};
        for (size_t index = 0; index < adjusted.size(); ++index) {
            const int64_t value = static_cast<int64_t>(chest.resources[index]) + deltas[index];
            if (value < 0 || value > std::numeric_limits<uint32_t>::max()) {
                protocol_send("ADJUST_ERROR RANGE");
                return;
            }
            adjusted[index] = static_cast<uint32_t>(value);
        }
        chest.resources = adjusted;
        ++chest.revision;
        save_chest();
        recon::status_display_set_depo_storage(chest.resources);
        send_adjusted();
        return;
    }
    if (!std::strcmp(command, "NOTICE")) {
        const char *id_start = std::strchr(payload, ' ');
        if (!id_start) return;
        ++id_start;
        const char *title_start = std::strchr(id_start, ' ');
        if (!title_start) return;
        ++title_start;
        const char *body_start = std::strchr(title_start, ' ');
        if (!body_start) return;
        const std::string title = decode_component(title_start, body_start);
        ++body_start;
        const std::string body = decode_component(body_start, payload + std::strlen(payload));
        if (title.empty() || body.empty()) return;
        if (last_notification_id == first) {
            protocol_send("NOTICE_ACK %s", first);
            return;
        }
        if (!active_notification_id.empty()) return;
        active_notification_id = first;
        const uint32_t duration_ms = recon::status_display_show_notification(title.c_str(), body.c_str());
        notification_end_us = esp_timer_get_time() + static_cast<int64_t>(duration_ms) * 1'000;
        // The alert is queued only after the popup has actually been accepted for display.
        recon::sound_success();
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

bool commit_card(recon::RfidReader &reader, const std::string &uid,
                 const recon::WorldResourceState &world,
                 const std::array<uint8_t, 4> &values) {
    recon::WorldResourceState committed{};
    return recon::world_resources_commit(
        reader, world, world_resources(values), committed, uid);
}

void clear_card_journal() {
    chest.pending_card_operation = 0;
    chest.pending_card_signature.clear();
    chest.pending_card_after_signature.clear();
    chest.pending_card_transfer = {};
    save_chest();
}

void finish_card_operation() {
    const uint8_t operation = chest.pending_card_operation;
    const auto transfer = chest.pending_card_transfer;
    clear_card_journal();
    protocol_send("CARD %s %u %u %u %u", operation == 1 ? "DEPOSITED" : "WITHDRAWN",
                  transfer[0], transfer[1], transfer[2], transfer[3]);
    recon::status_display_set_state(operation == 1 ? "VLOZENO" : "VYBRANO");
    recon::status_display_set_detail(operation == 1 ? "KARTA JE PRAZDNA" : "ODEBERTE KARTU");
    recon::status_display_set_progress(100);
    recon::sound_success();
    send_hello();
}

void deposit_card(recon::RfidReader &reader, const std::string &uid,
                  const recon::WorldResourceState &world) {
    const auto values = resource_values(world.resources);
    const std::string signature = card_signature(uid, world);
    if (chest.pending_card_operation != 1 || chest.pending_card_signature != signature) {
        for (size_t index = 0; index < values.size(); ++index) {
            if (chest.resources[index] > std::numeric_limits<uint32_t>::max() - values[index]) {
                recon::status_display_set_state("SKLAD PLNY");
                recon::sound_failure();
                return;
            }
        }
        for (size_t index = 0; index < values.size(); ++index) chest.resources[index] += values[index];
        ++chest.revision;
        chest.pending_card_operation = 1;
        chest.pending_card_signature = signature;
        chest.pending_card_transfer = values;
        const recon::WorldResourceState after{
            .revision = static_cast<uint8_t>(world.revision + 1),
            .resources = {},
        };
        chest.pending_card_after_signature = card_signature(uid, after);
        save_chest();
        recon::status_display_set_depo_storage(chest.resources);
    }
    if (!commit_card(reader, uid, world, {})) {
        recon::status_display_set_state("CHYBA ZAPISU");
        recon::status_display_set_detail("VRATTE STEJNOU KARTU");
        recon::sound_failure();
        return;
    }
    finish_card_operation();
}

void withdraw_to_card(recon::RfidReader &reader, const std::string &uid,
                      const recon::GwenlianCardState &card,
                      const recon::WorldResourceState &world) {
    const std::string signature = card_signature(uid, world);
    std::array<uint8_t, 4> transfer{};
    if (chest.pending_card_operation == 2 && chest.pending_card_signature == signature) {
        transfer = chest.pending_card_transfer;
    } else {
        const uint8_t capacity = card.state_slots[0];
        for (size_t index = 0; index < transfer.size(); ++index)
            transfer[index] = static_cast<uint8_t>(std::min<uint32_t>(capacity, chest.resources[index]));
        if (resource_total(transfer) == 0) {
            recon::status_display_set_state("SKLAD PRAZDNY");
            recon::status_display_set_detail("ZADNE SUROVINY");
            recon::sound_card_presented();
            return;
        }
        for (size_t index = 0; index < transfer.size(); ++index) chest.resources[index] -= transfer[index];
        ++chest.revision;
        chest.pending_card_operation = 2;
        chest.pending_card_signature = signature;
        chest.pending_card_transfer = transfer;
        const recon::WorldResourceState after{
            .revision = static_cast<uint8_t>(world.revision + 1),
            .resources = world_resources(transfer),
        };
        chest.pending_card_after_signature = card_signature(uid, after);
        save_chest();
        recon::status_display_set_depo_storage(chest.resources);
    }
    if (!commit_card(reader, uid, world, transfer)) {
        recon::status_display_set_state("CHYBA ZAPISU");
        recon::status_display_set_detail("VRATTE STEJNOU KARTU");
        recon::sound_failure();
        return;
    }
    finish_card_operation();
}

void handle_card(recon::RfidReader &reader, const std::string &uid) {
    recon::GwenlianCardState card{};
    recon::WorldResourceState world{};
    if (!recon::gwenlian_card_read(reader, card, uid) ||
        !recon::world_resources_read(reader, world, uid)) {
        recon::status_display_set_state("KARTA ODMITNUTA");
        recon::status_display_set_detail("NEPLATNA KARTA GWENLIAN");
        recon::sound_failure();
        return;
    }
    const std::string signature = card_signature(uid, world);
    if (chest.pending_card_operation != 0) {
        if (!chest.pending_card_after_signature.empty() &&
            chest.pending_card_after_signature == signature) {
            finish_card_operation();
            return;
        }
        if (chest.pending_card_signature != signature) {
            recon::status_display_set_state("JINA KARTA");
            recon::status_display_set_detail("VRATTE PUVODNI KARTU");
            recon::sound_failure();
            return;
        }
        if (chest.pending_card_operation == 1) deposit_card(reader, uid, world);
        else withdraw_to_card(reader, uid, card, world);
        return;
    }
    if (resources_empty(world.resources)) withdraw_to_card(reader, uid, card, world);
    else deposit_card(reader, uid, world);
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
    init_chest();
    recon::RfidReader reader;
    reader.init();
    recon::status_display_init(recon::DisplayRole::depo, reader.version(), reader.healthy());
    recon::sound_effects_init();
    init_usb_serial();
    depo_id = make_depo_id();

    recon::status_display_set_state(reader.healthy() ? "READY" : "CHYBA HW");
    recon::status_display_set_detail(reader.healthy() ? "PRILOZTE KARTU" : "MFRC522 NEODPOVIDA");
    recon::status_display_set_depo_storage(chest.resources);
    send_hello();

    while (true) {
        const int64_t now_us = esp_timer_get_time();
        poll_serial_input();
        if (now_us >= next_hello_us) {
            send_hello();
            next_hello_us = now_us + hello_interval_us;
        }
        if (!active_notification_id.empty() && now_us >= notification_end_us) {
            recon::status_display_clear_notification();
            protocol_send("NOTICE_ACK %s", active_notification_id.c_str());
            last_notification_id = active_notification_id;
            active_notification_id.clear();
            notification_end_us = 0;
        }

        const recon::CardEvent event = reader.poll();
        if (event.type == recon::CardEventType::presented) {
            recon::status_display_set_card(event.uid, true);
            handle_card(reader, event.uid);
        } else if (event.type == recon::CardEventType::removed) {
            recon::status_display_set_card(event.uid, false);
            recon::status_display_set_state("READY");
            recon::status_display_set_detail("PRILOZTE KARTU");
            recon::status_display_set_progress(0);
            recon::sound_card_removed();
        }

        recon::status_display_tick();
        vTaskDelay(pdMS_TO_TICKS(10));
    }
}
