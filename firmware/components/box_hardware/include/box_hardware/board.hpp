#pragma once

#include <driver/gpio.h>

namespace recon::board {

// MFRC522 software-SPI bus.
inline constexpr gpio_num_t rfid_miso = GPIO_NUM_19;
inline constexpr gpio_num_t rfid_mosi = GPIO_NUM_18;
inline constexpr gpio_num_t rfid_sck = GPIO_NUM_23;
inline constexpr gpio_num_t rfid_ss = GPIO_NUM_5;

// 320x240 ST7789 display on SPI2.
inline constexpr gpio_num_t display_mosi = GPIO_NUM_13;
inline constexpr gpio_num_t display_sck = GPIO_NUM_14;
inline constexpr gpio_num_t display_cs = GPIO_NUM_15;
inline constexpr gpio_num_t display_dc = GPIO_NUM_2;
inline constexpr gpio_num_t display_backlight = GPIO_NUM_21;

// XPT2046 touch controller on SPI3.
inline constexpr gpio_num_t touch_mosi = GPIO_NUM_32;
inline constexpr gpio_num_t touch_miso = GPIO_NUM_39;
inline constexpr gpio_num_t touch_sck = GPIO_NUM_25;
inline constexpr gpio_num_t touch_cs = GPIO_NUM_33;
inline constexpr gpio_num_t touch_irq = GPIO_NUM_36;

// ESP32 DAC channel 1.
inline constexpr gpio_num_t audio_out = GPIO_NUM_25;

}  // namespace recon::board
