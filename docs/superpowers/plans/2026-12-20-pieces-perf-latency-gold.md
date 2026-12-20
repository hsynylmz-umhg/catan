# 3D yapılar, 2D mobil performans, gecikme, hızlı Altın seçimi — Uygulama Planı

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Kullanıcının 8, 4, 3 ve 7. maddeleri: 3D'de yapıların kime ait olduğu uzaktan okunsun ve oyuncuya tıklanınca o oyuncunun yapıları sarsılsın; 2D tahta telefonda akıcı olsun; tünel üzerinden gecikme azalsın; Altın vadisi seçimi tek dokunuşla bitsin.

**Architecture:** Dört bağımsız branch, hepsi `ui/trade-dock`'tan: `ui/pieces-3d`, `perf/board2d`, `perf/latency`, `ui/gold-pick`. Motor ve protokol değişmiyor; Altın için motor zaten `pickGold` alıyor (köy 1, kale 2 seçim).

**Tech Stack:** React 18 + zustand, three.js / react-three-fiber, SVG, Node + ws, vitest.

**Spec:** Kullanıcının mesajı (bu oturum): madde 8 "3D haritada oyuncuların bloklarını görmek zor oluyor, biraz belirginleştir ve oyuncu üzerine tıklayınca onun yapı binalarını kısa süreli sarssın"; madde 4 "2D modu mobil cihazlarda kasıyor"; madde 3 "geç etkileşim — tünel mi, nasıl aşarız"; madde 7 "oyuncu önüne kartları diz istediğini seçsin ve direkt elde etsin (kale varsa iki kart seçecek) ve bu seçim yapılarken arka planı blurlama".

## Global Constraints

- Her madde kendi branch'inde, `ui/trade-dock`'tan; push ve merge yok.
- Commit mesajları `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` ile biter.
- Yeni bağımlılık yok.
- `npm run typecheck` ve `npm test` her branch'te temiz.
- Arayüz metinleri `i18n.ts` içinde tr + en.

## Review Focus

- Altın: 2 seçim borcu olan oyuncu aynı kaynağı iki kez seçebilmeli (2 tahıl). → Görev 4 tarayıcı kontrolünde denenir.
- Altın: ikinci dokunuştan önce yanlış seçimi geri alabilmeli; gönderdikten sonra çift gönderim olmamalı. → Görev 4.
- 2D: kaydırma/yakınlaştırma sonrası tıklama hâlâ doğru köşeye/kenara gitmeli (dokunma ile sürükleme ayrımı). → Görev 2 tarayıcı kontrolü.
- 3D sarsma: yapısı olmayan oyuncuya tıklamak hata vermemeli; art arda tıklama animasyonu yeniden başlatmalı. → Görev 1.
- Gecikme: sıkıştırma açıkken eski istemciler ve testler aynı mesajları almalı. → Görev 3 e2e testleri.

---

### Task 1: 3D yapılar belirgin + oyuncuya tıklayınca sarsma (`ui/pieces-3d`)

**Files:**
- Modify: `apps/client/src/board/Scene3D.tsx` (yapı ve yol çizimi, ~1280-1340)
- Modify: `apps/client/src/store.ts` (yeni alan)
- Modify: `apps/client/src/hud/Players.tsx` (tıklama)
- Modify: `apps/client/src/styles.css` (`.pl` imleç/odak)

**Interfaces:**
- Produces: store alanı `shake: { seat: number; at: number } | null` ve `shakeSeat(seat: number): void`.

- [x] **Step 1:** Her köy/şehrin altına oyuncu renginde ince bir taban diski (köy r≈0.2, şehir r≈0.25, koyu kenarlı) ve yolları bir tık kalın çiz; disk `Drop` içinde, karo üstünden ~0.012 yukarıda (z-fighting olmasın).
- [x] **Step 2:** `Shake` sarmalayıcı: `useFrame` içinde `useStore.getState().shake` okur; `seat` eşleşir ve 900 ms geçmediyse grubu sönümlenen sinüsle (y-ekseni dönme + küçük zıplama) sallar, sonra sıfırlar. Re-render yok.
- [x] **Step 3:** `Players.tsx` bayrağına `onClick`/Enter/Space → `shakeSeat(p.seat)`; `tabIndex=0`, `title` ("Yapılarını göster").
- [x] **Step 4:** typecheck + test; tarayıcıda 3D demoda tıklayıp sarsıldığını gör.
- [x] **Step 5:** Commit.

### Task 2: 2D tahta mobil performansı (`perf/board2d`)

**Files:**
- Modify: `apps/client/src/board/Board2D.tsx`
- Modify: `apps/client/src/styles.css`

- [x] **Step 1:** Kaydırma/yakınlaştırma React state yerine `ref` + `requestAnimationFrame` ile doğrudan `<g transform>` yazsın (sürüklerken sıfır re-render).
- [x] **Step 2:** `Board2D` `memo` ile sarılsın; karo katmanı (karolar, clipPath'ler, arazi çizimleri, sayı pulları, limanlar) `useMemo` ile yalnızca tahta/tema değişince yeniden kurulsun.
- [x] **Step 3:** Dokunmatik cihazlarda (`@media (pointer: coarse)`): SVG filtreleri (`[filter]`), seçim halkalarının sonsuz "nefes" animasyonu ve `backdrop-filter` kapalı.
- [x] **Step 4:** Tarayıcıda ölç: sürükleme sırasında Board2D render sayısı ve kare süresi önce/sonra; seçim tıklamaları kaydırma sonrası doğru.
- [x] **Step 5:** typecheck + test, commit.

### Task 3: Gecikme azaltma (`perf/latency`)

**Files:**
- Modify: `apps/server/src/ws.ts`, `apps/server/src/app.ts`
- Test: `apps/server/src/e2e.test.ts`

- [x] **Step 1: Test:** e2e'de bağlanan soketin `ws.extensions` değeri `permessage-deflate` içersin.
- [x] **Step 2:** `WebSocketServer({ perMessageDeflate: { threshold: 1024 } })` — 10 KB'lık durum mesajları sıkışır, küçük mesajlar olduğu gibi gider.
- [x] **Step 3:** Statik dosyalar: `/assets/*` (hash'li) `Cache-Control: public, max-age=31536000, immutable`; `index.html` `no-cache`. Tekrar açılışta JS/GLB yeniden inmesin.
- [x] **Step 4:** rtt betiğiyle yerelde mesaj boyutu ve süre ölç (önce/sonra).
- [x] **Step 5:** typecheck + test, commit.

### Task 4: Hızlı Altın seçimi (`ui/gold-pick`)

**Files:**
- Modify: `apps/client/src/hud/Dialogs.tsx` (`GoldDialog` → `GoldPicker`)
- Modify: `apps/client/src/screens/Game.tsx` (render yeri)
- Modify: `apps/client/src/styles.css`, `apps/client/src/i18n.ts`

**Interfaces:**
- Consumes: `act({ type: 'pickGold', resources: ResourceBag })`, `view.sea.goldPicks[me.seat]` (köy 1, kale 2, toplam).

- [x] **Step 1:** `GoldPicker({ me, need })`: arka plan perdesi yok; tahtanın üstünde, alttaki el kartlarını ve yapı kutucuklarını kapatmayan bir şerit. Beş büyük kaynak kartı (ikon, ad, eldeki sayı). Dokunuş seçime ekler; seçim sayısı `need`'e ulaşınca anında `pickGold` gönderilir. `need > 1` iken seçilenler küçük çipler olarak görünür, çipe dokunmak geri alır. Gönderildikten sonra kartlar kilitli.
- [x] **Step 2:** Başlık: "Altın: n kaynak seç" (tr/en).
- [x] **Step 3:** Tarayıcıda `?demo=1&variant=sea&step=goldPick` ile: 2 seçim (aynı kaynak iki kez), geri alma, arka planın bulanık olmadığı ve el/yapı kutucuklarının göründüğü kontrol edilir.
- [x] **Step 4:** typecheck + test, commit.

## Sonuçlar

| Branch | Commit | Not |
|---|---|---|
| `ui/pieces-3d` | ef80aa2 | Renkli taban diski, yapılar %35 büyük, yollar kalın; şeride tıklama 0,9 sn sarsma (sahne içinden doğrulandı: 13° eğim). |
| `perf/board2d` | 5bda14b | Sürükleme başına JS 11,9 ms → 2,8 ms, kare medyanı 20,6 → 14,9 ms (masaüstü, büyük harita). Kaydırma sonrası seçim doğru. Tahta nesnesi mesajlar arasında korunuyor (3D de yararlanır). |
| `perf/latency` | 1a9cbb7 | Durum mesajı: klasik 10,6 KB → 2,6 KB, Denizciler 29 KB → 6,7 KB. `/assets` kalıcı önbellek. |
| `ui/gold-pick` | 072c79c | Perdesiz kart şeridi; 2 seçimde aynı kaynak iki kez, çipe dokunarak geri alma; yapı kutucukları salt okunur görünür. |
