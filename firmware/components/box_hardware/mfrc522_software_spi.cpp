#include "box_hardware/mfrc522_software_spi.hpp"

#include <esp_rom_sys.h>

namespace recon {

bool MFRC522DriverSPISoftware::init() {
    gpio_config_t outputs{};
    outputs.pin_bit_mask = (1ULL << pins_.mosi) | (1ULL << pins_.sck) | (1ULL << pins_.ss);
    outputs.mode = GPIO_MODE_OUTPUT;
    outputs.intr_type = GPIO_INTR_DISABLE;
    if (gpio_config(&outputs) != ESP_OK || gpio_set_direction(pins_.miso, GPIO_MODE_INPUT) != ESP_OK) {
        return false;
    }
    deselect();
    return true;
}

uint8_t MFRC522DriverSPISoftware::transfer(uint8_t value) {
    uint8_t result = 0;
    for (int bit = 7; bit >= 0; --bit) {
        gpio_set_level(pins_.sck, 0);
        gpio_set_level(pins_.mosi, (value >> bit) & 1);
        esp_rom_delay_us(1);
        gpio_set_level(pins_.sck, 1);
        result |= gpio_get_level(pins_.miso) << bit;
        esp_rom_delay_us(1);
    }
    return result;
}

void MFRC522DriverSPISoftware::select() {
    gpio_set_level(pins_.sck, 0);
    gpio_set_level(pins_.ss, 0);
}

void MFRC522DriverSPISoftware::deselect() {
    gpio_set_level(pins_.ss, 1);
    gpio_set_level(pins_.sck, 0);
}

void MFRC522DriverSPISoftware::PCD_WriteRegister(PCD_Register reg, uint8_t value) {
    select();
    transfer(static_cast<uint8_t>(reg) << 1);
    transfer(value);
    deselect();
}

void MFRC522DriverSPISoftware::PCD_WriteRegister(PCD_Register reg, uint8_t count,
                                                 uint8_t *values) {
    select();
    transfer(static_cast<uint8_t>(reg) << 1);
    for (uint8_t i = 0; i < count; ++i) transfer(values[i]);
    deselect();
}

uint8_t MFRC522DriverSPISoftware::PCD_ReadRegister(PCD_Register reg) {
    select();
    transfer(0x80 | (static_cast<uint8_t>(reg) << 1));
    const uint8_t value = transfer(0);
    deselect();
    return value;
}

void MFRC522DriverSPISoftware::PCD_ReadRegister(PCD_Register reg, uint8_t count,
                                                uint8_t *values, uint8_t rx_align) {
    if (count == 0) return;
    const uint8_t address = 0x80 | (static_cast<uint8_t>(reg) << 1);
    uint8_t i = 0;
    select();
    transfer(address);
    if (rx_align) {
        const uint8_t mask = 0xff << rx_align;
        values[0] = (values[0] & ~mask) | (transfer(address) & mask);
        ++i;
    }
    while (i + 1 < count) values[i++] = transfer(address);
    values[i] = transfer(0);
    deselect();
}

}  // namespace recon
