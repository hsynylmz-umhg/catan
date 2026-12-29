# Uzman bot v0 — tasarım

Durum: **onaylandı (2026-12-29)**. Dal: `feat/bots-v0` (`fix/hidden-start-log` üzerinde; botun hilesizliği oradaki `seed` düzeltmesine dayanıyor).

## Amaç

Tek başına oynamak ya da eksik koltuğu doldurmak için lobiden eklenen, düşünerek oynayan bot. Sıradan TypeScript; yapay zekâ servisi, dış API ve yeni bağımlılık yok.

**Başarısızlık sayılır:** bot bir oyuncunun göremeyeceği bir şeyi kullanırsa; oyunu kilitlerse; teklif yağmuruyla insanı bıktırırsa.

**Kapsam dışı (v1):** analiz kaydı, otomatik ağırlık ayarı, RUSH / Seferler / Muhafızlar botları, zorluk seviyeleri.

## Yaklaşımlar

| Yol | Artısı | Eksisi |
|---|---|---|
| Sabit kurallar ("varsa kale kur") | En kısa kod | Durumu tartmaz, zayıf kalır; v1'de ölçülecek bir şey bırakmaz |
| **Puanlama + kısa ileri bakış (seçilen, istemde tarif edilen)** | Hızlı, tohumla aynı sonucu verir, her kararın gerekçesi okunur | Ağırlıklar elle seçilir; uzun vadeli tuzakları görmez |
| Binlerce rastgele devam oyunu (MCTS) | En güçlü olma ihtimali | Karar başına çok işlemci; tüm odalar tek Durable Object'i paylaşıyor; gerekçesi bulanık |

## Hile yok

Bot, o koltukta oturan bir insanın tarayıcısına giden iki şeyi alır, fazlasını almaz: `getView(state, koltuk)` ve `eventsFor(olaylar, koltuk)`.

```ts
decide(view: PlayerView, memory: BotMemory, weights: Weights, seed: number): { action: Action; why: Why }
observe(memory: BotMemory, view: PlayerView, events: GameEvent[]): BotMemory
```

- **Hafıza:** rakip başına kesin bilinen kartlar + türü bilinmeyen kart sayısı. Üretim, inşa, takas ve haraç kesin bilgi verir; hırsızlık ve 7'de atılan kartlar belirsizlik ekler. Bot unutmaz; bu, günlüğü dikkatle okuyan bir oyuncunun bilebileceğinden fazlası değildir.
- **Gizli harita:** kurulumda bot da boş harita görür, kör yerleştirir.
- **Kanıt testleri:**
  1. Rakip ellerini, kapalı fermanları, desteyi, `rng`'yi ve `seed`'i aynı sayılarla karıştır: botun kararı ve gerekçesi birebir aynı kalmalı. Oyunun her evresinden yüzlerce durumda denenir.
  2. Bot dosyaları `GameState`, `createGame`, `applyAction` ve `testkit`'i içe aktaramaz (içe aktarma testi).
- Botun kendi rastgeleliği (eşit puanlar, bekleme süresi) ayrı bir tohumdan gelir; oyunun tohumundan türemez.

## Botun beyni — `packages/shared/src/bot/`

Her yasal hamle puanlanır, en iyi birkaçı "bunu yaparsam bu turda sonra ne yapabilirim" diye 2-3 adım ileri bakılarak karşılaştırılır.

- **Ortak ölçü:** hedefe kalan tahmini tur sayısı. Yol, oba, kale, ferman, en uzun yol ve en büyük ordu aynı birimle yarışır.
- **Yerleşim:** sayı olasılığı, kaynak çeşitliliği, liman, genişleme yolu, sıra dönene kadar kapılacak köşeler.
- **Takas:** kendi kazancı eksi rakibin kazancı. Hedefe 2 puan ya da daha az kalan rakibe vermez. Turda en çok 2 teklif; reddedilen teklif el değişmeden tekrarlanmaz. Banka ve liman her zaman seçenek.
- **Hırsız:** *verimli karoyu kapatma*, *lideri engelleme*, *ihtiyacım olan kartı çalma ihtimali* üç ayrı puan; toplam karar verir, üçü de gerekçede durur.
- **Risk:** öndeyken elini 7 kartın altında tutmaya çalışır, gerideyken büyük hedef için bekler; rakip bitirmek üzereyse engelleme ağırlığı artar.
- **Ağırlıklar:** hepsi `weights.v0.ts` içinde.
- **Gerekçe (`why`):** seçilen amaç kodu, en iyi birkaç aday ve puanlarının parçaları. v0'da saklanmaz ve oyunculara gönderilmez; v1 kaydı buna bağlanacak.

## Sunucu — `rooms.ts`

- Bot, `members` içinde `bot: 'v0'` taşıyan bir üyedir. Veritabanı şeması değişmez.
- Yeni mesajlar: `addBot`, `removeBot {seat}` (yalnız kurucu, yalnız lobide).
- İnsan ve bot hamlesi aynı fonksiyondan geçer: aynı zar, aynı doğrulama, aynı kayıt.
- **Beklemeler:** hamle 0,8–2 sn, takasa yanıt 1,5–3,5 sn. Bot kendi teklifinde insan yanıtını en çok 15 sn bekler, herkes yanıtladıysa beklemez.
- **Durma:** bağlı insan yoksa ya da oyun duraklatıldıysa zamanlayıcı kurulmaz; insan dönünce kurulur.
- **Yeniden başlama:** hafıza ayrıca yazılmaz, kayıtlı günlükten yeniden kurulur (ek veritabanı yazması 0). Kayıp: botun kendi çaldığı kartın türü ve eski tekliflerin içeriği.
- **Hata:** karar hata verirse ya da motor reddederse loglanır ve güvenli bir yasal hamle oynanır. Tur başına hamle üst sınırı vardır; aşılırsa tur biter.
- Lobide kurucu çıkarsa kuruculuk bir insana geçer; yalnız bot kaldıysa oda silinir. Bot koltuğu `resume` ile alınamaz.

## Lobi

```
Oyuncular 3/4
 ▌Ayşe        SEN  KURUCU  ●
 ▌Kâmil       BOT         [Çıkar]
 ▌Zehra       BOT         [Çıkar]
 ▌Boş koltuk              [+ Bot ekle]
```

- Klasik mod + sanal zar dışında "Bot ekle" kapalıdır, altında nedeni yazar. Hızlı başlangıç, Gizli ve büyük harita klasik modun seçenekleridir, botla çalışır.
- Lobide bot varken diğer modlar ve yüz yüze zar kapalıdır: "Önce botları çıkar." Sunucu da reddeder.
- Oyun içindeki oyuncu listesinde de BOT etiketi görünür.

## Simülasyon — `npm run bots -- --games 1000 --seed 1 --a v0 --b random`

- 4 kişilik masa: 1 A, 3 B. Aynı tahta ve aynı zar dizisi, A dört koltuğun her birindeyken oynanır (1000 oyun = 250 tahta × 4). Eşit güç %25'tir. Güven aralığı tahta bazında hesaplanır, çünkü aynı tahtadaki dört oyun bağımsız değildir.
- Rakipler: `random` (testkit) ve `basit` (parası yeten en değerli şeyi kuran ~30 satırlık bot).
- Çıktı: istemdeki özet. 500 turu aşan oyun "takıldı" sayılır.

## Bitti ölçütü

- `random`'a karşı 1000 oyunda güven aralığının altı %90'ın üstünde; `basit`'e karşı %25'in belirgin üstünde. Reddedilen hamle 0, takılan oyun 0.
- `npm test`, `npm run typecheck`, `wrangler dev` üzerinde `npm run smoke`, tarayıcıda botlu bir oyun.
- Karar süresi (ortalama, p99) ve oyun başına satır yazması ölçülür.

## Zayıf noktalar ve riskler

1. **`random`'ı yenmek uzmanlık kanıtı değil.** O bot çok zayıf. `basit` bu yüzden eklendi; asıl sınav seninle oynanan oyunlar.
2. **Ağırlıklar elle seçiliyor.** Seviyesi iyi bir ev oyuncusu olabilir de, olmayabilir de; v1 ölçümleri bunun için.
3. **Teklifler can sıkabilir.** 3 bot × 2 teklif, tur döngüsünde 6 pencere demek. Bot bu yüzden yalnız teklif hemen bir inşayı mümkün kılıyorsa sorar.
4. **Günlük yazma sınırı.** Rastgele botlarla ölçülen oyun: ~740 hamle, ~920 olay, hesapla ~4.100 satır (hamle ve günlük tablolarında satır + dizin). 100.000 satır/gün ≈ 24 oyun. Uzman bot oyunu ~3 kat kısaltmalı; gerçek sayı sonunda ölçülecek.
