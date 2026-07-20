#pragma once

#include <MFRC522Driver.h>
#include <driver/gpio.h>

namespace recon {

struct SpiPinout {
    gpio_num_t miso;
    gpio_num_t mosi;
    gpio_num_t sck;
    gpio_num_t ss;
};

class MFRC522DriverSPISoftware final : public MFRC522Driver {
public:
    explicit MFRC522DriverSPISoftware(SpiPinout pins) : pins_(pins) {}

    bool init() override;
    void PCD_WriteRegister(PCD_Register reg, uint8_t value) override;
    void PCD_WriteRegister(PCD_Register reg, uint8_t count, uint8_t *values) override;
    uint8_t PCD_ReadRegister(PCD_Register reg) override;
    void PCD_ReadRegister(PCD_Register reg, uint8_t count, uint8_t *values,
                          uint8_t rx_align = 0) override;

private:
    uint8_t transfer(uint8_t value);
    void select();
    void deselect();

    SpiPinout pins_;
};

}  // namespace recon
