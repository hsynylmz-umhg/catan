# Cloudflare'de kalıcı yayın — Uygulama planı

> **Ajanlar için:** GEREKLİ ALT BECERİ: superpowers:subagent-driven-development (önerilen) ya da superpowers:executing-plans ile görev görev uygulanır. Adımlar `- [ ]` ile işaretlenir.

**Amaç:** Oyunu tünel yerine Cloudflare Workers + tek bir Durable Object üzerinde, bedava ve kalıcı olarak yayınlamak; Node sürümü yerelde ve testlerde aynen kalsın.

**Mimari:** `RoomManager` ve `Store` platformdan bağımsız hale gelir (`Sql` arayüzü). Node tarafı `node:sqlite` uyarlayıcısını, Cloudflare tarafı DO SQLite uyarlayıcısını kullanır. Worker `/ws` ve `/api/*` isteklerini tek DO'ya yollar, gerisini statik dosya olarak sunar.

**Teknoloji:** TypeScript, vitest, Node 22 `node:sqlite`, Cloudflare Workers, Durable Objects (SQLite), Workers Assets, wrangler 4 (≥ 4.20).

**Kaynak:** `docs/superpowers/specs/2026-12-20-cloudflare-hosting-design.md`

## Genel kısıtlar
- İstemci–sunucu protokolü değişmez: `/ws`, `/api/health`, `/api/rooms/:code`, `/api/history`, aynı `ClientMsg`/`ServerMsg`.
- `rooms.ts` tek kopya; Node ve Cloudflare aynı dosyayı kullanır. `rooms.ts` `node:crypto` kullanmaya devam eder.
- `db.ts`, `rooms.ts`, `rushClock.ts`, `transport.ts`, `api.ts` hiçbir `node:fs`/`node:path`/`node:module`/`node:sqlite`/`express`/`ws` içe aktarmaz.
- Tek DO adı: `idFromName('main')`, `locationHint: 'eeur'`.
- Çerçeve sınırı 64 KB (`64 * 1024`); kapatma kodu `CLOSE_REPLACED = 4000`.
- Workers Free plan: kart yok, ücretli özellik yok.
- Yeni bağımlılıklar yalnızca `apps/server` devDependencies: `wrangler@^4.20`, `@cloudflare/workers-types`.
- Her commit `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` ile biter. Push/merge kullanıcı söyleyince.

## İnceleme odağı
1. **DO yeniden başlarsa** (yeniden yayın, tahliye) süren oyun kaybolmamalı: istemci `resume` ile aynı koltuğa döner → Görev 3 smoke betiğinde "kopup yeniden bağlan" adımı.
2. **Küçük harfli oda kodu** `/api/rooms/abcde` büyük harfliyle aynı odayı bulmalı → Görev 2 `api.test.ts`.
3. **Bozuk, ikili ya da 64 KB'tan büyük çerçeve** sunucuyu düşürmemeli, `badRequest` dönmeli → Görev 2 `transport.test.ts`.
4. **RUSH saati DO içinde** kurulmalı: rush + hızlı başlangıçla başlayan oyunda `clock` mesajı `nextRollAt` sayısıyla gelmeli → Görev 3 smoke betiği.
5. **`BEGIN` yasak**: DO uyarlayıcısında `tx` `transactionSync` ile yapılmalı, iç içe çağrı olmamalı → Görev 4'te `wrangler dev` üzerinde smoke betiğinin oyun başlatma adımı (`onStart` bir `tx` açar).

---

### Görev 1: Platformdan bağımsız `Store`

**Dosyalar:**
- Değiştir: `apps/server/src/db.ts` (node içe aktarmaları ve `DatabaseSync` gider)
- Oluştur: `apps/server/src/db-node.ts`
- Değiştir: `apps/server/src/app.ts:8,45`, `apps/server/src/rooms.test.ts:7,61,358`, `apps/server/src/rushClock.test.ts:8,74`
- Test: `apps/server/src/db-node.test.ts`

**Arayüzler:**
- Üretir (db.ts):
  ```ts
  export type Row = Record<string, any>;
  export interface Sql {
    readonly label: string;                          // log için (dosya yolu ya da 'durable-object')
    exec(sql: string): void;                         // parametresiz, çok cümleli (şema)
    all(sql: string, ...params: unknown[]): Row[];
    run(sql: string, ...params: unknown[]): void;
    tx<T>(fn: () => T): T;                           // fn atarsa geri alır
    close(): void;
  }
  export class Store { constructor(sql: Sql); readonly file: string /* = sql.label */; /* mevcut metotlar aynı imzayla */ }
  export const SCHEMA: string;
  ```
  `get` gereken yerler `all(...)[0]` kullanır. `PRAGMA` cümleleri Store'dan çıkar (uyarlayıcının işi).
- Üretir (db-node.ts): `export function nodeSql(dataDir: string): Sql` (klasörü açar, `kervan.db`, WAL + `synchronous = NORMAL`, hazır cümle önbelleği, `BEGIN/COMMIT/ROLLBACK` ile `tx`), `export function openStore(dataDir: string): Store`.

- [ ] **Adım 1: Başarısız testi yaz** — `db-node.test.ts`:
  ```ts
  it('tx rolls back when fn throws', () => {
    const store = openStore(dir);
    expect(() => store.tx(() => { store.addChat('ABCDE', { seat: 0, name: 'a', text: 'x', ts: 1 }); throw new Error('boom'); })).toThrow('boom');
    expect(store.chat('ABCDE')).toEqual([]);
    store.close();
  });
  it('label is the db file path', () => { const s = openStore(dir); expect(s.file.endsWith('kervan.db')).toBe(true); s.close(); });
  it('db.ts imports nothing node-only', () => {
    const src = readFileSync(new URL('./db.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/from 'node:|require\(/);
  });
  ```
- [ ] **Adım 2:** `npx vitest run apps/server/src/db-node.test.ts` → FAIL (`openStore` yok).
- [ ] **Adım 3:** `db.ts`'i `Sql` alacak şekilde değiştir, `db-node.ts`'i yaz, dört çağıranı `openStore(dir)`'e çevir.
- [ ] **Adım 4:** `npm test` → 26 dosya geçer; `npm run typecheck` temiz.
- [ ] **Adım 5:** Commit: `Server: Store takes a small Sql interface; node:sqlite adapter moves to db-node.ts`

### Görev 2: Ortak taşıma yardımcıları ve tek `/api` yanıtlayıcısı

**Dosyalar:**
- Oluştur: `apps/server/src/transport.ts`, `apps/server/src/api.ts`
- Değiştir: `apps/server/src/ws.ts` (yardımcıları buradan alır; `describeDevice` ve `CLOSE_REPLACED` yeniden dışa aktarılmaz, çağıran yok), `apps/server/src/app.ts:51-64` (üç `/api` rotası + 404 → tek `app.use('/api', …)`)
- Test: `apps/server/src/transport.test.ts`, `apps/server/src/api.test.ts`

**Arayüzler:**
- Üretir (transport.ts):
  ```ts
  export const CLOSE_REPLACED = 4000;
  export const MAX_FRAME = 64 * 1024;
  export function describeDevice(ua: string): string;            // ws.ts'teki gövde aynen
  /** JSON metin çerçevesi → nesne; ikili, MAX_FRAME'den uzun ya da bozuksa undefined. */
  export function parseFrame(data: string | ArrayBuffer | Uint8Array): unknown | undefined;
  ```
  Çağıran `undefined` alınca `{ t: 'error', code: 'badRequest' }` gönderir (bugünkü davranış).
- Üretir (api.ts): `export function apiResponse(manager: RoomManager, path: string, params: URLSearchParams): { status: number; body: unknown }` — `path` `/api` öneki olmadan (`/health`, `/rooms/ABCDE`, `/history`). `history` limiti: sayı değilse 20, değilse 1..100'e sıkıştırılır. Bilinmeyen yol `404 { error: 'notFound' }`, oda yoksa `404 { error: 'roomNotFound' }`.

- [ ] **Adım 1: Başarısız testleri yaz.**
  ```ts
  // transport.test.ts
  expect(parseFrame('{"t":"ping"}')).toEqual({ t: 'ping' });
  expect(parseFrame('{bad')).toBeUndefined();
  expect(parseFrame(new Uint8Array([1, 2]))).toBeUndefined();
  expect(parseFrame('"' + 'x'.repeat(MAX_FRAME) + '"')).toBeUndefined();
  expect(describeDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1')).toBe('iPhone · Safari');
  // api.test.ts  (gerçek RoomManager + openStore(tmp), bir oda create ile açılır, kodu `code`)
  expect(apiResponse(m, '/health', new URLSearchParams())).toEqual({ status: 200, body: { ok: true } });
  expect(apiResponse(m, `/rooms/${code.toLowerCase()}`, q()).status).toBe(200);
  expect(apiResponse(m, '/rooms/ZZZZZ', q())).toEqual({ status: 404, body: { error: 'roomNotFound' } });
  expect(apiResponse(m, '/nope', q())).toEqual({ status: 404, body: { error: 'notFound' } });
  expect(apiResponse(m, '/history', q('limit=999')).status).toBe(200); // 100'e sıkışır, hata yok
  ```
- [ ] **Adım 2:** `npx vitest run apps/server/src/transport.test.ts apps/server/src/api.test.ts` → FAIL.
- [ ] **Adım 3:** İki dosyayı yaz; `ws.ts` ve `app.ts`'i bunları kullanacak şekilde sadeleştir.
- [ ] **Adım 4:** `npm test` (e2e dahil) geçer; `npm run typecheck` temiz.
- [ ] **Adım 5:** Commit: `Server: shared frame parsing, device label and /api responder for both transports`

### Görev 3: Uçtan uca smoke betiği (Node'a karşı doğrulanmış)

**Dosyalar:**
- Oluştur: `scripts/smoke.mjs`
- Değiştir: kök `package.json` → `"smoke": "node scripts/smoke.mjs"`

**Arayüzler:**
- Üretir: `node scripts/smoke.mjs <baseUrl>` (ör. `http://localhost:3000`, `http://127.0.0.1:8787`, `https://…workers.dev`). Global `WebSocket` ve `fetch` (Node ≥ 22) kullanır, bağımlılık yok. Her adımda `✓ <adım>` yazar; ilk hatada mesajla `exit 1`, hepsi geçince `exit 0`. 15 s genel zaman aşımı.
- Adımlar (sırayla):
  1. `GET /api/health` → `{ ok: true }`.
  2. `GET /` → 200 ve gövdede `<div id="root"` (istemci derlenmişse; derlenmemişse bu adım `skip` yazar — Node'da `clientDist` yoksa).
  3. A soketi `create {name:'Smoke A'}` → `joined`, `code` ve `token` saklanır.
  4. B soketi `join {code, name:'Smoke B'}` → `pending`; A'ya gelen `room.requests[0].id` ile `approve` → B `joined`.
  5. A `config {variant:'rush', quickStart:true}` → `room`; A `start` → iki sokete de `state`, ardından `clock` ve `typeof nextRollAt === 'number'`.
  6. `GET /api/rooms/<kod küçük harf>` → 200, `status: 'playing'`.
  7. A soketini kapat; yeni soketle `resume {code, token}` → `joined`, aynı `seat`.
  8. İki soketi de `leave` ile kapat.

- [ ] **Adım 1:** Betiği yaz.
- [ ] **Adım 2:** `npm run build && npm start` (ayrı terminal / arka plan), sonra `npm run smoke -- http://localhost:3000` → tüm adımlar `✓`, çıkış 0.
- [ ] **Adım 3:** Sunucuyu durdur; betiği kapalı adrese çalıştır → çıkış 1 ve anlaşılır hata.
- [ ] **Adım 4:** Commit: `Smoke test: one script that plays a lobby to a rush start and a resume against any deployed URL`

### Görev 4: Worker + Durable Object

**Dosyalar:**
- Oluştur: `apps/server/src/worker.ts`, `apps/server/src/sqlite-do.ts`, `apps/server/wrangler.jsonc`, `apps/server/tsconfig.worker.json`
- Değiştir: `apps/server/tsconfig.json` (`exclude`: `src/worker.ts`, `src/sqlite-do.ts`), `apps/server/package.json` (devDependencies + `"cf:dev": "wrangler dev"`, `"cf:deploy": "wrangler deploy"`), kök `package.json` (`typecheck` sonuna `&& tsc -p apps/server/tsconfig.worker.json`; `"deploy": "npm run build -w @kervan/client && npm run cf:deploy -w @kervan/server"`), `.gitignore` (`.wrangler/`)

**Arayüzler:**
- Tüketir: `Store`, `Sql` (Görev 1), `parseFrame`, `describeDevice`, `CLOSE_REPLACED`, `apiResponse` (Görev 2), `RoomManager`, `Client` (rooms.ts).
- Üretir (sqlite-do.ts): `export function doSql(storage: DurableObjectStorage): Sql` — `exec` → `storage.sql.exec(sql)`; `all` → `storage.sql.exec(sql, ...p).toArray()`; `run` → `exec(...)` imleci tüketilerek; `tx` → `storage.transactionSync(fn)`; `close` boş; `label = 'durable-object'`.
- Üretir (worker.ts):
  ```ts
  export interface Env { GAME: DurableObjectNamespace<GameServer>; ASSETS: Fetcher }
  export class GameServer extends DurableObject<Env> { fetch(req: Request): Promise<Response> }
  export default { fetch(req: Request, env: Env): Promise<Response> };
  ```
  - Varsayılan `fetch`: yol `/ws` ya da `/api/` ile başlıyorsa `env.GAME.get(env.GAME.idFromName('main'), { locationHint: 'eeur' }).fetch(req)`; değilse `env.ASSETS.fetch(req)`.
  - `GameServer` kurucusu: `new Store(doSql(ctx.storage))`, `new RoomManager(store, { log: console.log })`, bir kez `manager.sweep()`, `setInterval(sweep, 60_000)` (try/catch, hata log'a).
  - `/ws`: `Upgrade: websocket` değilse 426. `new WebSocketPair()`, `server.accept()`; `Client` = ws.ts'tekinin aynısı (`send` yalnızca `readyState === 1` iken, `close` → `server.close(CLOSE_REPLACED, 'replaced')`, `device` = `describeDevice(user-agent)`); `message` → `parseFrame` → `manager.handle` ya da `badRequest`; `close`/`error` → `manager.disconnect(client)` (bir kez). `new Response(null, { status: 101, webSocket: client })`.
  - `/api/*`: `apiResponse(manager, path.slice(4), url.searchParams)` → `Response.json(body, { status })`.
- `wrangler.jsonc` değerleri: `"name": "kervan-yolu"`, `"main": "src/worker.ts"`, `"compatibility_date": "2026-12-01"`, `"compatibility_flags": ["nodejs_compat"]`, `"assets": { "directory": "../client/dist", "binding": "ASSETS", "not_found_handling": "single-page-application", "run_worker_first": ["/ws", "/api/*"] }`, `"durable_objects": { "bindings": [{ "name": "GAME", "class_name": "GameServer" }] }`, `"migrations": [{ "tag": "v1", "new_sqlite_classes": ["GameServer"] }]`. `@kervan/shared` paketi `src/index.ts`'e işaret ettiği için wrangler doğrudan paketler; alias gerekmez.

- [ ] **Adım 1:** `npm install -D -w @kervan/server wrangler@^4.20 @cloudflare/workers-types` (kullanıcıdan indirme onayı alındıktan sonra).
- [ ] **Adım 2:** Dosyaları yaz.
- [ ] **Adım 3:** `npm run typecheck` temiz (worker tsconfig dahil); `npm test` geçer.
- [ ] **Adım 4:** `npm run build -w @kervan/client`, sonra arka planda `npm run cf:dev -w @kervan/server`; `npm run smoke -- http://127.0.0.1:8787` → tüm adımlar `✓`. `randomInt`/`randomBytes` hatası çıkarsa tasarımdaki yedek plan (Web Crypto) uygulanır.
- [ ] **Adım 5:** `wrangler dev`'i durdurup yeniden başlat; `npm run smoke` tekrar geçer (DO SQLite kalıcı, yerel `.wrangler/state`).
- [ ] **Adım 6:** Tarayıcıda `http://127.0.0.1:8787`: ana sayfa açılır, bir oda kurulur, konsolda hata yok, `/assets/*` yanıtında `Cache-Control: public, max-age=31536000, immutable` (Görev 5'ten önce yoksa not düşülür).
- [ ] **Adım 7:** Commit: `Cloudflare: Worker serves the client and routes /ws and /api to one Durable Object running the same RoomManager on DO SQLite`

### Görev 5: Önbellek başlıkları, belgeler, ilk yayın

**Dosyalar:**
- Oluştur: `apps/client/public/_headers` (`/assets/*` → `Cache-Control: public, max-age=31536000, immutable`)
- Değiştir: `docs/DEPLOY.md` (en üste "Cloudflare (önerilen, bedava)" bölümü: hesap aç, `npx wrangler login`, `npm run deploy`, ücretsiz sınırlar tablosu, sınır aşılınca ne olur, `npm run smoke -- <adres>` ile doğrulama; Render bölümündeki "önerilen" ibaresi kalkar), `README.md` yayın satırı varsa ona bağlantı.

- [ ] **Adım 1:** Dosyaları yaz; `npm run build -w @kervan/client` sonrası `apps/client/dist/_headers` var.
- [ ] **Adım 2:** `wrangler dev` ile `/assets/<herhangi>.js` yanıt başlığını kontrol et → `immutable`.
- [ ] **Adım 3:** Commit: `Docs: Cloudflare deploy guide; long cache for hashed assets`
- [ ] **Adım 4 (kullanıcı):** Cloudflare hesabı açar, `npx wrangler login` ile kendi tarayıcısında giriş yapar. (Hesap ve giriş kullanıcıya ait; ajan yapmaz.)
- [ ] **Adım 5 (kullanıcı "yayınla" dedikten sonra):** `npm run deploy` → çıktıdaki `https://kervan-yolu.<hesap>.workers.dev`; `npm run smoke -- <bu adres>` → hepsi `✓`. Adres kullanıcıya bildirilir.
