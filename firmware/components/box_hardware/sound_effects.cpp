#include "box_hardware/sound_effects.hpp"

#include <driver/dac_continuous.h>
#include <esp_check.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <freertos/task.h>

#include <cstddef>
#include <cstdint>
#include <cstring>

namespace recon {
namespace {
constexpr size_t wav_header_size = 44;
constexpr uint32_t sample_rate = 11025;
constexpr size_t block_size = 256;
constexpr size_t block_count = 4;
constexpr size_t sound_queue_length = 8;

extern "C" {
extern const uint8_t _binary_accept_wav_start[];
extern const uint8_t _binary_accept_wav_end[];
extern const uint8_t _binary_beep_wav_start[];
extern const uint8_t _binary_beep_wav_end[];
extern const uint8_t _binary_drop_wav_start[];
extern const uint8_t _binary_drop_wav_end[];
extern const uint8_t _binary_error_wav_start[];
extern const uint8_t _binary_error_wav_end[];
}

struct Sound { const uint8_t *start; const uint8_t *end; };
const Sound success{_binary_accept_wav_start, _binary_accept_wav_end};
const Sound presented{_binary_beep_wav_start, _binary_beep_wav_end};
const Sound removed{_binary_drop_wav_start, _binary_drop_wav_end};
const Sound failure{_binary_error_wav_start, _binary_error_wav_end};

dac_continuous_handle_t dac = nullptr;
QueueHandle_t buffer_queue = nullptr;
QueueHandle_t sound_queue = nullptr;

bool valid_wav(const Sound &sound) {
    const size_t size = sound.end - sound.start;
    if (size <= wav_header_size) return false;
    const uint8_t *header = sound.start;
    const uint32_t rate = header[24] | (header[25] << 8) | (header[26] << 16) |
                          (header[27] << 24);
    return !std::memcmp(header, "RIFF", 4) && !std::memcmp(header + 8, "WAVE", 4) &&
           header[20] == 1 && header[21] == 0 && header[22] == 1 && header[23] == 0 &&
           rate == sample_rate && header[34] == 8 && header[35] == 0;
}

void play(const Sound &sound) {
    const uint8_t *cursor = sound.start + wav_header_size;
    size_t remaining = sound.end - cursor;
    uint8_t pending[block_size]{};
    size_t pending_size = 0;

    xQueueReset(buffer_queue);
    ESP_ERROR_CHECK(dac_continuous_enable(dac));
    ESP_ERROR_CHECK(dac_continuous_start_async_writing(dac));
    while (remaining || pending_size) {
        dac_event_data_t event{};
        if (xQueueReceive(buffer_queue, &event, portMAX_DELAY) != pdTRUE) continue;
        const size_t copy = remaining < block_size - pending_size ? remaining : block_size - pending_size;
        if (copy) {
            std::memcpy(pending + pending_size, cursor, copy);
            cursor += copy;
            remaining -= copy;
            pending_size += copy;
        }
        size_t loaded = 0;
        ESP_ERROR_CHECK(dac_continuous_write_asynchronously(
            dac, static_cast<uint8_t *>(event.buf), event.buf_size, pending, pending_size, &loaded));
        std::memmove(pending, pending + loaded, pending_size - loaded);
        pending_size -= loaded;
    }
    for (size_t i = 0; i < block_count; ++i) {
        dac_event_data_t event{};
        if (xQueueReceive(buffer_queue, &event, pdMS_TO_TICKS(100)) == pdTRUE)
            std::memset(event.buf, 0, event.buf_size);
    }
    ESP_ERROR_CHECK(dac_continuous_disable(dac));
    ESP_ERROR_CHECK(dac_continuous_stop_async_writing(dac));
}

void playback_task(void *) {
    while (true) {
        const Sound *sound = nullptr;
        if (xQueueReceive(sound_queue, &sound, portMAX_DELAY) == pdTRUE && sound) play(*sound);
    }
}

bool enqueue(const Sound &sound) {
    const Sound *item = &sound;
    return sound_queue && xQueueSend(sound_queue, &item, 0) == pdTRUE;
}
}  // namespace

void sound_effects_init() {
    ESP_ERROR_CHECK(valid_wav(success) && valid_wav(presented) && valid_wav(removed) &&
                            valid_wav(failure) ? ESP_OK : ESP_ERR_INVALID_ARG);
    dac_continuous_config_t config{};
    config.chan_mask = DAC_CHANNEL_MASK_CH1;
    config.desc_num = block_count;
    config.buf_size = 2 * block_size;
    config.freq_hz = sample_rate;
    config.offset = 0;
    config.clk_src = DAC_DIGI_CLK_SRC_APLL;
    config.chan_mode = DAC_CHANNEL_MODE_SIMUL;
    ESP_ERROR_CHECK(dac_continuous_new_channels(&config, &dac));
    buffer_queue = xQueueCreate(10 * block_count, sizeof(dac_event_data_t));
    sound_queue = xQueueCreate(sound_queue_length, sizeof(const Sound *));
    ESP_ERROR_CHECK(buffer_queue && sound_queue ? ESP_OK : ESP_ERR_NO_MEM);

    dac_event_callbacks_t callbacks{};
    callbacks.on_convert_done = [](dac_continuous_handle_t, const dac_event_data_t *event,
                                   void *) -> bool {
        BaseType_t wake = pdFALSE;
        if (xQueueIsQueueFullFromISR(buffer_queue)) {
            dac_event_data_t discarded;
            xQueueReceiveFromISR(buffer_queue, &discarded, &wake);
        }
        xQueueSendFromISR(buffer_queue, event, &wake);
        return wake == pdTRUE;
    };
    ESP_ERROR_CHECK(dac_continuous_register_event_callback(dac, &callbacks, nullptr));
    ESP_ERROR_CHECK(xTaskCreate(playback_task, "box_sound", 4096, nullptr, 2, nullptr) == pdPASS
                        ? ESP_OK : ESP_ERR_NO_MEM);
}

bool sound_card_presented() { return enqueue(presented); }
bool sound_card_removed() { return enqueue(removed); }
bool sound_success() { return enqueue(success); }
bool sound_failure() { return enqueue(failure); }

}  // namespace recon
