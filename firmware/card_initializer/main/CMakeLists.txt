idf_component_register(
    SRCS "main.cpp"
    INCLUDE_DIRS "."
    REQUIRES box_hardware esp_timer nvs_flash
)
