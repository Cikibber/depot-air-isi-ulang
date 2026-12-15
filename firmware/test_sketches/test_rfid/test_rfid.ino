/*
 * test_rfid: RC522, SCK18 MISO19 MOSI23 SS21 RST22, daya 3V3. Library: "MFRC522" (GithubCommunity).
 * Mencetak versi chip lalu UID setiap kartu yang ditempel (heksadesimal tanpa pemisah).
 * Isi UID ke OPERATOR_UIDS dan CUSTOMER_CARDS di DepotAir/config.h, lalu HW_RFID 1.
 * Versi chip 0x91/0x92 = normal; 0x00 atau 0xFF = kabel SPI atau daya bermasalah.
 */
#include <MFRC522.h>
#include <SPI.h>

#define PIN_RFID_SCK 18  // sama dengan DepotAir/config.h
#define PIN_RFID_MISO 19
#define PIN_RFID_MOSI 23
#define PIN_RFID_SS 21
#define PIN_RFID_RST 22

MFRC522 rfid(PIN_RFID_SS, PIN_RFID_RST);

void setup() {
  Serial.begin(115200);
  SPI.begin(PIN_RFID_SCK, PIN_RFID_MISO, PIN_RFID_MOSI, PIN_RFID_SS);
  rfid.PCD_Init();
  delay(50);
  Serial.printf("RC522 versi chip: 0x%02X\n", rfid.PCD_ReadRegister(MFRC522::VersionReg));
  Serial.println("Tempelkan kartu...");
}

void loop() {
  if (!rfid.PICC_IsNewCardPresent() || !rfid.PICC_ReadCardSerial()) return;
  Serial.print("UID: ");
  for (byte i = 0; i < rfid.uid.size; i++) Serial.printf("%02X", rfid.uid.uidByte[i]);
  Serial.println();
  rfid.PICC_HaltA();
  delay(1000);
}
