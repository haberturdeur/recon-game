#pragma once

#include "box_hardware/mfrc522_software_spi.hpp"

#include <MFRC522v2.h>

#include <array>
#include <cstdint>
#include <string>

namespace recon {

enum class CardEventType { none, presented, removed };

struct CardEvent {
    CardEventType type = CardEventType::none;
    std::string uid;
    uint8_t sak = 0;
};

class RfidReader {
public:
    RfidReader();

    void init();
    bool healthy() const;
    uint8_t version() const { return version_; }
    bool card_present() const { return card_present_; }
    const std::string &card_uid() const { return present_uid_; }

    // Call frequently. Presence is sampled every 75 ms and removal is debounced.
    CardEvent poll();

    // Raw Ultralight operations for the future Gwenlian card/world codecs.
    bool read_page(uint8_t page, std::array<uint8_t, 4> &data);
    bool write_page_verified(uint8_t page, const std::array<uint8_t, 4> &data);
    bool read_page_for_uid(uint8_t page, std::array<uint8_t, 4> &data,
                           const std::string &expected_uid);
    bool write_page_verified_for_uid(uint8_t page, const std::array<uint8_t, 4> &data,
                                     const std::string &expected_uid);

private:
    bool select_card();
    std::string selected_uid() const;
    void finish_card();

    MFRC522DriverSPISoftware driver_;
    MFRC522 reader_;
    uint8_t version_ = 0;
    bool card_present_ = false;
    std::string present_uid_;
    uint8_t present_sak_ = 0;
    unsigned presence_misses_ = 0;
    int64_t next_presence_poll_us_ = 0;
};

}  // namespace recon
