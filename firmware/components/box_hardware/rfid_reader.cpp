#include "box_hardware/rfid_reader.hpp"

#include "box_hardware/board.hpp"

#include <MFRC522Constants.h>
#include <esp_timer.h>

#include <cstring>

namespace recon {
namespace {
constexpr int64_t presence_poll_us = 75'000;
constexpr unsigned removal_misses = 3;
constexpr SpiPinout pins{board::rfid_miso, board::rfid_mosi, board::rfid_sck, board::rfid_ss};
}  // namespace

RfidReader::RfidReader() : driver_(pins), reader_(driver_) {}

void RfidReader::init() {
    reader_.PCD_Init();
    reader_.PCD_AntennaOn();
    version_ = driver_.PCD_ReadRegister(MFRC522Constants::PCD_Register::VersionReg);
}

bool RfidReader::healthy() const { return version_ != 0 && version_ != 0xff; }

std::string RfidReader::selected_uid() const {
    static constexpr char hex[] = "0123456789ABCDEF";
    std::string value;
    value.reserve(reader_.uid.size * 2);
    for (uint8_t i = 0; i < reader_.uid.size; ++i) {
        value.push_back(hex[reader_.uid.uidByte[i] >> 4]);
        value.push_back(hex[reader_.uid.uidByte[i] & 0x0f]);
    }
    return value;
}

bool RfidReader::select_card() {
    uint8_t atqa[2]{};
    uint8_t atqa_size = sizeof(atqa);
    return reader_.PICC_WakeupA(atqa, &atqa_size) == MFRC522Constants::STATUS_OK &&
           reader_.PICC_ReadCardSerial();
}

void RfidReader::finish_card() {
    reader_.PICC_HaltA();
    reader_.PCD_StopCrypto1();
}

CardEvent RfidReader::poll() {
    const int64_t now = esp_timer_get_time();
    if (now < next_presence_poll_us_) return {};
    next_presence_poll_us_ = now + presence_poll_us;

    if (select_card()) {
        const std::string uid = selected_uid();
        const uint8_t sak = reader_.uid.sak;
        finish_card();
        presence_misses_ = 0;
        if (card_present_ && uid == present_uid_) return {};

        card_present_ = true;
        present_uid_ = uid;
        present_sak_ = sak;
        return {.type = CardEventType::presented, .uid = present_uid_, .sak = present_sak_};
    }

    if (card_present_ && ++presence_misses_ >= removal_misses) {
        CardEvent event{.type = CardEventType::removed, .uid = present_uid_, .sak = present_sak_};
        card_present_ = false;
        present_uid_.clear();
        present_sak_ = 0;
        presence_misses_ = 0;
        return event;
    }
    return {};
}

bool RfidReader::read_page(uint8_t page, std::array<uint8_t, 4> &data) {
    return read_page_for_uid(page, data, {});
}

bool RfidReader::read_page_for_uid(uint8_t page, std::array<uint8_t, 4> &data,
                                   const std::string &expected_uid) {
    if (!select_card()) return false;
    if (!expected_uid.empty() && selected_uid() != expected_uid) {
        finish_card();
        return false;
    }
    uint8_t buffer[18]{};
    uint8_t size = sizeof(buffer);
    const auto status = reader_.MIFARE_Read(page, buffer, &size);
    if (status == MFRC522Constants::STATUS_OK) std::memcpy(data.data(), buffer, data.size());
    finish_card();
    return status == MFRC522Constants::STATUS_OK;
}

bool RfidReader::write_page_verified(uint8_t page, const std::array<uint8_t, 4> &data) {
    return write_page_verified_for_uid(page, data, {});
}

bool RfidReader::write_page_verified_for_uid(uint8_t page, const std::array<uint8_t, 4> &data,
                                             const std::string &expected_uid) {
    if (page < 4 || !select_card()) return false;
    if (!expected_uid.empty() && selected_uid() != expected_uid) {
        finish_card();
        return false;
    }
    const auto write_status = reader_.MIFARE_Ultralight_Write(
        page, const_cast<uint8_t *>(data.data()), data.size());
    if (write_status != MFRC522Constants::STATUS_OK) {
        finish_card();
        return false;
    }
    uint8_t verify[18]{};
    uint8_t size = sizeof(verify);
    const auto read_status = reader_.MIFARE_Read(page, verify, &size);
    const bool ok = read_status == MFRC522Constants::STATUS_OK &&
                    std::memcmp(verify, data.data(), data.size()) == 0;
    finish_card();
    return ok;
}

}  // namespace recon
