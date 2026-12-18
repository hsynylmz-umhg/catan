# Dock'ta takas paneli ve inşa kartları: tasarım

**Kılavuz prototip:** `docs/prototypes/el-takas-insa.html`. Bu prototip kullanıcı tarafından onaylandı (v2).
**Branch:** `ui/trade-dock`. `ui/playability` → `mode/knights` üzerinden açıldı.

## Niyet

Oynanabilirliği artırmak: takas ve inşa için büyük pencereler açıp +/− düğmelerine basmak yorucu. Oyuncu elindeki kartları zaten görüyor. Bu yüzden takası doğrudan kartlardan başlatır, inşa seçeneklerini de dock'ta hazır bekleyen kartlar olarak görür. Hedef mobil ve PC'de daha az dokunuş ve daha hızlı tur.

## Hedefler

1. **4 satırlı takas paneli.** Panel dock'ta, elin hemen üstünde açılır. Satırlar alttan üste şöyle:
   1. **El:** karta her dokunuş o karttan +1 "istiyorum" ekler. Panel kapalıysa ilk dokunuş paneli açar.
   2. **İstiyorum:** karta dokununca 1 azalır.
   3. **Veriyorum:** karta dokununca 1 azalır. Banka sekmesinde oran kadar birden azalır.
   4. **Vereceğini seç:** dokununca kart 3. satıra eklenir. Banka sekmesinde oran kadar birden eklenir. En fazla elde olan kadar eklenebilir.
2. **Sekmeler:** üstte 👥 Oyuncular / 🏦 Banka sekmeleri ve ✕ kapatma düğmesi var. Sekme değişince "veriyorum" satırı sıfırlanır.
   - **Oyuncular:** "Herkese teklif et" teklifi gönderir (`offerTrade`) ve paneli kapatır.
   - **Banka:** her mal kendi oranıyla verilir (`eng.bankRate`, 4/3/2). Toplam hak (her mal için verilen ÷ oran) istenen kart sayısına eşit olunca "Bankayla takas et" etkinleşir. Bu düğme gerektiği kadar `bankTrade` işlemini sırayla gönderir ve paneli kapatır.
3. **Aynı mal iki tarafta olamaz:** istenen bir mal verilemez, verilen bir mal istenemez. Kural ihlali olursa kısa bir toast gösterilir.
4. **İnşa kartları.** Dock'ta Yol, (Deniz modunda) Gemi, Oba, Kale ve Ferman kartları durur. Muhafızlar modunda Ferman yoktur. Her kartta bedel noktaları ve bir durum yazar:
   - "Kurulabilir": dokununca yerleştirme modu açılır.
   - "Alınabilir": Ferman için, dokununca satın alınır.
   - "Eksik: …": dokununca eksik kartlar "istiyorum" satırına konmuş hâlde takas açılır. Aynı karta tekrar dokunmak paneli kapatır.
   - "Parça kalmadı" / "Uygun yer yok": kart pasif olur.
   - Takas paneli açıkken kartlar takas sonrası durumu gösterir ("Takasla ✓").
5. **"Diğer" kartı.** Yalnızca Muhafızlar ve Deniz modlarında görünür. Bugünkü İnşa penceresini yalnızca Sur ve Gemi taşı satırlarıyla açar.
6. **Eski düğmeler ve pencereler kalkar (kullanıcı kararı: A).** İnşa, Banka ve Takas düğmeleri ile `BankDialog` ve `TradeDialog` silinir. `BuildDialog` yalnızca "Diğer" işlerine iner.
7. **Klavye (PC).** Kısayollar yalnızca aksiyon sırası bendeyken ve hiçbir pencere açık değilken çalışır. Odak bir metin kutusundaysa (sohbet) çalışmaz.
   - 1–5: kaynak iste.
   - Shift+1–5: kaynak ver.
   - B: sekme değiştir.
   - Enter: gönder.
   - Esc: kapat.
   - Q/W/E/R: Yol/Oba/Kale/Ferman.
   - Boşluk: zar at veya turu bitir.
8. **Yerleşim.**
   - **Mobil:** panel dock'un hemen üstünde, tahtanın üzerinde yüzer (bottom: calc(100% + 8px), iki yanda 8px). Uygulamada böyle yapıldı: inşa kartları açık kalır ve takas sonrası durumlarını gösterir.
   - **PC (≥900px):** panel dock'un üstünde, tahtanın üzerinde yüzer (sol 16px, genişlik 540px). İnşa kartları görünür kalır.

## Hedef dışı

- Motor, kurallar ve protokol değişikliği. Yalnızca mevcut aksiyonlar kullanılır.
- Gelen teklif ve kendi teklif kutuları (`TradePanel`) olduğu gibi kalır. Prototipteki "Kimse kabul etmedi → Düzenle" eklenmez.
- Ferman kart şeridi, 7'de kart atma ve altın seçimi pencereleri bu işin dışında.

## Anti-hedefler

- Oyun kuralının istemcide farklı uygulanması. Örneğin banka oranı her zaman `eng.bankRate`'ten gelir, uygunluk her zaman `eng.canAfford`'dan.
- Sırası olmayan oyuncunun dokunuşla takas açabilmesi. El kartları ancak aksiyon hakkı varken dokunulabilir. Bu koşul bugünkü Banka/Takas düğmelerinin koşuluyla (`myActions`) aynıdır; Hızlı modda bu herkes demektir.
- Sohbete yazarken kısayolların tetiklenmesi.

## Kısıtlar

- React 18, zustand ve mevcut CSS. Yeni bağımlılık eklenmez.
- Metinler `i18n.ts` içinde hem `tr` hem `en` olarak yazılır (`en` bir `Record<Key,string>`, eksik anahtar typecheck'te yakalanır).
- Muhafızlar'da emtialar (kağıt, kumaş, sikke) de satırlarda yer alır, yani 8 mal. Klasik ve Deniz modlarında 5 mal var.
- `npm run typecheck` ve `npm test` geçmeli.

## Yaklaşımlar

- **A) Eski pencereler kalkar, tek yol dock (seçilen).** Aynı iş iki yerde olmaz, dock sade kalır. Seyrek işler "Diğer"e taşınır.
- **B) Eski pencereler "…" menüsünde yedek kalır.** Daha güvenli ama iki arayüzü birlikte bakımda tutmak gerekir. Reddedildi.

## Uygulayıcıya kalanlar

CSS ayrıntıları prototipteki görünüme yakın olmalı: kart boyları, rozet renkleri (istenen: turkuaz `+n`, verilen: mercan `−n`). Bunun dışında mevcut `.rcard` ve `.btn` stilleri kullanılır.
