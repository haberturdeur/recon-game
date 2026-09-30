#include "box_hardware/status_display.hpp"

#include "box_hardware/board.hpp"

#include <driver/gpio.h>
#include <driver/spi_master.h>
#include <esp_heap_caps.h>
#include <esp_lcd_panel_io.h>
#include <esp_lcd_panel_ops.h>
#include <esp_lcd_panel_st7789.h>
#include <esp_lcd_touch.h>
#include <esp_lcd_touch_xpt2046.h>
#include <esp_log.h>
#include <esp_timer.h>
#include <lvgl.h>

#include <algorithm>
#include <cstdio>
#include <cstring>

namespace recon {
namespace {
constexpr int width = 320;
constexpr int height = 240;
constexpr int buffer_lines = 20;
constexpr spi_host_device_t host = SPI2_HOST;
constexpr spi_host_device_t touch_host = SPI3_HOST;
constexpr const char *tag = "status_display";

constexpr lv_color_t white = LV_COLOR_MAKE(0xf5, 0xf3, 0xee);
constexpr lv_color_t mine_muted = LV_COLOR_MAKE(0xb5, 0x9d, 0x7d);
constexpr lv_color_t mine_accent = LV_COLOR_MAKE(0xff, 0xae, 0x32);
constexpr lv_color_t mine_dim = LV_COLOR_MAKE(0x58, 0x3c, 0x1d);
constexpr lv_color_t mine_background = LV_COLOR_MAKE(0x12, 0x0f, 0x0b);
constexpr lv_color_t mine_panel = LV_COLOR_MAKE(0x21, 0x19, 0x10);
constexpr lv_color_t depo_muted = LV_COLOR_MAKE(0x82, 0xac, 0xb7);
constexpr lv_color_t depo_accent = LV_COLOR_MAKE(0x20, 0xd8, 0xd2);
constexpr lv_color_t depo_dim = LV_COLOR_MAKE(0x18, 0x4a, 0x54);
constexpr lv_color_t depo_background = LV_COLOR_MAKE(0x06, 0x14, 0x1a);
constexpr lv_color_t depo_panel = LV_COLOR_MAKE(0x0b, 0x24, 0x2c);
constexpr lv_color_t enchant_muted = LV_COLOR_MAKE(0xb7, 0x9a, 0xd4);
constexpr lv_color_t enchant_accent = LV_COLOR_MAKE(0xc5, 0x72, 0xff);
constexpr lv_color_t enchant_dim = LV_COLOR_MAKE(0x54, 0x2b, 0x70);
constexpr lv_color_t enchant_background = LV_COLOR_MAKE(0x12, 0x09, 0x18);
constexpr lv_color_t enchant_panel = LV_COLOR_MAKE(0x26, 0x13, 0x31);
constexpr lv_color_t good = LV_COLOR_MAKE(0x52, 0xe0, 0x8b);
constexpr lv_color_t warning = LV_COLOR_MAKE(0xff, 0xbc, 0x52);
constexpr lv_color_t danger = LV_COLOR_MAKE(0xff, 0x62, 0x62);

esp_lcd_panel_handle_t panel = nullptr;
lv_display_t *display = nullptr;
DisplayRole active_role = DisplayRole::mine;
lv_color_t accent = mine_accent;
lv_color_t dim = mine_dim;
lv_obj_t *reader_badge = nullptr;
lv_obj_t *reader_label = nullptr;
lv_obj_t *top_accent = nullptr;
lv_obj_t *title_value = nullptr;
lv_obj_t *subtitle_value = nullptr;
lv_obj_t *card_badge = nullptr;
lv_obj_t *card_label = nullptr;
lv_obj_t *uid_value = nullptr;
lv_obj_t *state_value = nullptr;
lv_obj_t *detail_value = nullptr;
lv_obj_t *progress_bar = nullptr;
lv_obj_t *progress_value = nullptr;
lv_obj_t *activity_nodes[4]{};
lv_obj_t *depo_resource_tiles[4]{};
lv_obj_t *depo_resource_values[4]{};
lv_obj_t *mine_stat_values[4]{};
lv_obj_t *mine_resource_value = nullptr;
lv_obj_t *mine_resource_secondary = nullptr;
lv_obj_t *mine_session_remaining = nullptr;
lv_obj_t *settings_overlay = nullptr;
lv_obj_t *notification_overlay = nullptr;
lv_obj_t *enchantment_buttons[4]{};
lv_obj_t *enchantment_titles[4]{};
lv_obj_t *enchantment_prices[4]{};
esp_lcd_touch_handle_t touch = nullptr;
MineResourceKind displayed_mine_kind = MineResourceKind::silver;
MineResourceKind pending_mine_kind = MineResourceKind::silver;
bool mine_kind_selection_pending = false;
EnchantmentKind pending_enchantment_kind = EnchantmentKind::strength;
bool enchantment_selection_pending = false;
bool card_present = false;
int64_t last_tick_us = 0;

bool flush_done(esp_lcd_panel_io_handle_t, esp_lcd_panel_io_event_data_t *, void *ctx) {
    lv_display_flush_ready(static_cast<lv_display_t *>(ctx));
    return false;
}

void flush(lv_display_t *, const lv_area_t *area, uint8_t *pixels) {
    lv_draw_sw_rgb565_swap(pixels, lv_area_get_size(area));
    esp_lcd_panel_draw_bitmap(panel, area->x1, area->y1, area->x2 + 1, area->y2 + 1, pixels);
}

void touch_read(lv_indev_t *indev, lv_indev_data_t *data) {
    auto *handle = static_cast<esp_lcd_touch_handle_t>(lv_indev_get_user_data(indev));
    esp_lcd_touch_point_data_t point{};
    uint8_t count = 0;
    esp_lcd_touch_read_data(handle);
    if (esp_lcd_touch_get_data(handle, &point, &count, 1) == ESP_OK && count) {
        data->point.x = point.x;
        data->point.y = point.y;
        data->state = LV_INDEV_STATE_PRESSED;
    } else {
        data->state = LV_INDEV_STATE_RELEASED;
    }
}

lv_obj_t *label(lv_obj_t *parent, const char *text, int x, int y, lv_color_t color) {
    lv_obj_t *value = lv_label_create(parent);
    lv_label_set_text(value, text);
    lv_obj_set_pos(value, x, y);
    lv_obj_set_style_text_color(value, color, 0);
    return value;
}

lv_obj_t *block(lv_obj_t *parent, int x, int y, int w, int h, lv_color_t color, int radius = 0) {
    lv_obj_t *value = lv_obj_create(parent);
    lv_obj_remove_style_all(value);
    lv_obj_set_pos(value, x, y);
    lv_obj_set_size(value, w, h);
    lv_obj_set_style_bg_color(value, color, 0);
    lv_obj_set_style_bg_opa(value, LV_OPA_COVER, 0);
    lv_obj_set_style_radius(value, radius, 0);
    return value;
}

lv_obj_t *badge(lv_obj_t *parent, int x, int y, int w, int h, lv_color_t color) {
    lv_obj_t *value = block(parent, x, y, w, h, color, h / 2);
    lv_obj_set_style_bg_opa(value, LV_OPA_20, 0);
    lv_obj_set_style_border_width(value, 1, 0);
    lv_obj_set_style_border_color(value, color, 0);
    return value;
}

void center_label(lv_obj_t *parent, lv_obj_t **target, const char *text, lv_color_t color) {
    *target = lv_label_create(parent);
    lv_label_set_text(*target, text);
    lv_obj_set_style_text_color(*target, color, 0);
    lv_obj_center(*target);
}

const char *mine_kind_name(MineResourceKind kind) {
    switch (kind) {
        case MineResourceKind::provisions: return "ZASOBY";
        case MineResourceKind::silver: return "STRIBRO";
        case MineResourceKind::hide: return "KUZE";
        case MineResourceKind::lumber: return "DREVO";
    }
    return "---";
}

const char *mine_kind_subtitle(MineResourceKind kind) {
    switch (kind) {
        case MineResourceKind::provisions: return "ZDROJ ZASOB";
        case MineResourceKind::silver: return "STRIBRNY DUL";
        case MineResourceKind::hide: return "KOZELUZNA";
        case MineResourceKind::lumber: return "DREVORUBECKY TABOR";
    }
    return "TEZEBNI STANICE";
}

void close_settings() {
    if (!settings_overlay) return;
    lv_obj_delete(settings_overlay);
    settings_overlay = nullptr;
}

void mine_kind_clicked(lv_event_t *event) {
    displayed_mine_kind = static_cast<MineResourceKind>(
        reinterpret_cast<uintptr_t>(lv_event_get_user_data(event)));
    pending_mine_kind = displayed_mine_kind;
    mine_kind_selection_pending = true;
    lv_label_set_text(subtitle_value, mine_kind_subtitle(displayed_mine_kind));
    close_settings();
}

void close_settings_clicked(lv_event_t *) {
    close_settings();
}

void enchantment_clicked(lv_event_t *event) {
    if (enchantment_selection_pending) return;
    pending_enchantment_kind = static_cast<EnchantmentKind>(
        reinterpret_cast<uintptr_t>(lv_event_get_user_data(event)));
    enchantment_selection_pending = true;
}

void create_enchantment_button(lv_obj_t *screen, int index, int x, int y) {
    lv_obj_t *button = lv_button_create(screen);
    enchantment_buttons[index] = button;
    lv_obj_set_pos(button, x, y);
    lv_obj_set_size(button, 144, 55);
    lv_obj_set_style_radius(button, 10, 0);
    lv_obj_set_style_bg_color(button, enchant_panel, 0);
    lv_obj_set_style_border_width(button, 1, 0);
    lv_obj_set_style_border_color(button, enchant_dim, 0);
    enchantment_titles[index] = label(button, "---", 8, 7, white);
    lv_obj_set_width(enchantment_titles[index], 128);
    lv_label_set_long_mode(enchantment_titles[index], LV_LABEL_LONG_DOT);
    enchantment_prices[index] = label(button, "PRILOZTE KARTU", 8, 29, enchant_muted);
    lv_obj_set_width(enchantment_prices[index], 128);
    lv_label_set_long_mode(enchantment_prices[index], LV_LABEL_LONG_DOT);
    lv_obj_add_state(button, LV_STATE_DISABLED);
    lv_obj_add_event_cb(button, enchantment_clicked, LV_EVENT_CLICKED,
                        reinterpret_cast<void *>(static_cast<uintptr_t>(index)));
}

lv_obj_t *settings_button(lv_obj_t *parent, const char *text, int x, int y,
                          MineResourceKind kind) {
    lv_obj_t *button = lv_button_create(parent);
    lv_obj_set_pos(button, x, y);
    lv_obj_set_size(button, 140, 47);
    lv_obj_set_style_radius(button, 8, 0);
    lv_obj_set_style_bg_color(button, kind == displayed_mine_kind ? mine_dim : mine_panel, 0);
    lv_obj_set_style_border_width(button, kind == displayed_mine_kind ? 2 : 1, 0);
    lv_obj_set_style_border_color(button, kind == displayed_mine_kind ? mine_accent : mine_dim, 0);
    lv_obj_t *text_label = label(button, text, 0, 0, white);
    lv_obj_center(text_label);
    lv_obj_add_event_cb(button, mine_kind_clicked, LV_EVENT_CLICKED,
                        reinterpret_cast<void *>(static_cast<uintptr_t>(kind)));
    return button;
}

void open_settings(lv_event_t *) {
    if (card_present || settings_overlay) {
        if (card_present) lv_label_set_text(detail_value, "NEJDRIVE ODEBERTE KARTU");
        return;
    }

    lv_obj_t *screen = lv_screen_active();
    settings_overlay = block(screen, 0, 0, width, height, mine_background);
    lv_obj_set_style_border_width(settings_overlay, 4, 0);
    lv_obj_set_style_border_color(settings_overlay, mine_accent, 0);
    lv_obj_t *title = label(settings_overlay, "NASTAVENI DOLU", 16, 12, mine_accent);
    lv_obj_set_style_text_font(title, &lv_font_montserrat_20, 0);
    label(settings_overlay, "VYBERTE TEZENOU SUROVINU", 16, 38, mine_muted);

    settings_button(settings_overlay, mine_kind_name(MineResourceKind::provisions), 12, 62,
                    MineResourceKind::provisions);
    settings_button(settings_overlay, mine_kind_name(MineResourceKind::silver), 164, 62,
                    MineResourceKind::silver);
    settings_button(settings_overlay, mine_kind_name(MineResourceKind::hide), 12, 119,
                    MineResourceKind::hide);
    settings_button(settings_overlay, mine_kind_name(MineResourceKind::lumber), 164, 119,
                    MineResourceKind::lumber);

    lv_obj_t *back = lv_button_create(settings_overlay);
    lv_obj_set_pos(back, 100, 182);
    lv_obj_set_size(back, 120, 40);
    lv_obj_set_style_bg_color(back, mine_panel, 0);
    lv_obj_set_style_border_width(back, 1, 0);
    lv_obj_set_style_border_color(back, mine_dim, 0);
    lv_obj_t *back_label = label(back, "ZPET", 0, 0, mine_muted);
    lv_obj_center(back_label);
    lv_obj_add_event_cb(back, close_settings_clicked, LV_EVENT_CLICKED, nullptr);
}

void init_touch() {
    spi_bus_config_t bus{};
    bus.mosi_io_num = board::touch_mosi;
    bus.miso_io_num = board::touch_miso;
    bus.sclk_io_num = board::touch_sck;
    bus.quadwp_io_num = GPIO_NUM_NC;
    bus.quadhd_io_num = GPIO_NUM_NC;
    ESP_ERROR_CHECK(spi_bus_initialize(touch_host, &bus, SPI_DMA_DISABLED));

    esp_lcd_panel_io_spi_config_t io_config{};
    io_config.cs_gpio_num = board::touch_cs;
    io_config.dc_gpio_num = GPIO_NUM_NC;
    io_config.spi_mode = 0;
    io_config.pclk_hz = 2 * 1000 * 1000;
    io_config.trans_queue_depth = 3;
    io_config.lcd_cmd_bits = 8;
    io_config.lcd_param_bits = 8;
    esp_lcd_panel_io_handle_t touch_io = nullptr;
    ESP_ERROR_CHECK(esp_lcd_new_panel_io_spi(touch_host, &io_config, &touch_io));

    esp_lcd_touch_config_t config{};
    config.x_max = height;
    config.y_max = width;
    config.rst_gpio_num = GPIO_NUM_NC;
    config.int_gpio_num = board::touch_irq;
    config.levels.reset = 0;
    config.levels.interrupt = 0;
    config.flags.swap_xy = true;
    config.flags.mirror_x = false;
    config.flags.mirror_y = false;
    ESP_ERROR_CHECK(esp_lcd_touch_new_spi_xpt2046(touch_io, &config, &touch));

    lv_indev_t *indev = lv_indev_create();
    lv_indev_set_type(indev, LV_INDEV_TYPE_POINTER);
    lv_indev_set_display(indev, display);
    lv_indev_set_user_data(indev, touch);
    lv_indev_set_read_cb(indev, touch_read);
    ESP_LOGI(tag, "XPT2046 touch initialized");
}

void create_depo_symbol(lv_obj_t *hero) {
    lv_obj_t *card = block(hero, 8, 24, 28, 49, LV_COLOR_MAKE(0x11, 0x35, 0x3e), 4);
    lv_obj_set_style_border_width(card, 2, 0);
    lv_obj_set_style_border_color(card, depo_accent, 0);
    block(card, 6, 8, 16, 3, depo_accent, 2);
    block(card, 6, 17, 11, 3, depo_dim, 2);

    for (int i = 0; i < 4; ++i) {
        activity_nodes[i] = block(hero, 40 + i * 7, 47, 4, 4, depo_dim, 2);
    }

    lv_obj_t *store = block(hero, 68, 20, 7, 58, depo_accent, 2);
    lv_obj_set_style_bg_opa(store, LV_OPA_40, 0);
    for (int i = 0; i < 3; ++i) {
        block(hero, 57, 26 + i * 18, 17, 10, i == 1 ? depo_accent : depo_dim, 2);
    }
}

void create_depo_resource_tile(lv_obj_t *parent, int index, const char *name, int x, int y) {
    lv_obj_t *tile = block(parent, x, y, 139, 49, depo_background, 8);
    depo_resource_tiles[index] = tile;
    lv_obj_set_style_border_width(tile, 1, 0);
    lv_obj_set_style_border_color(tile, depo_dim, 0);
    lv_obj_t *name_label = label(tile, name, 8, 4, depo_muted);
    lv_obj_set_width(name_label, 123);
    depo_resource_values[index] = label(tile, "0", 8, 21, depo_accent);
    lv_obj_set_width(depo_resource_values[index], 123);
    lv_obj_set_style_text_font(depo_resource_values[index], &lv_font_montserrat_20, 0);
    lv_obj_set_style_text_align(depo_resource_values[index], LV_TEXT_ALIGN_RIGHT, 0);
}

void create_mine_symbol(lv_obj_t *hero) {
    block(hero, 10, 17, 58, 70, LV_COLOR_MAKE(0x2d, 0x20, 0x12), 10);

    const int sizes[] = {31, 23, 17};
    const int xs[] = {19, 38, 17};
    const int ys[] = {35, 23, 21};
    const lv_color_t colors[] = {
        mine_accent,
        LV_COLOR_MAKE(0xdf, 0x72, 0x22),
        LV_COLOR_MAKE(0xff, 0xd0, 0x61),
    };
    for (int i = 0; i < 3; ++i) {
        lv_obj_t *ore = block(hero, xs[i], ys[i], sizes[i], sizes[i], colors[i], 3);
        lv_obj_set_style_transform_rotation(ore, 450, 0);
        lv_obj_set_style_border_width(ore, 2, 0);
        lv_obj_set_style_border_color(ore, LV_COLOR_MAKE(0xff, 0xdd, 0x8a), 0);
    }

    for (int i = 0; i < 4; ++i) {
        activity_nodes[i] = block(hero, 15 + i * 13, 94, 8, 3, mine_dim, 2);
    }
}

void create_layout(lv_obj_t *screen, uint8_t reader_version, bool reader_online) {
    const bool mine = active_role == DisplayRole::mine;
    const bool enchanter = active_role == DisplayRole::enchanter;
    const bool initializer = active_role == DisplayRole::initializer;
    const lv_color_t muted = mine ? mine_muted : enchanter ? enchant_muted : depo_muted;
    const lv_color_t background = mine ? mine_background : enchanter ? enchant_background : depo_background;
    const lv_color_t panel_color = mine ? mine_panel : depo_panel;

    lv_obj_set_style_bg_color(screen, background, 0);
    lv_obj_set_style_bg_opa(screen, LV_OPA_COVER, 0);
    lv_obj_set_style_pad_all(screen, 0, 0);
    top_accent = block(screen, 0, 0, width, 4, accent);

    title_value = label(screen, mine ? "DUL" : enchanter ? "OCAROVANI" : initializer ? "KARTY" : "SKLAD", 16, 10, white);
    lv_obj_set_style_text_font(title_value, &lv_font_montserrat_20, 0);
    subtitle_value = label(screen, mine ? "TEZEBNI STANICE" : enchanter ? "VYLEPSENI KARTY"
        : initializer ? "INICIALIZACE" : "PRIJEM SUROVIN", 16, 34, muted);

    reader_badge = badge(screen, 224, 13, 80, 27, reader_online ? good : danger);
    char reader[24];
    snprintf(reader, sizeof(reader), "RFID %s %02X", reader_online ? "OK" : "CHY", reader_version);
    center_label(reader_badge, &reader_label, reader, reader_online ? good : danger);

    if (enchanter) {
        state_value = label(screen, "PRIPRAVENO", 16, 57, white);
        lv_obj_set_style_text_font(state_value, &lv_font_montserrat_20, 0);
        lv_obj_set_width(state_value, 178);
        lv_label_set_long_mode(state_value, LV_LABEL_LONG_DOT);
        card_badge = badge(screen, 211, 57, 93, 25, warning);
        center_label(card_badge, &card_label, "BEZ KARTY", warning);
        detail_value = label(screen, "PRILOZTE KARTU HRACE", 16, 82, muted);
        lv_obj_set_width(detail_value, 288);
        lv_label_set_long_mode(detail_value, LV_LABEL_LONG_DOT);
        create_enchantment_button(screen, 0, 12, 104);
        create_enchantment_button(screen, 1, 164, 104);
        create_enchantment_button(screen, 2, 12, 165);
        create_enchantment_button(screen, 3, 164, 165);
        return;
    }

    lv_obj_t *hero = block(screen, 12, mine ? 50 : 56, 296, mine ? 148 : 116, panel_color, 13);
    lv_obj_set_style_border_width(hero, 1, 0);
    lv_obj_set_style_border_color(hero, dim, 0);
    if (mine) {
        block(hero, 89, 12, 1, 120, dim);
        create_mine_symbol(hero);
        lv_obj_t *mine_icon_hitbox = block(hero, 0, 0, 89, 123, mine_panel);
        lv_obj_set_style_bg_opa(mine_icon_hitbox, LV_OPA_TRANSP, 0);
        lv_obj_add_flag(mine_icon_hitbox, LV_OBJ_FLAG_CLICKABLE);
        lv_obj_add_event_cb(mine_icon_hitbox, open_settings, LV_EVENT_LONG_PRESSED, nullptr);

        state_value = label(hero, "READY", 104, 8, white);
        lv_obj_set_style_text_font(state_value, &lv_font_montserrat_20, 0);
        lv_obj_set_width(state_value, 98);
        lv_label_set_long_mode(state_value, LV_LABEL_LONG_DOT);

        card_badge = badge(hero, 207, 8, 75, 24, warning);
        center_label(card_badge, &card_label, "BEZ KARTY", warning);
        detail_value = label(hero, "PRILOZTE KARTU", 104, 35, muted);
        lv_obj_set_width(detail_value, 178);
        lv_label_set_long_mode(detail_value, LV_LABEL_LONG_DOT);

        static constexpr const char *stat_names[] = {"SILA", "INTELIGENCE", "OBRATNOST", "STASTI"};
        for (int i = 0; i < 4; ++i) {
            const int y = 54 + i * 17;
            lv_obj_t *name = label(hero, stat_names[i], 104, y, muted);
            lv_obj_set_width(name, 116);
            mine_stat_values[i] = label(hero, "---", 235, y, white);
            lv_obj_set_width(mine_stat_values[i], 47);
            lv_obj_set_style_text_align(mine_stat_values[i], LV_TEXT_ALIGN_RIGHT, 0);
        }
        block(hero, 104, 123, 178, 1, dim);
        mine_resource_value = label(hero, "SUROVINA ---", 104, 126, mine_accent);
        lv_obj_set_width(mine_resource_value, 96);
        lv_obj_set_style_text_letter_space(mine_resource_value, -1, 0);
        lv_label_set_long_mode(mine_resource_value, LV_LABEL_LONG_CLIP);
        mine_resource_secondary = label(hero, "", 202, 126, mine_accent);
        lv_obj_set_width(mine_resource_secondary, 80);
        lv_obj_set_style_text_letter_space(mine_resource_secondary, -1, 0);
        lv_obj_set_style_text_align(mine_resource_secondary, LV_TEXT_ALIGN_RIGHT, 0);
        lv_label_set_long_mode(mine_resource_secondary, LV_LABEL_LONG_CLIP);
    } else if (initializer) {
        block(hero, 78, 13, 1, 90, dim);
        create_depo_symbol(hero);
        state_value = label(hero, "PRIPRAVENO", 94, 12, white);
        lv_obj_set_style_text_font(state_value, &lv_font_montserrat_20, 0);
        lv_obj_set_width(state_value, 188);
        lv_label_set_long_mode(state_value, LV_LABEL_LONG_DOT);

        detail_value = label(hero, "SPOUSTENI", 94, 42, muted);
        lv_obj_set_width(detail_value, 188);
        lv_label_set_long_mode(detail_value, LV_LABEL_LONG_DOT);

        card_badge = badge(hero, 94, 76, 73, 24, warning);
        center_label(card_badge, &card_label, "BEZ KARTY", warning);
        uid_value = label(hero, "UID --", 175, 80, muted);
        lv_obj_set_width(uid_value, 105);
        lv_label_set_long_mode(uid_value, LV_LABEL_LONG_DOT);
    } else {
        create_depo_resource_tile(hero, 0, "ZASOBY", 6, 6);
        create_depo_resource_tile(hero, 1, "STRIBRO", 151, 6);
        create_depo_resource_tile(hero, 2, "KUZE", 6, 61);
        create_depo_resource_tile(hero, 3, "DREVO", 151, 61);

        state_value = label(screen, "PRIPRAVENO", 16, 175, white);
        lv_obj_set_style_text_font(state_value, &lv_font_montserrat_20, 0);
        lv_obj_set_width(state_value, 194);
        lv_label_set_long_mode(state_value, LV_LABEL_LONG_DOT);
        card_badge = badge(screen, 218, 174, 86, 24, warning);
        center_label(card_badge, &card_label, "BEZ KARTY", warning);
        detail_value = label(screen, "SPOUSTENI", 16, 199, muted);
        lv_obj_set_width(detail_value, 240);
        lv_label_set_long_mode(detail_value, LV_LABEL_LONG_DOT);
    }

    if (active_role != DisplayRole::depo)
        label(screen, mine ? "TEZEBNI CYKLUS" : initializer ? "FORMATOVANI" : "PRENOS",
              16, mine ? 202 : 180, muted);
    if (mine) {
        mine_session_remaining = label(screen, "ZBYVA --:--", 151, 202, muted);
        lv_obj_set_width(mine_session_remaining, 106);
        lv_obj_set_style_text_align(mine_session_remaining, LV_TEXT_ALIGN_RIGHT, 0);
    }
    progress_value = label(screen, "0%", 267, mine ? 202 : active_role == DisplayRole::depo ? 199 : 180, accent);
    lv_obj_set_width(progress_value, 37);
    lv_obj_set_style_text_align(progress_value, LV_TEXT_ALIGN_RIGHT, 0);

    progress_bar = lv_bar_create(screen);
    lv_obj_set_pos(progress_bar, 16, mine ? 220 : active_role == DisplayRole::depo ? 220 : 199);
    lv_obj_set_size(progress_bar, 288, 11);
    lv_bar_set_range(progress_bar, 0, 100);
    lv_bar_set_value(progress_bar, 0, LV_ANIM_OFF);
    lv_obj_set_style_radius(progress_bar, 6, LV_PART_MAIN);
    lv_obj_set_style_radius(progress_bar, 6, LV_PART_INDICATOR);
    lv_obj_set_style_bg_color(progress_bar, dim, LV_PART_MAIN);
    lv_obj_set_style_bg_opa(progress_bar, LV_OPA_60, LV_PART_MAIN);
    lv_obj_set_style_bg_color(progress_bar, accent, LV_PART_INDICATOR);

    if (!mine && active_role != DisplayRole::depo)
        label(screen, initializer ? "UID  >  FORMAT  >  HRAC" : "KARTA  >  PRENOS  >  SKLAD",
              16, 218, muted);
}
}  // namespace

void status_display_init(DisplayRole role, uint8_t reader_version, bool reader_online) {
    active_role = role;
    accent = role == DisplayRole::mine ? mine_accent
        : role == DisplayRole::enchanter ? enchant_accent : depo_accent;
    dim = role == DisplayRole::mine ? mine_dim
        : role == DisplayRole::enchanter ? enchant_dim : depo_dim;

    gpio_config_t backlight{};
    backlight.pin_bit_mask = 1ULL << board::display_backlight;
    backlight.mode = GPIO_MODE_OUTPUT;
    ESP_ERROR_CHECK(gpio_config(&backlight));
    gpio_set_level(board::display_backlight, 0);

    spi_bus_config_t bus{};
    bus.mosi_io_num = board::display_mosi;
    bus.miso_io_num = GPIO_NUM_NC;
    bus.sclk_io_num = board::display_sck;
    bus.quadwp_io_num = GPIO_NUM_NC;
    bus.quadhd_io_num = GPIO_NUM_NC;
    bus.max_transfer_sz = width * buffer_lines * sizeof(lv_color16_t);
    ESP_ERROR_CHECK(spi_bus_initialize(host, &bus, SPI_DMA_CH_AUTO));

    esp_lcd_panel_io_spi_config_t io_config{};
    io_config.cs_gpio_num = board::display_cs;
    io_config.dc_gpio_num = board::display_dc;
    io_config.spi_mode = 3;
    io_config.pclk_hz = 24 * 1000 * 1000;
    io_config.trans_queue_depth = 10;
    io_config.lcd_cmd_bits = 8;
    io_config.lcd_param_bits = 8;
    esp_lcd_panel_io_handle_t io = nullptr;
    ESP_ERROR_CHECK(esp_lcd_new_panel_io_spi(host, &io_config, &io));

    esp_lcd_panel_dev_config_t panel_config{};
    panel_config.reset_gpio_num = GPIO_NUM_NC;
    panel_config.rgb_ele_order = LCD_RGB_ELEMENT_ORDER_RGB;
    panel_config.bits_per_pixel = 16;
    ESP_ERROR_CHECK(esp_lcd_new_panel_st7789(io, &panel_config, &panel));
    ESP_ERROR_CHECK(esp_lcd_panel_reset(panel));
    ESP_ERROR_CHECK(esp_lcd_panel_init(panel));
    ESP_ERROR_CHECK(esp_lcd_panel_swap_xy(panel, true));
    ESP_ERROR_CHECK(esp_lcd_panel_mirror(panel, true, false));
    ESP_ERROR_CHECK(esp_lcd_panel_disp_on_off(panel, true));

    lv_init();
    display = lv_display_create(width, height);
    const size_t size = width * buffer_lines * sizeof(lv_color16_t);
    void *buffer1 = heap_caps_malloc(size, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
    void *buffer2 = heap_caps_malloc(size, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
    ESP_ERROR_CHECK(buffer1 && buffer2 ? ESP_OK : ESP_ERR_NO_MEM);
    lv_display_set_buffers(display, buffer1, buffer2, size, LV_DISPLAY_RENDER_MODE_PARTIAL);
    lv_display_set_color_format(display, LV_COLOR_FORMAT_RGB565);
    lv_display_set_flush_cb(display, flush);

    esp_lcd_panel_io_callbacks_t callbacks{};
    callbacks.on_color_trans_done = flush_done;
    ESP_ERROR_CHECK(esp_lcd_panel_io_register_event_callbacks(io, &callbacks, display));

    create_layout(lv_screen_active(), reader_version, reader_online);
    if (role == DisplayRole::mine || role == DisplayRole::enchanter) init_touch();
    last_tick_us = esp_timer_get_time();
    lv_timer_handler();
    gpio_set_level(board::display_backlight, 1);
}

void status_display_set_card(const std::string &uid, bool present) {
    if (!display) return;
    card_present = present;
    const lv_color_t color = present ? good : warning;
    lv_label_set_text(card_label, present ? "KARTA" : "BEZ KARTY");
    lv_obj_set_style_text_color(card_label, color, 0);
    lv_obj_set_style_bg_color(card_badge, color, 0);
    lv_obj_set_style_border_color(card_badge, color, 0);

    if (uid_value) {
        char value[48];
        snprintf(value, sizeof(value), "UID %s", present ? uid.c_str() : "--");
        lv_label_set_text(uid_value, value);
    }
}

void status_display_set_state(const char *state) {
    if (!display) return;
    lv_label_set_text(state_value, state);
    const bool failed = strstr(state, "ERROR") != nullptr || strstr(state, "FAIL") != nullptr ||
                        strstr(state, "REJECT") != nullptr || strstr(state, "CHYBA") != nullptr ||
                        strstr(state, "ODMIT") != nullptr;
    lv_obj_set_style_text_color(state_value, failed ? danger : white, 0);
}

void status_display_set_detail(const char *detail) {
    if (display) lv_label_set_text(detail_value, detail);
}

void status_display_set_progress(int percent) {
    if (!display) return;
    if (percent < 0) percent = 0;
    if (percent > 100) percent = 100;
    lv_bar_set_value(progress_bar, percent, LV_ANIM_OFF);
    lv_label_set_text_fmt(progress_value, "%d%%", percent);

    const int lit_nodes = percent == 0 ? 0 : (percent * 4 + 99) / 100;
    for (int i = 0; i < 4; ++i) {
        if (!activity_nodes[i]) continue;
        lv_obj_set_style_bg_color(activity_nodes[i], i < lit_nodes ? accent : dim, 0);
        lv_obj_set_style_bg_opa(activity_nodes[i], i < lit_nodes ? LV_OPA_COVER : LV_OPA_60, 0);
    }
}

void status_display_set_session_remaining(int remaining_seconds) {
    if (!display || active_role != DisplayRole::mine || !mine_session_remaining) return;
    if (remaining_seconds < 0) {
        lv_label_set_text(mine_session_remaining, "ZBYVA --:--");
        return;
    }
    const int minutes = remaining_seconds / 60;
    const int seconds = remaining_seconds % 60;
    lv_label_set_text_fmt(mine_session_remaining, "ZBYVA %d:%02d", minutes, seconds);
}

void status_display_set_team(const char *team_id, uint32_t rgb) {
    if (!display || active_role != DisplayRole::depo) return;
    accent = lv_color_hex(rgb & 0x00ffffff);
    lv_obj_set_style_bg_color(top_accent, accent, 0);
    lv_obj_set_style_text_color(title_value, accent, 0);
    lv_obj_set_style_text_color(subtitle_value, accent, 0);
    lv_label_set_text_fmt(subtitle_value, "TYM %s", team_id);
    lv_obj_set_style_text_color(progress_value, accent, 0);
    lv_obj_set_style_bg_color(progress_bar, accent, LV_PART_INDICATOR);
    for (size_t index = 0; index < 4; ++index) {
        if (depo_resource_tiles[index]) lv_obj_set_style_border_color(depo_resource_tiles[index], accent, 0);
        if (depo_resource_values[index]) lv_obj_set_style_text_color(depo_resource_values[index], accent, 0);
    }
}

void status_display_set_depo_storage(const std::array<uint32_t, 4> &resources) {
    if (!display || active_role != DisplayRole::depo) return;
    for (size_t index = 0; index < resources.size(); ++index) {
        if (depo_resource_values[index])
            lv_label_set_text_fmt(depo_resource_values[index], "%lu",
                                  static_cast<unsigned long>(resources[index]));
    }
}

void set_notification_message_y(void *target, int32_t y) {
    lv_obj_set_y(static_cast<lv_obj_t *>(target), y);
}

uint32_t status_display_show_notification(const char *title, const char *detail) {
    constexpr uint32_t minimum_duration_ms = 10'000;
    if (!display || active_role != DisplayRole::depo) return minimum_duration_ms;
    if (notification_overlay) lv_obj_delete(notification_overlay);
    notification_overlay = block(lv_screen_active(), 8, 8, 304, 224, depo_panel, 14);
    lv_obj_set_style_border_width(notification_overlay, 3, 0);
    lv_obj_set_style_border_color(notification_overlay, accent, 0);
    lv_obj_t *heading = label(notification_overlay, title, 16, 14, accent);
    lv_obj_set_width(heading, 272);
    lv_obj_set_style_text_font(heading, &lv_font_montserrat_20, 0);
    lv_obj_set_style_text_align(heading, LV_TEXT_ALIGN_CENTER, 0);
    lv_label_set_long_mode(heading, LV_LABEL_LONG_DOT);
    lv_obj_set_height(heading, 48);
    lv_obj_t *message_viewport = lv_obj_create(notification_overlay);
    lv_obj_remove_style_all(message_viewport);
    lv_obj_set_pos(message_viewport, 16, 68);
    lv_obj_set_size(message_viewport, 272, 112);
    lv_obj_clear_flag(message_viewport, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_t *message = label(message_viewport, detail, 0, 0, white);
    lv_obj_set_width(message, 272);
    lv_label_set_long_mode(message, LV_LABEL_LONG_WRAP);
    lv_obj_set_style_text_align(message, LV_TEXT_ALIGN_LEFT, 0);
    lv_obj_update_layout(message);
    const int32_t overflow_px = std::max<int32_t>(0, lv_obj_get_height(message) - 112);
    const uint32_t scroll_duration_ms = overflow_px > 0
        ? std::max<uint32_t>(2'500, static_cast<uint32_t>(overflow_px) * 45)
        : 0;
    constexpr uint32_t scroll_delay_ms = 1'500;
    if (scroll_duration_ms) {
        lv_anim_t animation;
        lv_anim_init(&animation);
        lv_anim_set_var(&animation, message);
        lv_anim_set_values(&animation, 0, -overflow_px);
        lv_anim_set_duration(&animation, scroll_duration_ms);
        lv_anim_set_delay(&animation, scroll_delay_ms);
        lv_anim_set_exec_cb(&animation, set_notification_message_y);
        lv_anim_start(&animation);
    }
    lv_obj_t *footer = label(notification_overlay, "NOVE HLASENI", 16, 194, depo_muted);
    lv_obj_set_width(footer, 272);
    lv_obj_set_style_text_align(footer, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_move_foreground(notification_overlay);
    return std::max(minimum_duration_ms, scroll_delay_ms + scroll_duration_ms + 2'000);
}

void status_display_clear_notification() {
    if (!notification_overlay) return;
    lv_obj_delete(notification_overlay);
    notification_overlay = nullptr;
}

void status_display_set_mine_kind(MineResourceKind kind) {
    displayed_mine_kind = kind;
    if (display && active_role == DisplayRole::mine)
        lv_label_set_text(subtitle_value, mine_kind_subtitle(kind));
}

bool status_display_take_mine_kind_selection(MineResourceKind &kind) {
    if (!mine_kind_selection_pending) return false;
    kind = pending_mine_kind;
    mine_kind_selection_pending = false;
    return true;
}

void status_display_set_mine_contents(MineResourceKind kind,
                                      const std::array<uint8_t, 4> &stats,
                                      const std::array<uint8_t, 4> &resources) {
    if (!display || active_role != DisplayRole::mine) return;
    for (size_t i = 0; i < stats.size(); ++i) {
        lv_label_set_text_fmt(mine_stat_values[i], "%03u", stats[i]);
    }
    switch (kind) {
        case MineResourceKind::provisions:
            lv_label_set_text(detail_value, "ZDROJ ZASOB");
            lv_label_set_text_fmt(mine_resource_value, "ZASOBY %03u", resources[0]);
            lv_label_set_text(mine_resource_secondary, "");
            break;
        case MineResourceKind::silver:
            lv_label_set_text(detail_value, "STRIBRNY DUL");
            lv_label_set_text_fmt(mine_resource_value, "STRIBRO %03u", resources[1]);
            lv_label_set_text(mine_resource_secondary, "");
            break;
        case MineResourceKind::hide:
            lv_label_set_text(detail_value, "KOZELUZNA");
            lv_label_set_text_fmt(mine_resource_value, "KUZE %03u", resources[2]);
            lv_label_set_text(mine_resource_secondary, "");
            break;
        case MineResourceKind::lumber:
            lv_label_set_text(detail_value, "DREVORUBECKY TABOR");
            lv_label_set_text_fmt(mine_resource_value, "DREVO %03u", resources[3]);
            lv_label_set_text(mine_resource_secondary, "");
            break;
    }
}

void status_display_clear_mine_contents() {
    if (!display || active_role != DisplayRole::mine) return;
    for (lv_obj_t *value : mine_stat_values) lv_label_set_text(value, "---");
    lv_label_set_text(mine_resource_value, "SUROVINA ---");
    lv_label_set_text(mine_resource_secondary, "");
}

void status_display_set_enchantment_contents(
    const std::array<EnchantmentOffer, 4> &offers,
    const std::array<uint8_t, 4> &resources) {
    if (!display || active_role != DisplayRole::enchanter) return;
    static constexpr const char *stat_names[] = {"SILA", "INTELIGENCE", "OBRATNOST", "STASTI"};
    static constexpr const char *resource_names[] = {"ZAS", "STR", "KUZ", "DRE"};
    for (size_t index = 0; index < offers.size(); ++index) {
        const auto &offer = offers[index];
        lv_label_set_text_fmt(enchantment_titles[index], "%s %03u > %03u",
                              stat_names[index], offer.current_level, offer.next_level);
        if (offer.maxed) {
            lv_label_set_text(enchantment_prices[index], "MAXIMUM");
        } else if (offer.cost == 0) {
            lv_label_set_text(enchantment_prices[index], "NULOVA KAPACITA");
        } else {
            lv_label_set_text_fmt(enchantment_prices[index], "%u %s  NA KARTE %u",
                                  offer.cost, resource_names[offer.resource_index],
                                  resources[offer.resource_index]);
        }
        if (offer.affordable) {
            lv_obj_remove_state(enchantment_buttons[index], LV_STATE_DISABLED);
            lv_obj_set_style_bg_color(enchantment_buttons[index], enchant_dim, 0);
            lv_obj_set_style_border_color(enchantment_buttons[index], enchant_accent, 0);
            lv_obj_set_style_text_color(enchantment_prices[index], enchant_accent, 0);
        } else {
            lv_obj_add_state(enchantment_buttons[index], LV_STATE_DISABLED);
            lv_obj_set_style_bg_color(enchantment_buttons[index], enchant_panel, 0);
            lv_obj_set_style_border_color(enchantment_buttons[index], enchant_dim, 0);
            lv_obj_set_style_text_color(enchantment_prices[index], enchant_muted, 0);
        }
    }
}

void status_display_clear_enchantment_contents() {
    if (!display || active_role != DisplayRole::enchanter) return;
    enchantment_selection_pending = false;
    for (size_t index = 0; index < 4; ++index) {
        lv_label_set_text(enchantment_titles[index], "---");
        lv_label_set_text(enchantment_prices[index], "PRILOZTE KARTU");
        lv_obj_add_state(enchantment_buttons[index], LV_STATE_DISABLED);
        lv_obj_set_style_bg_color(enchantment_buttons[index], enchant_panel, 0);
        lv_obj_set_style_border_color(enchantment_buttons[index], enchant_dim, 0);
    }
}

bool status_display_take_enchantment_selection(EnchantmentKind &kind) {
    if (!enchantment_selection_pending) return false;
    kind = pending_enchantment_kind;
    enchantment_selection_pending = false;
    return true;
}

void status_display_tick() {
    if (!display) return;
    const int64_t now = esp_timer_get_time();
    const uint32_t elapsed_ms = static_cast<uint32_t>((now - last_tick_us) / 1000);
    if (elapsed_ms) {
        lv_tick_inc(elapsed_ms);
        last_tick_us += static_cast<int64_t>(elapsed_ms) * 1000;
    }
    lv_timer_handler();
}

}  // namespace recon
