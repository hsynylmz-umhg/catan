# Muhafızlar (Şehir ve Şövalye) Modu Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mallar, şehir gelişimi, metropol, sur, muhafızlar, istila ve 54 gelişim kartıyla `variant: 'knights'` modu.

**Architecture:** Kurallar `engine/knights/` altında modüllere bölünür (zar ve üretim, istila, gelişim, muhafız, gelişim kartları, bekleyen kararlar). Başka oyuncunun seçim yapması gereken her durum tek bir **bekleyen karar kuyruğu** (`knights.pending`) ile yürür: kuyruğun başındaki koltuk `resolve` gönderene kadar başka eylem geçmez. `game.ts` yalnız yönlendirir. Sunucu olay zarını da kriptografik üreteçle atar.

**Tech Stack:** TypeScript, vitest, React 18, three/drei, Blender MCP.

**Spec:** `docs/superpowers/specs/2026-12-11-modes-and-polish.md` (bölüm F ve "Ortak kurallar")

## Global Constraints
- Dal: `mode/knights`, `mode/sea` dalından açılır. Bitince `git push -u origin mode/knights`.
- Lobide `variant` seçicisine **Muhafızlar** eklenir; RUSH ve Seferler ile birleştirilemez; `quickStart` yok sayılır (mod kendi kurulumunu kullanır). **Zar yalnız sanal** (`dice: 'digital'`): yüz yüze zar knights'ta reddedilir, knights seçilince zar `digital` olur (RUSH gibi; olay zarının elle girilme yolu yok).
- Hedef 13 (izinli 10–16). Fermanlar, `strongestGuard` ve `levy` bu modda yoktur.
- İstila yolu 7 adım. Gelişim kartı el sınırı 4 (puan kartları hariç). Sur: 2 taş, en çok 3, el sınırına +2. Muhafız: her seviyeden 2.
- Ücretler: muhafız `{ fiber: 1, ore: 1 }`, yükseltme `{ fiber: 1, ore: 1 }`, etkinleştirme `{ grain: 1 }`, sur `{ stone: 2 }`, gelişim seviyesi n → n adet ilgili mal.
- Kart adları tema bağımsızdır (spec F tablosu). Mal ve istila adları temaya göredir.
- **Kural doğrulama (Task 1'in ilk adımı):** yayımlanmış şehir/şövalye genişlemesi kural kitabı (catan.com PDF) ile spec F'nin her maddesi karşılaştırılır. Fark varsa kural kitabı esas alınır; fark ve karar `docs/RULES.md`'ye ve bu planın sonuna "Doğrulama notları" olarak yazılır. Özellikle bakılacaklar: malların banka takas oranı ve takastan mal alınabilmesi, Kaçak ile gelen muhafızın etkinliği, Kadı'nın ilk saldırıdan önce oynanıp oynanamayacağı, 5. kart kendi turunda çekilirse hemen oynanabilir mi, 5–6 oyunculu harita için deste farkı. (Doğrulanmış: olay zarı üretimden önce çözülür; kapı kartları 7'de de çekilir; Simya yalnız üretim zarlarını belirler, olay zarı yine atılır.) **Yanıtlar ve kararlar: planın sonundaki "Doğrulama notları".**

## Review Focus
1. **Haritada hiç etkin muhafız yokken saldırı:** savunma 0; güç > 0 ise şehir kaybı en düşük katkılılara (herkes 0) uygulanır; güç 0 ise kimse ödül/kart almaz. → Task 3 testleri `attack with no knights and no cities changes nothing`, `everyone at zero loses a city when barbarians win`.
2. **Yalnız metropolü olan oyuncu:** kaybedenler kümesine girmez, şehir kaybetmez. → Task 3 testi `a player with only metropolises is spared`.
3. **Kart çekince el 5 olur** (doğrulama notu 4): kart **başka oyuncunun turunda** çekildiyse çeken hemen bir kart seçip atar (puan kartları sayılmaz; `discardProgress`) ve o ana kadar sıradaki oyuncu bekler. **Kendi turunda** çekilen 5. kart elde kalabilir ve oynanabilir; ama el ≤ 4 olmadan `endTurn` kabul edilmez. → Task 2 testleri `drawing a fifth progress card on another player's turn asks the drawer to discard one`, `on your own turn you may hold five cards but must be down to four to end the turn`.
4. **Yerinden edilen muhafızın gideceği yer yok:** muhafız kaldırılır. → Task 5 testi `a displaced knight with no free connected vertex is removed`.
5. **Metropolü 5. seviyede almak:** yalnız sahibi o yolda 5'in altındaysa el değiştirir. → Task 4 testi `level 5 takes the metropolis only from a holder below 5`.

---

### Task 1: Kural doğrulama, durum sözleşmesi, kurulum, sunucu kabulü

**Files:**
- Create: `packages/shared/src/knights.ts` (tipler, sabitler, kart listeleri; `types.ts` bunu yeniden dışa aktarır)
- Modify: `packages/shared/src/types.ts` (`GameState.knights?`, `Step` += `'pending'`, `Action` ve `GameEvent` genişlemeleri)
- Create: `packages/shared/src/engine/knights/setup.ts`
- Modify: `packages/shared/src/engine/game.ts` (knights `createGame` + kurulum yönlendirmesi)
- Modify: `apps/server/src/rooms.ts` (variant `knights`; dokunulmamış hedef 13; diğer modlarla birleşme yok)
- Test: `packages/shared/src/engine/knights/setup.test.ts`, `apps/server/src/rooms.test.ts`

**Interfaces:**
- Produces (`knights.ts`):
  ```ts
  type Commodity = 'paper' | 'cloth' | 'coin';          // orman, yayla, maden
  type Track = 'trade' | 'politics' | 'science';         // cloth, coin, paper
  const TRACK_COMMODITY: Record<Track, Commodity> = { trade: 'cloth', politics: 'coin', science: 'paper' };
  type EventFace = 'barbarian' | Track;                  // zar yüzleri: barbarian ×3, her Track ×1
  type ProgressCard =
    | 'alchemy' | 'inventor' | 'crane' | 'engineer' | 'irrigation' | 'medicine' | 'mining' | 'printing' | 'roadwork' | 'smith'
    | 'harborTrade' | 'masterMerchant' | 'merchant' | 'merchantFleet' | 'resourceMonopoly' | 'commodityMonopoly'
    | 'judge' | 'constitution' | 'deserter' | 'envoy' | 'intrigue' | 'saboteur' | 'spy' | 'commander' | 'wedding';
  const PROGRESS_DECKS: Record<Track, Partial<Record<ProgressCard, number>>>; // spec F tablosundaki adetler, her deste 18
  interface KnightPiece { owner: Seat; level: 1 | 2 | 3; active: boolean; activatedTurn: number | null; promotedTurn: number | null }
  type Pending =
    | { seat: Seat; kind: 'discardProgress' }
    | { seat: Seat; kind: 'pickDeck' }
    | { seat: Seat; kind: 'aqueduct' }                                      // 1 kaynak seç
    | { seat: Seat; kind: 'loseCity' }                                      // istila: kendi şehrini seç
    | { seat: Seat; kind: 'placeMetropolis'; track: Track }
    | { seat: Seat; kind: 'takeFromHand'; from: Seat; count: number }       // Baş Tüccar
    | { seat: Seat; kind: 'giveCards'; to: Seat; count: number }           // Düğün
    | { seat: Seat; kind: 'giveCommodity'; to: Seat }                       // Liman Ticareti
    | { seat: Seat; kind: 'removeKnight'; for: Seat }                       // Kaçak
    | { seat: Seat; kind: 'relocateKnight'; level: 1 | 2 | 3; from: number } // yerinden edilme
    | { seat: Seat; kind: 'halveHand'; count: number };                     // Sabotajcı
  interface KnightsState {
    event: EventFace | null;
    barbarian: number;                                   // 0..7
    attacks: number;                                     // > 0 ise eşkıya etkin
    commodities: Record<Seat, Record<Commodity, number>>;
    levels: Record<Seat, Record<Track, number>>;         // 0..5
    metropolis: Record<Track, number | null>;            // vertex
    walls: number[];                                     // surlu şehir köşeleri
    knights: Record<number, KnightPiece>;                // vertex -> muhafız
    decks: Record<Track, ProgressCard[]>;                // gizli
    hands: Record<Seat, ProgressCard[]>;                 // sahibine açık
    vp: Record<Seat, { saviour: number; cards: number }>;
    merchant: { hex: number; owner: Seat } | null;
    turnFx: { crane: boolean; fleet: (Resource | Commodity) | null; medicine: boolean; freeRoads: number; freeWalls: number; freePromotions: number; fixedDice: [number, number] | null };
    pending: Pending[];
  }
  ```
  - Kurulum: 1. tur köy + yol; 2. tur **şehir** + 1 yol; şehrin her üretken komşu peteği için 1 kaynak (mal yok).
  - `GameEvent` (bu dal boyunca eklenecek, hepsi burada tanımlanır): `eventDie`, `barbarianMoved`, `barbarianAttack {strength, defense, won, losers, saviour}`, `commodityProduced`, `aqueduct`, `improved`, `metropolis`, `wallBuilt`, `knightBuilt/Promoted/Activated/Moved/Displaced/Removed`, `banditChased`, `progressDrawn` (kart adı yalnız çekene görünür), `progressPlayed`, `merchantPlaced`.

- [ ] **Step 1: Kural doğrulama** — kural kitabını oku, spec F ile karşılaştır, "Doğrulama notları"nı bu plana ve `docs/RULES.md` taslağına yaz. Commit: `git commit -m "Wardens rules cross-check notes"`.
- [ ] **Step 2: Failing tests** — `knights setup places a city in round 2 and pays 1 per hex`; `knights games use three 18-card progress decks and no decrees`; `knights target defaults to 13`; sunucu: `knights cannot be combined with rush or sea`.
- [ ] **Step 3: Run → FAIL, implement, run** `npm test` → PASS.
- [ ] **Step 4: Commit** — `git commit -m "Wardens state, setup and lobby option"`

### Task 2: Zarlar, olay zarı, üretim, mallar, su kemeri, kart çekme

**Files:**
- Create: `packages/shared/src/engine/knights/roll.ts`
- Modify: `packages/shared/src/types.ts` (`roll` eylemi knights'ta `{ type: 'roll'; dice?: [number, number]; event?: EventFace }`; `discard` eylemine `commodities?`; `resolve` eylemi)
- Test: `packages/shared/src/engine/knights/roll.test.ts`

**Interfaces:**
- Produces: `applyKnightsRoll(st, seat, dice, event, ev)`. Sıra: (1) olay zarı: `event === 'barbarian'` → `barbarian += 1`, 7 olursa Task 3'ün `resolveAttack`; kapı yüzünde, sıradaki oyuncudan başlayarak, o yolda seviyesi ≥ 1 ve `dice[0] <= seviye + 1` olan herkes o desteden 1 kart çeker (toplam 7 olsa da; deste boşsa çekilmez). El 4'ü geçerse (puan kartları hariç): çeken **sırası gelen oyuncu değilse** `pending` += `discardProgress`; sırası gelen oyuncu 5 kartı tutabilir, ama el ≤ 4 olmadan `endTurn` reddedilir (doğrulama notu 4). (2) toplam ≠ 7 ise üretim: köy 1 kaynak; şehir tarla/taş ocağında 2 kaynak, orman/yayla/madende 1 kaynak + 1 mal; toplam 7 ise kart atma (el = kaynak + mal; sınır 7 + 2 × sur) ve eşkıya yalnız `attacks > 0` ise taşınır. Su kemeri: ilim ≥ 3 olan, toplam ≠ 7 iken hiçbir kaynak **ve** hiçbir mal almadıysa `pending` += `aqueduct`. `turnFx.fixedDice` varsa üretim zarları odur (olay zarı yine atılır; kapı denetimindeki kırmızı zar da Simya ile seçilen kırmızı değerdir).
  - `resolve` eylemi: `{ type: 'resolve'; choice: ResolveChoice }`; `ResolveChoice` = `{ card: ProgressCard }` | `{ track: Track }` | `{ resources: ResourceBag; commodities: Record<Commodity, number> }` | `{ vertex: number }` | `{ commodity: Commodity }` | `{ resource: Resource }`.

- [ ] **Step 1: Failing tests**
  - `the event die resolves before production` (kapı kartı + 7 aynı zarda: kart çekilir, sonra kart atma)
  - `cities on forest, pasture and mine produce a resource and a commodity`
  - `cities on fields and hills produce two resources`
  - `a 7 asks for discards counting commodities, with +2 per wall`
  - `the bandit does not move before the first attack`
  - `a gate draws for players whose level reaches the red die`
  - `drawing a fifth progress card on another player's turn asks the drawer to discard one`
  - `on your own turn you may hold five cards but must be down to four to end the turn`
  - `aqueduct gives a chosen resource when a roll pays nothing`
- [ ] **Step 2: Run → FAIL. Step 3: Implement. Step 4:** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "Wardens dice, commodities and progress draws"`

### Task 3: İstila saldırısı

**Files:**
- Create: `packages/shared/src/engine/knights/barbarians.ts`
- Test: `packages/shared/src/engine/knights/barbarians.test.ts`

**Interfaces:**
- Produces: `resolveAttack(st, ev): void` — güç = şehir sayısı (metropollü şehir de bir kez sayılır); savunma = etkin muhafız seviyeleri toplamı. Savunma ≥ güç: en büyük katkı tek ise `vp[seat].saviour += 1` (Koruyucu kartları sınırlı: toplam `saviourCap(oyuncu sayısı)` = 6, 5–6 oyuncuda 8; hepsi dağıtıldıysa kimse almaz); eşitse eşit olanların her biri için `pending` += `pickDeck` (katkı 0 ise kimse). Güç > savunma: metropol dışı şehri olan oyuncular arasında katkısı en düşük olanların her biri `pending` += kendi şehrini seçme (`Pending` türü `loseCity`); seçilen şehir köy olur, suru kalkar. Sonra tüm muhafızlar etkisiz, `barbarian = 0`, `attacks += 1`.

- [ ] **Step 1: Failing tests** — `attack with no knights and no cities changes nothing`; `defenders win on a tie and the single top defender becomes saviour`; `saviour cards run out after six (eight with five or six players)`; `tied top defenders each pick a deck`; `everyone at zero loses a city when barbarians win`; `a player with only metropolises is spared`; `a lost city loses its wall`; `all knights go inactive and the bandit wakes after the first attack`.
- [ ] **Step 2: Run → FAIL, implement, run** → PASS. **Step 3: Commit** — `git commit -m "Barbarian attacks"`

### Task 4: Şehir gelişimi, metropol, sur, mal takası, puanlar

**Files:**
- Create: `packages/shared/src/engine/knights/improve.ts`
- Modify: `packages/shared/src/engine/rules.ts` (`publicPoints` knights: köy 1, şehir 2, metropol +2, `saviour`, açık puan kartları, tüccar +1, En Uzun Güzergâh +2; `bankRate` mallar)
- Modify: `packages/shared/src/types.ts` (`Action` += `{ type: 'improve'; track: Track }`, `{ type: 'buildWall'; vertex: number }`, `bankTrade` knights'ta `give`/`want` kaynak ya da mal)
- Test: `packages/shared/src/engine/knights/improve.test.ts`

**Interfaces:**
- Produces: `improve` → seviye + 1, ücret yeni seviye kadar mal (Vinç etkinse 1 eksik, 1. seviye bedava olabilir; Vinç tek kullanımlık), seviye 1–3 için en az bir şehir şart; **seviye 4 ve 5 için ya o yolun metropolü zaten oyuncuda olmalı ya da metropol olmayan bir şehri olmalı** (doğrulama notu 7; ör. 4. seviyede o yolun metropolünü tutan, başka sade şehri olmasa da 5'e çıkabilir), en çok 5. Şehri olmayan (hepsini kaybetmiş) oyuncu gelişim alamaz, ama seviyelerini korur. 4'e ilk çıkan → `pending` += `placeMetropolis` (kendi metropol olmayan şehri); 5'e çıkan, sahibi 5'in altındaysa metropolü alır. `buildWall` kendi şehrinin altına, şehir başına 1, en çok 3. Mal banka takası (doğrulama notu 1): mal 4:1 (genel 3:1 limanda 3:1) herhangi bir kaynak ya da mal karşılığında; özel 2:1 limanlar mallara uygulanmaz; kaynakla mal alınabilir (4:1 / 3:1 / o kaynağın özel limanında 2:1); ticaret ≥ 3 → **aynı türden** mallarda 2:1 (yalnız mallar, karşılığı herhangi bir kaynak ya da mal); Tüccar Filosu → seçilen tek türde (kaynak ya da mal) 2:1; tüccar petek kaynağında 2:1.

- [ ] **Step 1: Failing tests** — `improving costs commodities equal to the new level and needs a city`; `levels 4 and 5 need a metropolis-free city unless the seat already holds that metropolis` (4. seviyede metropolü tutan, sade şehri olmadan 5'e çıkabilir; metropolü tutmayan ve sade şehri olmayan 4'e/5'e çıkamaz); `first to level 4 places a metropolis`; `level 5 takes the metropolis only from a holder below 5`; `walls go under own cities, at most 3`; `trade level 3 trades commodities 2:1`; `points include metropolis, saviour, printed cards and the merchant`.
- [ ] **Step 2: Run → FAIL, implement, run** → PASS. **Step 3: Commit** — `git commit -m "City improvements, metropolis and walls"`

### Task 5: Muhafızlar

**Files:**
- Create: `packages/shared/src/engine/knights/knights.ts`
- Modify: `packages/shared/src/engine/rules.ts` (`roadSpotOk` ve `routeLength`: rakip muhafızı köşeyi keser; köy için `distanceOk` muhafızlı köşeyi dolu sayar)
- Modify: `packages/shared/src/types.ts` (`Action` += `buildKnight {vertex}`, `promoteKnight {vertex}`, `activateKnight {vertex}`, `moveKnight {from, to}`, `displaceKnight {from, target}`, `chaseBandit {from, hex}`)
- Test: `packages/shared/src/engine/knights/knights.test.ts`

**Interfaces:**
- Produces: kurma: kendi yoluna değen boş köşe (köy mesafe kuralı yok), seviye 1, etkisiz. Yükseltme: seviye 2 serbest, 3 için siyaset ≥ 3; aynı muhafız turda bir kez; etkin/etkisiz durumu değişmez; sınır her seviyeden 2. Etkinleştirme: buğday (kurulduğu tur da etkinleşebilir ama o tur eylem yapamaz). Eylemler (etkin + `activatedTurn !== turn`, sonra etkisiz): taşıma (kendi yollarıyla bağlı boş köşe; kendi parçalarının, kendi muhafızlarının üstünden geçebilir), yerinden etme (bağlı, daha düşük seviyeli rakip muhafız; yerinden eden o köşeye geçer ve **etkisizleşir**; yerinden edilen **durumunu korur**, sahibi `relocateKnight` kararıyla onu eski köşesine kendi yollarıyla bağlı boş bir köşeye koyar, yer yoksa kaldırılır), eşkıyayı kovma (`attacks > 0`, her seviye; muhafız eşkıyanın peteğine değer; eşkıyayı taşı + çal). Kendi muhafızının durduğu köşeye köy kurulamaz (önce muhafız taşınmalı); muhafız komşu köşeler için mesafe kuralını etkilemez.
- `knightSpots`, `promotableKnights`, `activatableKnights`, `knightMoves(s, seat, from)`, `displaceTargets`, `chaseHexes` yardımcıları.

- [ ] **Step 1: Failing tests** — `knights stand on empty vertices connected to own roads`; `mighty knights need politics level 3`; `a knight activated this turn cannot act`; `moving uses own roads only`; `displacing needs a weaker knight and lets its owner relocate it` (yerinden eden etkisiz olur, yerinden edilen durumunu korur); `a displaced knight with no free connected vertex is removed`; `chasing the bandit moves it and steals`; `knights cut opponents' roads and routes`.
- [ ] **Step 2: Run → FAIL, implement, run** → PASS. **Step 3: Commit** — `git commit -m "Knights: build, promote, activate and act"`

### Task 6: Gelişim kartları — oynama kuralları ve İlim destesi

**Files:**
- Create: `packages/shared/src/engine/knights/progress.ts` (oynama çerçevesi + İlim kartları)
- Modify: `packages/shared/src/types.ts` (`Action` += `{ type: 'playProgress'; card: ProgressCard; args?: ProgressArgs }`)
- Test: `packages/shared/src/engine/knights/progress.test.ts`

**Interfaces:**
- Produces: `ProgressArgs` = `{ dice?: [number, number]; hexes?: [number, number]; resource?: Resource; commodity?: Commodity; seat?: Seat; hex?: number; edge?: number; vertex?: number; track?: Track; give?: Partial<Record<Seat, Resource>> }`. Çerçeve: yalnız sıradaki oyuncu, `actions` adımında (Simya yalnız `roll` adımında), tur başına sınır yok; oynanan kart kendi destesinin **altına** gider. Puan kartları (`printing`, `constitution`) çekildiği an açılır ve elden çıkar.
- İlim etkileri spec F tablosundaki gibi: `alchemy` (`turnFx.fixedDice`; seçilen kırmızı değer kapı denetiminde de kullanılır), `inventor` (2, 12, 6, 8 dışı iki pulu değiştir; eşkıyalı petek de olabilir), `crane` (bir sonraki tek gelişim 1 mal ucuz; iki Vinç birikmez), `engineer` (`freeWalls = 1`), `irrigation` (binana komşu her tarla için 2 buğday; şehir ikiye katlamaz), `medicine` (tek şehir için 2 demir + 1 buğday; birikmez), `mining` (madende aynı), `roadwork` (`freeRoads = 2`), `smith` (`freePromotions = 2`: iki ayrı muhafız birer seviye, etkin ya da etkisiz; güçlü → usta için yine siyaset ≥ 3 gerekir; usta muhafız zaten en üst seviyededir).

- [ ] **Step 1: Failing tests** — her kart için bir test (adı `science: <kart> …`) + `progress cards go to the bottom of their deck`, `victory point cards reveal on draw and do not count toward the hand limit`, `alchemy only before rolling`.
- [ ] **Step 2: Run → FAIL, implement, run** → PASS. **Step 3: Commit** — `git commit -m "Progress card framework and science deck"`

### Task 7: Ticaret destesi ve tüccar

**Files:**
- Modify: `packages/shared/src/engine/knights/progress.ts`
- Test: `packages/shared/src/engine/knights/progress.test.ts`

**Interfaces:**
- Produces: `harborTrade` (`args.give: Partial<Record<Seat, Resource>>` — oynayan her rakibe vereceği kaynağı seçer; malı olan her rakip o kaynağı alır ve `pending` += `giveCommodity` ile hangi malını vereceğini seçer; malı olmayan atlanır, kaynağı da verilmez), `masterMerchant` (daha çok puanlı seçili oyuncudan oynayan 2 kart seçer: `pending` türü `takeFromHand` oynayana açılır, rakibin eli yalnız oynayana gösterilir), `merchant` (kendi binana komşu kara peteği; +1 puan), `merchantFleet`, `resourceMonopoly` (her rakip en çok 2), `commodityMonopoly` (her rakip en çok 1).

- [ ] **Step 1: Failing tests** — her kart için (`trade: <kart> …`) + `the merchant moves to whoever plays the next merchant`.
- [ ] **Step 2: Run → FAIL, implement, run** → PASS. **Step 3: Commit** — `git commit -m "Trade deck and the merchant"`

### Task 8: Siyaset destesi

**Files:**
- Modify: `packages/shared/src/engine/knights/progress.ts`
- Test: `packages/shared/src/engine/knights/progress.test.ts`

**Interfaces:**
- Produces: `judge` (eşkıyayı taşı, komşu binası olan her rakipten 1 rastgele kart; **`attacks === 0` iken oynanamaz**, kart elde kalır — doğrulama notu 3), `deserter` (rakip `removeKnight` ile kendi seçtiği muhafızı kaldırır; oynayan kendi yoluna bağlı boş köşeye **aynı seviyede** bedava muhafız koyar — usta için siyaset 3 gerekmez; o seviyeden parçası kalmadıysa temel muhafız; hiç parçası kalmadıysa konmaz ama rakip yine kaldırır; konan muhafız kaldırılanın **etkin/etkisiz durumunu** alır ve konduğu tur eylem yapamaz: `activatedTurn = turn` — doğrulama notu 2), `envoy` (açık uçlu bir yolu kaldır; kendininse hemen başka yere bedava koyabilir), `intrigue` (kendi yoluna bağlı köşedeki rakip muhafızı, kendi muhafızı olmadan yerinden et), `saboteur` (puanı ≥ oynayanınki olan her rakip `halveHand`), `spy` (rakibin elinden puan kartı olmayan birini al), `commander` (tüm kendi muhafızlarını etkinleştir), `wedding` (daha çok puanlı her rakip `giveCards` 2).

- [ ] **Step 1: Failing tests** — her kart için (`politics: <kart> …`) + `politics: judge cannot be played before the first attack`, `politics: deserter copies level and status, falls back to a basic knight, and the new knight cannot act this turn`, `pending decisions block every other action until resolved`, `only the pending seat may resolve`.
- [ ] **Step 2: Run → FAIL, implement, run** → PASS. **Step 3: Commit** — `git commit -m "Politics deck and pending decisions"`

### Task 9: Görünüm, bot, dayanıklılık, sunucu zarı

**Files:**
- Modify: `packages/shared/src/engine/view.ts` (desteler gizli, sayıları açık; eller yalnız sahibine; `masterMerchant`/`spy` sırasında hedefin eli yalnız oynayana; `progressDrawn` olayında kart adı yalnız çekene — sunucu olayları koltuk başına süzer)
- Modify: `apps/server/src/rooms.ts` (knights'ta `roll`: üç zar `randomInt`; `alchemy` sonrası yalnız olay zarı; olayları koltuk başına süzme)
- Modify: `packages/shared/src/engine/testkit.ts` (`botMove` knights eylemleri + `resolve`)
- Test: `packages/shared/src/engine/knights/playthrough.test.ts`, `apps/server/src/rooms.test.ts`

- [ ] **Step 1: Failing tests** — `knights games with random bots finish or run 6000 steps without breaking invariants` (3 ve 5 oyuncu); `views never leak decks or other hands`; sunucu: `the server rolls the event die and honours alchemy`.
- [ ] **Step 2: Run → FAIL, implement, run** `npm test` → PASS. **Step 3: Commit** — `git commit -m "Wardens views, bots and server dice"`

### Task 10: Muhafızlar modelleri (Blender)

**Files:**
- Modify: `tools/models/build_models.py`
- Create: `apps/client/public/models/{anatolia,archipelago,space}-knight.glb` (seviye başına üst işaret ayrı nesne: `level2`, `level3`), `wall.glb`, `metropolis-crown.glb`, `merchant.glb`, `{anatolia,archipelago,space}-barbarian.glb`
- Test: `apps/client/src/board/models.test.ts` (listeye ekle)

- [ ] **Step 1:** testi genişlet → FAIL. **Step 2:** Blender'da kur, bak, dışa aktar. **Step 3:** → PASS. **Step 4: Commit** — `git commit -m "Wardens models"`

### Task 11: İstemci — Muhafızlar arayüzü

**Files:**
- Modify: `apps/client/src/screens/Lobby.tsx` (Muhafızlar seçeneği ve açıklaması)
- Modify: `apps/client/src/themes.ts` (mal ve istila adları/renkleri spec F)
- Create: `apps/client/src/hud/Knights.tsx` (gelişim çizelgesi: 3 yol × 5 seviye, kapı numaraları; istila yolu 0–7; metropol sahipleri)
- Modify: `apps/client/src/hud/Dock.tsx` (üç zar: kırmızı, sarı, olay; mallar elde; gelişim kartları eli; Muhafız/Sur/Gelişim düğmeleri)
- Modify: `apps/client/src/hud/Dialogs.tsx` (kart oynatma bağımsız değişkenleri; bekleyen karar pencereleri: her `Pending` türü için bir pencere)
- Modify: `apps/client/src/board/Board2D.tsx`, `apps/client/src/board/Scene3D.tsx` (muhafızlar seviye/etkinlik görünümüyle, sur, metropol tacı, tüccar, istila gemisi)
- Modify: `apps/client/src/hud/logText.ts`, `apps/client/src/i18n.ts`, `apps/client/src/engineSafe.ts`, `apps/client/src/store.ts`, `apps/client/src/demo.ts` (`&variant=knights&step=actions|pending`)

- [ ] **Step 1: Implement.** **Step 2:** `npm run typecheck && npm run build` → temiz.
- [ ] **Step 3: Tarayıcı** — `/?demo=1&variant=knights` üç temada, masaüstü ve 375 px mobil ekran görüntüleri; her bekleyen karar penceresi demo'da açılıp kapanır.
- [ ] **Step 4: Commit** — `git commit -m "Wardens mode in the client"`

### Task 12: Uçtan uca deneme, belgeler, gönderim

**Files:**
- Modify: `scripts/bot.ts` (knights eylemleri, `resolve`)
- Modify: `docs/RULES.md` (Muhafızlar bölümü + doğrulama notları), `docs/DEVLOG.md`

- [ ] **Step 1:** `npm run typecheck && npm test && npm run build` → temiz.
- [ ] **Step 2:** Gerçek sunucu + 2 bot, Muhafızlar odası: en az bir istila saldırısı, bir metropol ve her desteden en az bir kart oynandığı görülene kadar oyna; ekran görüntüleri.
- [ ] **Step 3: Commit + push** — `git commit -m "Document Wardens mode"`; `git push -u origin mode/knights`.

---

## Doğrulama notları

Karşılaştırma (Task 1, Step 1): spec F + "Ortak kurallar" ve bu plan, yayımlanmış şehir/şövalye genişlemesi kural kitabıyla ("Game Rules & Almanac", 2020 baskısı, 5. sürüm kuralları; yayıncı PDF'i metin olarak tam okundu) ve 5–6 oyuncu eki kurallarıyla (2023 revizyonu) karşılaştırıldı. İkincil kaynak (yalnız açıklama için): colonist.io kural sayfası. catan.com'daki eski PDF yolu 404 döndü; 2025 (6. sürüm) kitapçığı boyut sınırını aştığı için okunamadı. Ayrıntılı tablo: `.superpowers/sdd/2026-12-11-knights-mode/rules-verification.md`. Fark olduğunda kural kitabı esas alındı; aşağıdaki kararlar ilgili görev metinlerine de işlendi.

**Eşleşenler (değişiklik yok):** hedef 13, En Güçlü Muhafız ve ferman destesi yok; kurulum (1. tur köy + yol, 2. tur ters şehir + yol, şehrin komşu peteği başına 1 kaynak, mal yok, mesafe kuralı geçerli; ilk turu son şehri koyan oynar — bizim yılan sıramızda bu zaten koltuk 0); parça sınırları (köy 5, şehir 4, yol 15, muhafız her seviyeden 2, sur 3); mal üretimi (şehir ormanda 1 kereste + 1 kâğıt, yaylada 1 yün + 1 kumaş, madende 1 demir + 1 sikke, tarla/taş ocağında 2 kaynak; köy hep 1 kaynak); mallar el sınırına sayılır, çalınabilir, atılabilir; olay zarı (3 gemi, 3 kapı) üretimden önce çözülür; kapı kuralı `kırmızı ≤ seviye + 1`, sıradaki oyuncudan başlayarak, 7'de de; saldırı gücü = şehir sayısı; metropollü şehir de bir kez sayılır (köy sayılmaz); savunma = tüm oyuncuların **etkin** muhafızları (şehri olmayanlarınki dahil), eşitlik savunmanın; tek en büyük katkı Koruyucu (+1), eşitlikte eşitler sıradaki oyuncudan başlayarak birer deste seçip çeker; yenilgide metropol dışı şehri olanlar arasında en düşük katkılılar (0 dahil) birer şehir kaybeder, şehri seçen sahibidir, sur gider; metropol kaybedilmez ama şehri güce (bir kez) sayılır; saldırı sonrası tüm muhafızlar etkisiz, gemi başa döner; 7'de kart atma (yarısı, aşağı; sınır 7 + 2 × sur); gelişim yolları, n. seviye n mal; seviye 3 yetenekleri; metropol kuralları (4'e ilk çıkan alır, +2; 5'e önce çıkan, sahibi 5'te değilse alır; 3 metropol; bir oyuncu birden çok tutabilir); sur (2 taş, yalnız kendi şehrinin altına, şehir başına 1, oyuncu başına 3, el sınırına +2, şehir kaybedilince gider); muhafız ücretleri ve kurma/yükseltme/etkinleştirme/eylem kuralları; muhafız rakip yollarını keser; gelişim kartları zardan sonra, istenen sayıda, çekildiği tur da oynanır, takas edilemez, yalnız Casus ile çalınır, oynanan kart destesinin altına gider; el sınırı 4 (puan kartları hariç, onlar çekildiği an — başkasının turunda bile — açılır, Casus alamaz); 54 kart, her deste 18, adetler spec F tablosuyla birebir; Tüccar (+1 puan, eşkıyadan etkilenmez, yeni Tüccar kartını oynayan alır); Tüccar Filosu; tekeller (kaynak en çok 2, mal en çok 1); Liman Ticareti; Baş Tüccar (senden çok puanlı); Sabotajcı (puanı ≥ seninki); Düğün (senden çok puanlı, 2 kart, azsa hepsi); son şehrini kaybeden gelişimlerini ve kartlarını korur.

**Kararlar (kural kitabı plandan farklı ya da eksikti):**
1. **Malların takas oranı** (açık soru 1): mal bankayla 4:1, genel limanda 3:1 herhangi bir kaynak ya da mal karşılığı; özel 2:1 limanlar mallara uygulanmaz; kaynak verip mal alınabilir (4:1, 3:1, o kaynağın özel limanında 2:1); ticaret seviye 3 (ticaret evi) aynı türden mallarda 2:1 (yalnız mallar, yalnız kendi turunda); oyuncular arasında mal serbestçe takas edilir. Planın varsayılanı doğru. → Task 4.
2. **Kaçak** (açık soru 2): rakip kendi seçtiği muhafızı kaldırır; oynayan aynı seviyede bir muhafız koyar (usta için siyaset 3 gerekmez); o seviyeden parçası kalmadıysa temel muhafız; hiç kalmadıysa konmaz ama rakip yine kaldırır. Konan muhafız kaldırılanın etkin/etkisiz durumunu alır. Kural kitabı, konan etkin muhafızın aynı tur eylem yapıp yapamayacağını söylemiyor; **muhafazakâr karar: o tur eylem yapamaz** (`activatedTurn = turn`; yeni alan gerekmez). → Task 8.
3. **Kadı ilk saldırıdan önce** (açık soru 3): oynanamaz. Kural kitabı ilk istila saldırısına kadar eşkıyanın hiçbir kart ya da muhafızla taşınmasını yasaklar. `attacks === 0` iken `playProgress judge` reddedilir, kart elde kalır. Plandaki "`attacks` şartı yok" ifadesi ters çevrildi. → Task 8.
4. **5. kart** (açık soru 4): kural kitabı yalnız "sıran değilken çektiğin 5. kartı oynayamıyorsan birini at" der. Karar: başka oyuncunun turunda 5. kartı çeken hemen atar (`discardProgress` bekleyen kararı, atılan kart destesinin altına); kendi turunda (ör. kendi zarındaki kapı, Koruyucu eşitliği) çeken 5 kart tutup oynayabilir, ama el ≤ 4 olmadan `endTurn` reddedilir. Review Focus 3 ve Task 2 testi buna göre değiştirildi. → Task 2.
5. **5–6 oyunculu deste farkı** (açık soru 5): yok. Ek kural 18 mal kartı, 2 Koruyucu kartı, ek muhafız ve sur ekler; gelişim kartı eklemez. Üç 18'lik deste aynı kalır; istila kuralları aynı.
6. **Koruyucu kartı sınırı:** temel oyunda 6, 5–6 oyuncuda 8 Koruyucu puan kartı vardır; spec'te sınır yoktu. Karar: `saviourCap(oyuncu sayısı)` (6 / 8); hepsi dağıtıldıysa tek kazanan savunucu kart almaz. → Task 3.
7. **Seviye 4–5 için şehir:** kural kitabı, metropol alabilecek bir şehri (metropol olmayan şehir) olmayanın bir yolda 3. seviyenin üstüne çıkamayacağını söyler. Karar (düzeltilmiş): seviye 1–3 için en az bir şehir; seviye 4 ve 5 için ya o yolun metropolü zaten oyuncuda olmalı ya da metropol olmayan bir şehri olmalı (metropolü tutan, 4'ten 5'e yeni bir metropol koymadığından sade şehir gerektirmez). → Task 4.
13. **Zar:** Muhafızlar yalnız sanal zarla oynanır; yüz yüze zar reddedilir, knights seçilince zar `digital` olur (olay zarı için elle giriş yolu yok; RUSH ile aynı davranış).
8. **Demirci:** güçlü → usta yükseltmesi yine siyaset ≥ 3 ister; etkisiz muhafızlar da yükseltilebilir; iki ayrı muhafız birer seviye. → Task 6.
9. **Vinç / Mühendis / Hekim tek kullanımlık:** her oynayış tek bir gelişim / tek bir sur / tek bir şehir içindir; iki Vinç aynı gelişime birikmez. → Task 6.
10. **Yerinden etme:** yerinden eden muhafız boşalan köşeye geçer ve etkisizleşir; yerinden edilen muhafız durumunu korur ve sahibi onu eski köşesine kendi yollarıyla bağlı boş bir köşeye taşır (kural kitabı yalnız "yollarla bağlı" der; sahibinin yolları çıkarımdır), yer yoksa kaldırılır. Taşınan muhafız kendi parçalarının üstünden geçebilir. Kendi muhafızının durduğu köşeye köy kurulamaz; önce muhafız taşınmalı. → Task 5.
11. **İstila yolu 7 adım** kaldı (okunan metinde uzunluk yazmıyor; yaygın tanımlarla uyumlu, doğrulanmamış kabul).
12. **Ek ayrıntılar:** Simya ile seçilen kırmızı değer kapı denetiminde de kullanılır; su kemeri, 7 dışı bir zarda hiç kaynak **ve** hiç mal almayana işler; hiç etkin muhafız yokken savunucu ödülü/kart yok; Koruyucu eşitliğinde yalnız katkısı > 0 olanlar sayılır; deste boşsa kapı kartı çekilmez; 5–6 oyuncu eki (2023) çift oyunculu tur kullanır — bizde 5–6 oyuncu klasik kip gibi sıradan turlarla oynanır, ek bir inşa evresi yoktur.
