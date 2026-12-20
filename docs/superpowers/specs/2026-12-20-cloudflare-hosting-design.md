# Cloudflare'de kalıcı yayın — Tasarım

## Amaç ve neden
Oyun bugün kullanıcının bilgisayarında çalışıp tünelle dışarı açılıyor. Bilgisayar kapanınca oyun da kapanıyor, gecikme tünele bağlı. Hedef: **bedava, kartsız, bakım istemeyen, Türkiye'den hızlı** kalıcı bir adres. Kullanıcı Oracle Always Free'yi bu iş için harcamak istemedi ve Cloudflare Durable Objects'i seçti (2026-12-20).

## Hedefler
- Oyun `https://kervan-yolu.<hesap>.workers.dev` adresinde 7/24 açık. HTTPS ve wss hazır, PWA kurulabiliyor.
- Odalar, sohbet, günlük, bitmiş oyunlar kalıcı (DO SQLite). Yeniden yayında oyunlar silinmiyor; istemci kendiliğinden yeniden bağlanıp kaldığı yerden devam ediyor.
- İstemci–sunucu protokolü **değişmiyor** (aynı `/ws`, aynı `/api/*`, aynı mesajlar).
- Node sürümü yerelde (`npm run dev`), testlerde ve Docker'da aynen çalışmaya devam ediyor; oda mantığı (`rooms.ts`) tek kopya.
- Cloudflare Workers **Free** plan sınırları içinde kalmak.

## Hedef olmayanlar
- Yerel `data/kervan.db` içindeki eski oyunları Cloudflare'e taşımak (istenirse sonra).
- GitHub Actions ile otomatik yayın (API token gerektirir; sonra).
- Kendi alan adı (workers.dev yeterli; sonra eklenebilir).
- WebSocket hibernation, oda başına ayrı DO (aşağıda "Yükseltme yolu").

## Olmaması gerekenler (anti-hedef)
- Yeniden yayında ya da DO yeniden başladığında süren oyunların kaybolması.
- Ücretli plana geçmeden çalışmaması ya da kart istemesi.
- Node ve Cloudflare için iki ayrı oda mantığı (biri güncellenip diğeri unutulur).

## Kısıtlar (Cloudflare docs, 2026-12-20 okundu)
- Free plan DO: günde 100.000 istek, **13.000 GB-s süre**, 5 milyon satır okuma, 100.000 satır yazma, 5 GB depolama (FAQ'da 1 GB/nesne). Sınırlar 00:00 UTC'de sıfırlanır; aşılırsa işlemler hata verir, para çekilmez.
- Gelen WebSocket mesajları istek sayılır (ücretli planda 20:1 oranıyla); giden mesajlar ve protokol ping'leri sayılmaz.
- `accept()` ile açılan WebSocket bağlı kaldığı sürece süre yazar; DO bellek hesabı 128 MB.
- `sql.exec()` içinde `BEGIN/COMMIT/SAVEPOINT` yok; işlem için `ctx.storage.transactionSync(fn)`.
- Statik dosyalar Workers Assets ile bedava; `/ws` ve `/api/*` için `run_worker_first`, diğerleri için `not_found_handling: "single-page-application"`.

## Yaklaşımlar
1. **Tek DO, tüm `RoomManager` içinde (seçilen).** Worker `/ws` ve `/api/*` isteklerini tek bir DO'ya (`idFromName('main')`) yollar; DO bugünkü Node sunucusunun yaptığını yapar. Protokol ve oda mantığı aynen kalır. Süre hesabı: tek DO 24 saat açık kalsa 86.400 s × 0,128 GB = **11.059 GB-s < 13.000**. Kimse bağlı değilken DO kapanır, süre yazmaz. Node sunucusu da tek iş parçacıklı olduğundan ölçek bugünkünden kötü değil.
2. **Oda başına DO.** Daha "doğal" ama: (a) `create` mesajında oda kodu yok, bağlantı açılırken hangi DO'ya gideceği bilinmiyor → istemci protokolü değişmeli; (b) bitmiş oyun geçmişi için ayrı bir DO gerekir; (c) hibernation olmadan her eşzamanlı oda ayrı süre yazar, iki oda gün boyu açık kalırsa ücretsiz süre biter. Daha çok kod, ücretsiz planda daha pahalı.
3. **Oracle küçük VM / Render.** Kullanıcı Oracle'ı istemedi; Render uyuyor ve diski yok. Elendi.

Önceki mesajda "her oda bir DO" önerilmişti; kod okununca (1) daha az kod, protokol değişmeden ve ücretsiz süreye daha uygun çıktığı için tasarım (1)'e çevrildi. **Kullanıcı tek DO tasarımını 2026-12-20 onayladı.**

## Tasarım
- **Depolama soyutlaması:** `Store` (db.ts) artık doğrudan `node:sqlite` açmıyor; küçük bir `Sql` arayüzü alıyor (`exec/all/run/tx/close/label`). Node uyarlayıcısı `db-node.ts` (`openStore(dir)`), Cloudflare uyarlayıcısı `sqlite-do.ts` (`doSql(storage)`). SQL cümleleri ve şema aynı kalır.
- **Taşıma yardımcıları:** `describeDevice`, `CLOSE_REPLACED`, 64 KB çerçeve sınırı ve JSON çözümü `transport.ts`'e taşınır; hem `ws.ts` hem DO kullanır. `/api/*` yanıtları `api.ts` içindeki tek bir fonksiyondan çıkar; express ve DO aynı fonksiyonu çağırır.
- **Worker (`worker.ts`):** `/ws` ve `/api/*` → DO (`locationHint: 'eeur'`, Doğu Avrupa: Türkiye'ye yakın); gerisi statik dosya. DO: `WebSocketPair`, `server.accept()`, mesaj → `manager.handle`, kapanış → `manager.disconnect`. Süpürme `setInterval(60 s)` DO açıkken çalışır; DO her açılışta bir kez `sweep()` çağırır.
- **RUSH saati:** `setTimeout` DO içinde çalışır; saat yalnızca odada bağlı oyuncu varken kurulduğu için DO o sırada zaten açık.
- **Rastgelelik:** `rooms.ts` `node:crypto` kullanmaya devam eder (testler onu taklit ediyor); Worker `nodejs_compat` bayrağıyla açılır.
- **Önbellek:** `apps/client/public/_headers` ile `/assets/*` bir yıl `immutable`; diğerleri Cloudflare'in varsayılan ETag doğrulaması.
- **Yayın:** `npm run deploy` = istemciyi derle + `wrangler deploy`. Kullanıcı bir kez Cloudflare hesabı açar ve `npx wrangler login` yapar (kendi tarayıcısında).

## Yükseltme yolu (şimdi yapılmayacak)
Ücretsiz sınır dar gelirse: WebSocket hibernation (`ctx.acceptWebSocket` + `serializeAttachment` ile koltuk bilgisini saklamak) ve `setWebSocketAutoResponse` ile ping'leri DO'yu uyandırmadan yanıtlamak. Daha da büyürse oda başına DO.

## Kurucuya bırakılanlar
- `wrangler.jsonc` ayrıntıları (uyumluluk tarihi, adlar), tsconfig ayrımı, smoke betiğinin iç yapısı.
- `nodejs_compat` altında `randomInt`/`randomBytes` çalışmazsa: `rooms.ts`'te Web Crypto'ya geçiş (testlerdeki `node:crypto` taklidi buna göre güncellenir).
