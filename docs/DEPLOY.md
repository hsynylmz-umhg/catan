# Yayın Kılavuzu

> Ücretsiz ve önerilen yol Cloudflare'dir: aşağıdaki [Cloudflare](#cloudflare-önerilen-bedava) bölümüne bakın. Bu girişteki anlatım Node/Docker sürümünü kapsar.

Oyun tek bir Node.js servisidir: aynı port hem arayüzü hem WebSocket'i hem REST'i sunar.
Kalıcı veri tek bir SQLite dosyasıdır (`DATA_DIR/kervan.db`) — **kalıcı disk** bağlanmazsa
her yeniden yayında kayıtlı/duraklatılmış oyunlar silinir.

| Ortam değişkeni | Varsayılan | Açıklama |
|---|---|---|
| `PORT` | 3000 | HTTP + WebSocket portu |
| `DATA_DIR` | `./data` | SQLite dosyasının klasörü |
| `CLIENT_DIST` | otomatik | Derlenmiş istemci klasörü (Docker'da ayarlı) |

## Yerelde üretim modu
```bash
npm install
npm run build
npm start
```
Tarayıcı: http://localhost:3000

## Docker
```bash
docker build -t kervan-yolu .
docker run -p 3000:3000 -v kervan-data:/data kervan-yolu
```

## Cloudflare (önerilen, bedava)
Oyun bir Cloudflare **Worker** + tek bir **Durable Object** olarak çalışır: Worker arayüzü sunar,
`/ws` ve `/api` isteklerini Durable Object'e yönlendirir. Sunucu kodu Node sürümüyle aynıdır
(aynı `RoomManager`). Ücretsiz planda kredi kartı gerekmez. Worker adı: `cihangir`.

Kayıtlı oyunlar Durable Object'in kendi SQLite'ında tutulur (`data/kervan.db` değil).
Yerel geliştirme (`npm run dev`) ve Docker hâlâ Node + `data/kervan.db` kullanır.

1. **wrangler'ı bir kez kur** (`package.json`'da yok, depoyu şişirmesin diye proje dışında):
   ```bash
   npm install --prefix D:/kervan-tools wrangler
   export PATH="/d/kervan-tools/node_modules/.bin:$PATH"   # Git Bash; her oturumda
   ```
   PowerShell kullanıyorsan (`npm run deploy` için şart):
   ```powershell
   $env:Path = "D:\kervan-tools\node_modules\.bin;$env:Path"
   ```
   Alternatif: `npm i -g wrangler`.
2. **Ücretsiz Cloudflare hesabı aç** (https://dash.cloudflare.com/sign-up).
3. **Giriş yap** — kendi tarayıcında açılır:
   ```bash
   wrangler login
   ```
4. **Yayınla** (istemciyi derler, sonra `wrangler deploy` çalıştırır):
   ```bash
   npm run deploy
   ```
   Hesabında henüz workers.dev alt alanı yoksa ilk `wrangler deploy` bir tane kaydetmeni ister;
   istenen adı yazıp onaylaman yeterli.
5. **Adres:** `https://cihangir.<hesap-alt-alanı>.workers.dev`. `<hesap-alt-alanı>`, hesabının
   workers.dev alt alanıdır; Cloudflare panelinde (Workers & Pages) bir kez sen seçersin.
   Bu yüzden yalın `https://cihangir.workers.dev` mümkün değildir.
6. **Doğrula:**
   ```bash
   npm run smoke -- https://cihangir.<hesap-alt-alanı>.workers.dev
   ```
   Tüm adımlar `✓` olmalı.

**Ücretsiz plan sınırları** (günlük satırlar 00:00 UTC'de sıfırlanır; depolama toplam üst sınırdır, sıfırlanmaz):

| Kaynak | Sınır |
|---|---|
| İstek | 100.000 / gün |
| Durable Object süresi | 13.000 GB-sn / gün |
| SQLite satır okuma | 5 milyon / gün |
| SQLite satır yazma | 100.000 / gün |
| Depolama | 5 GB (toplam) |

Sınır aşılırsa ilgili işlemler hata verir (oyun o gün için durur); **ücret kesilmez**.
Ertesi gün 00:00 UTC'de kendiliğinden düzelir.

## Render.com (en az adım)
1. Projeyi GitHub'a gönder.
2. Render → New → **Web Service** → repoyu seç → Runtime: **Docker**.
3. **Disks** → Add Disk → Mount path `/data`, 1 GB. (Ücretsiz planda disk yoktur; disk için ücretli en küçük plan gerekir.)
4. Deploy. Render HTTPS ve WebSocket'i (wss) kendiliğinden sağlar.

## Fly.io
```bash
fly launch --no-deploy
fly volumes create kervan_data --size 1
```
`fly.toml` içine:
```toml
[mounts]
  source = "kervan_data"
  destination = "/data"
[http_service]
  internal_port = 3000
  force_https = true
```
```bash
fly deploy
```

## Notlar
- PWA kurulumu ve servis çalışanı yalnızca **HTTPS** üzerinde çalışır (localhost hariç).
- Tek kopya (instance) çalıştırın: oda durumu bellekte + SQLite'ta tutulur, yatay ölçekleme desteklenmez.
- Yedek: `kervan.db` dosyasını kopyalamak yeterlidir.
