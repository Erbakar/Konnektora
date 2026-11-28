-- 28/11 #34: Konum seçici, kullanıcı konum seçmese de haritanın varsayılan merkezini (İstanbul 41.0082, 28.9784)
-- koordinat olarak gönderiyordu. Bu yüzden yeri belirtilmemiş etkinlik ve mekânlar İstanbul koordinatıyla kaydedilip
-- kartlarda "13 km" gibi yanlış bir uzaklık gösteriyordu. Yalnız yeri (mekân/adres/yer adı) olmayan ve tam olarak
-- varsayılan koordinatı taşıyan kayıtların koordinatı temizlenir; diğer veriler değişmez.
UPDATE "events"
SET "latitude" = NULL, "longitude" = NULL
WHERE "latitude" = 41.0082
  AND "longitude" = 28.9784
  AND "place_id" IS NULL
  AND COALESCE(TRIM("location_address"), '') = ''
  AND COALESCE(TRIM("location_name"), '') = '';

UPDATE "places"
SET "latitude" = NULL, "longitude" = NULL
WHERE "latitude" = 41.0082
  AND "longitude" = 28.9784
  AND COALESCE(TRIM("address"), '') = '';
