/*
 * test_lcd: LCD 16x2 I2C, SDA GPIO16, SCL GPIO17. Library: "LiquidCrystal I2C" (Frank de Brabander).
 * 1. Scanner I2C mencetak alamat yang ditemukan (biasanya 0x27 atau 0x3F).
 * 2. Tulisan uji ditampilkan di alamat itu. Isi alamatnya ke LCD_I2C_ADDR di DepotAir/config.h.
 * Bila layar menyala tetapi kosong, putar potensiometer kontras di belakang modul I2C.
 */
#include <LiquidCrystal_I2C.h>
#include <Wire.h>

#define PIN_LCD_SDA 16  // sama dengan DepotAir/config.h
#define PIN_LCD_SCL 17

void setup() {
  Serial.begin(115200);
  delay(500);
  Wire.begin(PIN_LCD_SDA, PIN_LCD_SCL);
  uint8_t found = 0;
  for (uint8_t a = 1; a < 127; a++) {
    Wire.beginTransmission(a);
    if (Wire.endTransmission() == 0) { Serial.printf("I2C ditemukan di 0x%02X\n", a); if (!found) found = a; }
  }
  if (!found) { Serial.println("Tidak ada perangkat I2C. Cek kabel SDA/SCL, VCC, GND."); return; }
  static LiquidCrystal_I2C lcd(found, 16, 2);
  lcd.init();
  lcd.backlight();
  lcd.setCursor(0, 0); lcd.print("Depot Air test");
  char l2[17];
  snprintf(l2, sizeof l2, "Alamat 0x%02X", found);
  lcd.setCursor(0, 1); lcd.print(l2);
  Serial.printf("Tulisan uji dikirim. Isi LCD_I2C_ADDR 0x%02X di config.h\n", found);
}

void loop() {}
