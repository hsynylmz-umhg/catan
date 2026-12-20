# Rehbere uygunluk, rastgele sıra ve gecikme — Uygulama planı

> **Ajanlar için:** superpowers:executing-plans ile görev görev uygulanır. Adımlar `- [ ]` ile işaretlenir.

**Amaç:** Madde 2 (kart/harita sayıları "Catan Bileşen ve Kural Rehberi"ne uysun), Madde 1 (oyun başında oynama sırası rastgele), Madde 3 (gecikmenin nedeni ölçülsün, çözüm önerilsin).

**Mimari:** Sayılar `packages/shared` motorunda sabit tablolarda; sıra sunucunun `onStart`'ında üyeler motora verilmeden önce karıştırılarak belirlenir; gecikme yerel sunucu ile tünel üzerinden ölçülür.

**Teknoloji:** TypeScript, vitest, Node `crypto`.

**Kaynak:** kullanıcının rehberi (`Downloads/Catan Bileşen ve Kural Rehberi.md`, §1.1, §1.2, §3, §5.1) ve 2026-12-20 kararları: Pazarlık kartı çıkar, büyük harita resmi 30 altıgen.

## Rehber karşılaştırması (sonuç)

| Konu | Kodda | Rehber | Karar |
|---|---|---|---|
| Ferman destesi 3–4 | 12 Akıncı, 2 Kervan, 2 Bereket, 2 Pazarlık, 4 Şan, 2 Tekel (24) | 14 / 2 / 2 / – / 5 / 2 (25) | düzelt |
| Ferman destesi 5–6 | 18 / 3 / 3 / 3 / 6 / 3 (36) | 20 / 3 / 3 / – / 5 / 3 (34) | düzelt |
| Büyük harita | 37 altıgen (8/7/7/6/6, 3 bozkır), 34 sayı | 30 altıgen (6/6/6/5/5, 2 çöl), 28 sayı (2'şer 2 ve 12; 3'er 3–6, 8–11) | düzelt |
| Liman 5–6 | 5 genel + 6 özel, ekstra özel rastgele | 5 genel + 6 özel, ekstra özel **yün** | düzelt |
| Denizciler büyük sayı seti | eski büyük set + 1×5 (5 sayısı 5 kez) | kutu kapasitesi: 5 en çok 4 kez | 35'lik seti kapasiteye uydur |
| Standart harita, standart sayılar, 9 liman | 19 / 18 / 4+5 | aynı | uygun |
| Şövalyeler 3 deste (18'er, 54) ve Koruyucu 6/8 | kart kart aynı | aynı | uygun |
| Taş başına parça (15 yol, 5 köy, 4 şehir, 15 gemi) | aynı | aynı | uygun |

## Global kısıtlar
- Her madde kendi branch'inde, `ui/trade-dock`'tan: `fix/components` (madde 2), `fix/turn-order` (madde 1). Madde 3 kod gerektirirse kendi branch'i.
- Pazarlık kodda kalır, destede 0 kopya (oyunda çıkmaz). `shortcut:` notu ile.
- Denizciler büyük haritası kendi şablonunu kullanır (30'luk değişiklikten etkilenmez).

## Review Focus
- 30'luk haritada 6/8 komşuluk kuralı 200 denemede tutmalı → tohum taramalı test.
- 2D/3D tahta 30'luk haritayı ortalamalı → tarayıcıda 5–6 kişilik demo.
- Rastgele sırada sohbet geçmişi doğru koltuğa taşınmalı (koltuk takası çakışması) → rooms testi.
- Ev sahibi rastgele sırada da ev sahibi kalmalı → rooms testi.

---

### Görev 1: Deste, liman, sayı setleri (`fix/components`)
**Dosyalar:** `packages/shared/src/engine/game.ts:77-80`, `engine/board.ts:6-17,197-199`, `engine/sea/maps.ts:34-37`, testler `engine/engine.test.ts`, `engine/board.test.ts`, `engine/harbor.test.ts`, `engine/sea/maps.test.ts`.
- [x] Test: `DECK_COUNTS.standard` toplamı 25 `{raider:14,caravan:2,bounty:2,bargain:0,glory:5,levy:2}`, large 34 `{20,3,3,0,5,3}`; yeni oyunda `bargain` kartı yok.
- [x] Test: large harita 30 altıgen, terrain `{forest:6,pasture:6,field:6,quarry:5,mine:5,barren:2}`, sayılar 28 ve dağılım rehberdeki gibi; satır uzunlukları 3,4,5,6,5,4,3.
- [x] Test: büyük haritada ekstra özel liman `fiber`.
- [x] Test: Denizciler büyük sayıları 35 adet, her sayı ≤ birleşik kapasite (2,12: 3; diğerleri: 4).
- [x] Uygula: `buildGrid(radius, keep?: (q, r) => boolean)`; large için `q !== min(R, R - r)`. Deniz büyük sayıları açık liste.
- [x] `npm run typecheck && npm test`; kırılan sayı testlerini (37→30 vb.) güncelle.
- [x] Tarayıcıda 5–6 kişilik demo: tahta ortada, 2D/3D. Commit.

### Görev 2: Rastgele oynama sırası (`fix/turn-order`)
**Dosyalar:** `apps/server/src/rooms.ts` (`ManagerOptions`, `onStart`), `apps/server/src/db.ts` (`remapChatSeats`), `apps/server/src/rooms.test.ts`.
- [x] `ManagerOptions.turnOrder?: <T>(members: T[]) => T[]`; varsayılan `crypto.randomInt` ile Fisher–Yates. Testler sırayı korumak için `turnOrder: (m) => m` geçer.
- [x] Test: ters sıralayan `turnOrder` ile başlat → koltuklar ters, ev sahibi doğru, sohbet mesajı yeni koltuğa taşınmış, aksiyon doğru koltuktan.
- [x] `remapChatSeats` permütasyonu çakışmasız yapar (önce `-(to+1)`, sonra işaret çevir).
- [x] Lobide "sıra oyun başında rastgele belirlenir" ipucu (i18n tr/en). typecheck, test, commit.

### Görev 3: Gecikme (ölçüm)
- [x] Yerel sunucuya ve tünele WebSocket gidiş-dönüş süresini ölç (ping/aksiyon → state), sonucu tabloya yaz.
- [x] Yavaşlığın kaynağını (tünel, sunucu, istemci çizimi) ayır ve çözüm seçeneklerini (kalıcı barındırma vb.) maliyet/zahmetle kullanıcıya sun. Kod değişikliği yalnızca ölçüm bir hata gösterirse.

## Görev 3 sonucu (2026-12-20)
Ölçüm: aynı bilgisayardan iki WebSocket istemcisi, sunucu `localhost:3000` (üretim derlemesi), tünel Cloudflare quick tunnel (İstanbul).

| Ölçüm | Yerel | Tünel üzerinden |
|---|---|---|
| Bağlantı açılışı | 43 ms | 266 ms |
| Küçük mesaj gidiş-dönüş (medyan / en çok) | ~0 ms | 37 / 46 ms |
| Reddedilen oyun eylemi gidiş-dönüş | ~0 ms | 40 ms |
| Oyunu başlatma → ilk tahta | 3 ms | 45 ms |
| İlk tahta mesajı | 10.4 KB | 10.4 KB |

Sonuç: sunucu ve oyun motoru gecikme üretmiyor; tünel her eyleme ~40 ms ekliyor (uzak telefonda buna telefonun kendi ağ süresi eklenir, tipik 50–150 ms). Saniyelere varan gecikme tünelin tek başına sonucu değil; olası nedenler: telefonlarda çizim yavaşlığı (Madde 4, 2D kasma), mobil ağ, quick tunnel'ın ara sıra takılması (hizmet garantisi yok). Kod değişikliği yapılmadı.
