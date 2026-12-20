# Gizli mod — Uygulama Planı

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Kurulumda herkes yerleşimlerini haritayı görmeden (körleme) koysun; kurulum bitince harita açılsın. Dört modda da seçilebilsin; Denizciler'de kurulumda iki tarafı su olan kıyı köşeleri pasif olsun.

**Architecture:** Oda ayarına `hidden` bayrağı (Hızlı başlangıç kalıbı). Gizleme sunucuda, `getView` içinde: `config.hidden && phase === 'setup'` iken kara karoları `barren`/sayısız, limanlar boş, eşkıya `-1`. Deniz karoları ve ada grupları açık kalır (köşe seçimi ve kurallar için). Kural: `setupVertexOk` Denizciler + Gizli iken yalnız bir kara karosuna dokunan köşeyi reddeder; istemci aynı motoru maskeli görünümle çalıştırdığı için aynı köşeleri önerir.

**Tech Stack:** TypeScript motor (`packages/shared`), Node sunucu, React istemci (2D SVG, 3D r3f), vitest.

**Spec:** Kullanıcı, madde 6: "Gizli … oyun başladığında herkes 2 yerleşimi koyana kadar haritayı bilemeyecek yani körleme koyacaklar (sadece oyun başı böyle). Bu mod hepsinde olsun ama denizciler modunda bitişik iki kenarın su olduğu bloğu pasif (bina konulmaz kıl)."

## Global Constraints

- Branch `mode/hidden`, `ui/trade-dock`'tan; push/merge yok.
- `npm run typecheck`, `npm test` temiz; commit sonu `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Metinler tr + en.

## Kararlar (benim yorumum)

- "Blok" = köşe: komşu 3 karodan en az 2'si su (ya da harita dışı) → kurulumda bina konmaz. Yalnız Gizli kurulumda; oyun içi kurallar değişmez.
- Kurulumun 2. turunda alınan başlangıç kaynakları olay günlüğünde görünür; bu, karoları kısmen ele verir. Kabul edildi.

## Review Focus

- Kurulum bitince (phase `main`) görünüm gerçek haritayı göstermeli; 2D/3D önbellekleri yeni tahtayı almalı. → Task 1 testi + Task 2 tarayıcı.
- Gizli olmayan oyunlar hiç etkilenmemeli. → Task 1 testi.
- Denizciler Gizli kurulumda her oyuncuya hâlâ yeterli köşe kalmalı. → Task 1 testi (ilk köşe listesi boş değil).
- Eski kayıtlı odalar (`hidden` alanı yok) açılmalı. → Task 1 sunucu varsayılanı.

---

### Task 1: Motor ve sunucu

**Files:** `packages/shared/src/types.ts`, `protocol.ts`, `engine/game.ts`, `engine/view.ts`, `engine/rules.ts`, `apps/server/src/rooms.ts`; testler `engine/hidden.test.ts`, `apps/server/src/rooms.test.ts`.

**Interfaces:**
- Produces: `GameConfig.hidden?: boolean`, `RoomConfig.hidden: boolean`, `export function mapHidden(s: { config: GameConfig; phase: Phase }): boolean`.

- [x] Test: gizli kurulum görünümünde kara karoları `barren` ve sayısız, `harbors` boş, `bandit === -1`; deniz karoları korunur; `phase = 'main'` iken ve gizli değilken gerçek tahta.
- [x] Test: Denizciler + Gizli kurulumda tek kara karosuna dokunan köşe `validOutpostVertices` içinde yok, gizli değilken var; liste boş değil.
- [x] Test (sunucu): ev sahibi `hidden: true` ayarlayabilir, boolean olmayan değer `badRequest`, oyun bu ayarla başlar.
- [x] Uygula, testleri geçir, commit.

### Task 2: İstemci

**Files:** `apps/client/src/screens/Lobby.tsx`, `screens/Game.tsx`, `board/Board2D.tsx`, `board/Board3D.tsx`, `board/Scene3D.tsx`, `i18n.ts`, `demo.ts`, `docs/RULES.md`.

- [x] Lobide "Gizli harita" anahtarı (tüm modlar).
- [x] Gizliyken 2D: arazi çizimi yok, karo ortasında "?"; 3D: süs (ağaç/kaya) yok. Oyunda "Gizli harita" rozeti.
- [x] Demo: `&hidden=1` (sea/knights demoları).
- [x] RULES.md'ye Gizli bölümü.
- [x] Tarayıcıda kurulumu gizli gör, kurulum sonrası açıldığını gör; commit.
