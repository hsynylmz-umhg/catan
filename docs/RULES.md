# Kervan Yolu — Kurallar (motorun uyguladığı kesin kural seti)

Özgün bir altıgen-harita strateji oyunu. 2–6 oyuncu. Kimlikler (`timber`, `outpost`…) koddaki adlardır;
ekranda görünen adlar temaya göre değişir (bkz. PLAN.md → Temalar).

## Harita
- Sivri-tepeli altıgenler, eksenel koordinat (q, r). Altıgen boyutu 1 → `x = √3·(q + r/2)`, `y = 1.5·r`.
- **standard** (2–4 oyuncu): yarıçap 2 altıgen → 19 karo. **large** (5–6 oyuncu): resmi 5–6 haritası, satırlar 3-4-5-6-5-4-3 → 30 karo (yarıçap 3 altıgenin her satırının son karosu yok).
- Arazi dağılımı (seed ile karıştırılır):
  - standard: forest 4, pasture 4, field 4, quarry 3, mine 3, barren 1
  - large: forest 6, pasture 6, field 6, quarry 5, mine 5, barren 2
- Sayı pulları (barren hariç her karoya bir tane, seed ile karıştırılır):
  - standard (18): 2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12
  - large (28): 2×2, 3×3, 4×3, 5×3, 6×3, 8×3, 9×3, 10×3, 11×3, 12×2
  - Kısıt: 6 ve 8 taşıyan iki karo komşu olamaz (olursa yeniden karıştır; 200 denemeden sonra olduğu gibi kabul et).
- Eşkıya başlangıçta bir barren karosundadır (en küçük id'li).
- **Limanlar:** Kıyı kenarlarına (tek karoya komşu kenarlar) rastgele yerleşir. standard: 9 (4 × 3:1, 5 × 2:1 — her kaynaktan bir), large: 11 (5 × 3:1, 6 × 2:1 — her kaynaktan bir + bir yün/fiber).
  Kıyı boyunca eşit aralıkla, rastgele bir başlangıç noktasından ve ±1 kenar oynamayla dağıtılır; iki liman köşe paylaşmaz. Aynı (size, seed) aynı limanları verir; yerleşim ayrı bir PRNG akışı kullandığı için arazi ve sayılar değişmez.
- Köşe (vertex) ve kenar (edge) kimlikleri 0'dan başlayan sıralı tam sayılardır; aynı (size, seed) her zaman aynı tahtayı üretir.

## Parçalar ve puan
| Parça | Yer | Maliyet | Puan | Limit |
|---|---|---|---|---|
| road (yol) | kenar | timber 1, stone 1 | – | 15 |
| outpost (köy) | köşe | timber 1, stone 1, grain 1, fiber 1 | 1 | 5 |
| keep (şehir) — köy yükseltmesi | köşe | grain 2, ore 3 | 2 | 4 |
| decree card (ferman) | – | grain 1, fiber 1, ore 1 | – | deste |

- Yapı olarak yalnızca **yol, köy ve şehir** vardır (2026-12-07: pazar kaldırıldı). Şehre yükseltince köy parçası stoğa geri döner.
- **Mesafe kuralı:** bir köşeye bina konabilmesi için komşu köşelerin hepsi boş olmalı.
- Yol: kendi binasına ya da kendi yoluna değmeli; aradaki köşede rakip binası varsa o köşeden öteye bağlanamaz.
- Ana evrede outpost: kendi yoluna değen, mesafe kuralına uyan boş köşe.

## Kurulum evresi (setup)
- Koltuk sırası = oynama sırası; sunucu oyun başlarken üyeleri rastgele sıraya dizip koltukları 0..n-1 verir (katılma sırası belirlemez). Tur 1: koltuk sırasıyla (0 → n-1), Tur 2: tersten (n-1 → 0). Her sırada: 1 outpost (bedava, yol bağlantısı aranmaz) sonra o outpost'a değen 1 yol (bedava).
- Tur 2'de konan outpost'un komşu karolarından (barren hariç) birer kaynak alınır.
- Son yol konunca ana evre başlar: `current = 0`, `turn = 1`, `step = 'roll'`.

## Varyant ve RUSH ayarları
`LobbyConfig.variant: 'classic'|'rush'|'sea'|'knights'` (varsayılan `classic`; eski kayıtlarda yoksa `classic`) ve `LobbyConfig.rush: { intervalSec, discardOver }` (varsayılan `DEFAULT_RUSH = {10, 9}`). Motorda `GameConfig.variant?`/`rush?` (`variantOf()` yok → classic); `rush` varyantında `rush` zorunlu, `intervalSec ∈ RUSH_INTERVALS [5,10,15,20,30,45,60]`, `discardOver ∈ RUSH_DISCARD_OVER [7,9,11]`, aksi halde `createGame` fırlatır. Desteklenmeyen varyant `'unsupported variant'` ile reddedilir. RUSH'ta `dice: 'tabletop'` yasak; `variant: 'rush'` seçmek `dice`'ı `'digital'` yapar.

## RUSH — sırasız ana evre (motor çekirdeği)
- Kurulum klasik (sıralı, hızlı başlangıç dahil). Son yol konunca: `phase = 'main'`, `step = 'running'`, `dice = null`, `current` 0 kalır ve anlamsızdır (`turn` de), `turnStarted` olayı yok; `GameState.rush` oluşur.
- `Step` += `'running'` (yalnız RUSH). `step = 'running'` iken **her koltuk** istediği an `buildRoad`, `buildOutpost`, `upgrade`, `buyCard`, `bankTrade` yapar (kurallar, maliyetler ve parça sınırları klasikle aynı; eylemler sunucuda sırayla uygulanır, aynı köşeye ikinci kurulum `invalidLocation` alır ve bir şey ödenmez). Ayrıca `playCard`, `offerTrade`/`respondTrade`/`confirmTrade`/`cancelTrade` (aşağıda). `roll` ve `endTurn` → `badAction`.
- `step = 'discard'` iken yalnızca `discards`'ta borcu olan koltuklar `discard` gönderebilir; diğer her eylem (borçlunun başka eylemi dahil) `locked` (yeni `ActionError`). Hepsi atınca `step = 'running'`.
- `bankRate`: RUSH'ta pazarlık `rush.bargain` listesindeki koltuklar için 2:1 (`bargainActive` kullanılmaz). Kervan bedava yolları koltuk başına `rush.freeRoads[seat]`.
- Kazanma: puan hedefine ulaşan, hangi an olursa olsun kazanır. Her uygulanan eylemden sonra önce eylemi yapan, sonra diğer koltuklar (koltuk sırasıyla) denetlenir (ör. başkasının binası bir yolu keser, En Uzun Güzergâh el değiştirir); `rushRoll`'dan sonra tüm koltuklar koltuk sırasıyla, `rushAutoBandit`'ten sonra önce taşıyıcı. Oyun bitince `rush.offers = {}`, `banditMover`/`banditStep = null`.
- **Zar saati — `rushRoll(state, dice: [number, number]): ApplyResult`** (motor dizininden dışa aktarılır, saf; zarı sunucu kriptografik üreteçle verir). Zar 1..6 tamsayı değilse `badAction`; RUSH ana evresi değilse `wrongPhase`; `step !== 'running'` ya da `rush.banditMover !== null` ise `wrongStep`. Her zarda: `dice` yazılır, `rush.rolls += 1`, `turn = rolls`, olay `rolled { seat: -1 }` (-1 = sunucu); tüm koltuklarda `newCards` → `cards`, `playedCardThisTurn = false`; `rush.bargain = []`, `rush.freeRoads = {}`. Toplam ≠ 7: klasik üretim, herkese aynı anda (`produced`). Toplam 7: üretim yok; elinde `config.rush.discardOver`'dan **fazla** kaynak olan yarısını (aşağı) atar (`discardCount(hand, over)`; sınır 9: 10 kart → 5, 9 kart → 0); borçlu varsa `mustDiscard` + `step = 'discard'`; `banditMover = banditNext`, `banditStep = 'moveBandit'`, `banditNext = (banditNext + 1) % oyuncu sayısı`, olay `banditTurn { seat: taşıyıcı }`. Atmalar bitince `step = 'running'`; taşıyıcı hâlâ bekler.
- **`rushPaused(s: Situation): boolean`** = `step === 'discard' || rush.banditMover !== null`. Sunucu duraklama boyunca zar saatini durdurur, bitince sayaç baştan başlar.
- **Eşkıya:** `moveBandit`/`steal` yalnız `rush.banditMover` koltuğundan (`banditMover` yoksa `wrongStep`, başka koltuk `notYourTurn`), `banditStep`'e uygun sırayla (aksi `wrongStep`); kurallar klasikle aynı (aday 1 ise otomatik çalma, 2+ ise `banditStep = 'steal'` ve `stealCandidates`). Bitince `banditMover = banditStep = null`. Taşıma beklerken diğer herkes (taşıyıcı da) oynamaya devam eder. `validBanditHexes` RUSH'ta `step === 'running' && banditStep === 'moveBandit'` iken dolu döner.
- **`rushAutoBandit(state): ApplyResult`** (saf, dışa aktarılır): taşıyıcının süresi dolunca sunucu çağırır. Motorun PRNG'siyle (`state.rng`) rastgele yasal petek (mevcut eşkıya peteği hariç) ve gerekirse rastgele aday seçer; `banditMover` yoksa ya da kart atma sürerken `wrongStep`.
- **Fermanlar:** alınan kart bir sonraki zara kadar `newCards`'ta kalır (oynanamaz); her koltuk iki zar arasında en fazla 1 ferman oynar (`playedCardThisTurn` her zarda sıfırlanır). `raider`: başka bir taşıma bekliyorsa `wrongStep` (kart harcanmaz), değilse oynayan `banditMover` olur (`banditStep = 'moveBandit'`, `banditNext` değişmez). `caravan` → `rush.freeRoads[seat]` (en çok 2, sonraki zara kadar); `bargain` → `rush.bargain`'e eklenir (sonraki zara kadar 2:1); `bounty` klasik gibi; `levy` klasik gibi, ayrıca **tüm** açık tekliflerin `responses`'ı silinir.
- **Takas:** her koltuğun aynı anda bir açık teklifi olur (`rush.offers[seat]`, herkes görür; `st.trade` kullanılmaz). `offerTrade` o koltuğun teklifini koyar/değiştirir (doğrulama klasik). `respondTrade { accept, from }`: `from` RUSH'ta zorunlu (geçersiz/yok → `badAction`), kendi teklifine → `invalidTrade`, `from`'un teklifi yoksa `noOpenTrade`; kabul için `want` karşılanmalı (`cannotAfford`). `confirmTrade { with }` yalnız kendi teklifi (yoksa `noOpenTrade`), kabul etmemiş koltuk `invalidTarget`, iki taraftan biri malı harcadıysa `cannotAfford`; tamamlanınca teklif silinir. `cancelTrade` kendi teklifini siler (yoksa `noOpenTrade`).
- `RushState = { rolls: number; banditNext: Seat; banditMover: Seat|null; banditStep: 'moveBandit'|'steal'|null; offers: Record<Seat, TradeOffer>; freeRoads: Record<Seat, number>; bargain: Seat[] }` — başlangıç `{ rolls: 0, banditNext: 0, banditMover: null, banditStep: null, offers: {}, freeRoads: {}, bargain: [] }`. `rolls` tur sayacının yerini alır; `banditNext` bir sonraki 7'de eşkıyayı taşıyacak koltuk; `offers` koltuk başına bir açık teklif; `bargain` pazarlığı bir sonraki zara kadar etkin koltuklar.
- **Sunucu saati (`apps/server/src/rushClock.ts`, `RoomManager.syncClock`).** Oda `playing` + `phase main` + `variant rush` iken: `rushPaused` değilse `intervalSec` sonra sunucu `rushRoll(state, [randomInt(1,7), randomInt(1,7)])` uygular (aktör `-1`, `addAction` kaydı `{type:'roll', dice}`; oyuncu eylemleriyle aynı kaydet+yayınla yolu). Atma beklerken (`step = 'discard'`) ve taşıyıcı beklerken zar saati durur; bitince **tam aralık** baştan başlar. Taşıyıcının 30 sn süresi, `step` tekrar `running` olunca başlar; dolarsa sunucu `rushAutoBandit` uygular (aktör `-1`, `{type:'rushAutoBandit'}`) ve zar saati yeniden başlar. Oda duraklatılınca tüm zamanlayıcılar durur, devam ettirilince tam aralık baştan başlar; biten oyunda saat durur; sunucu yeniden başlayıp RUSH odası yüklenince (ilk `getRoom`) sonraki zar tam aralıkla planlanır. Bellekten atılan oda zamanlayıcılarını bırakır.
- **`clock` mesajı:** `ServerMsg { t: 'clock'; nextRollAt: number | null; banditDeadline: number | null; now: number }` — mutlak sunucu zamanları (ms) ve sunucu saati (`now`, istemci sapmayı buradan hesaplar). Süre değiştiğinde odadaki herkese, ayrıca bir istemci katıldığında/yeniden bağlandığında `joined`'dan hemen sonra gönderilir. RUSH olmayan odalarda hiç gönderilmez.
- **Oyuncu özeti (spec D).** Sıra yok: herkes istediği an inşa eder, ferman alır/oynar, takas yapar. Zarı sunucu atar, üretim herkese aynı anda dağıtılır. Her 7'de sıradaki koltuk eşkıyayı taşır (sonraki taşıyıcı hep simgeyle görünür), diğerleri oynamaya devam eder. Elinde kart atma sınırından (7/9/11, varsayılan 9) fazla kaynak olan yarısını atar; atma sürerken yalnız borçlu koltuklar `discard` gönderebilir, başka herkes (borçlunun başka eylemi dahil) kilitlidir. Zaman: seçenekler 5/10/15/20/30/45/60 sn (varsayılan 10); atma ve taşıma beklerken zar saati durur, taşıyıcının 30 sn'si dolunca sunucu rastgele yasal hamle yapar.
- **İstemci.** Kart atarken borçlu koltuklar da inşa edemez ve takas yapamaz (sunucu `locked` yanıtlar); inşa kartları ve takas paneli gizlenir, yerine kilit uyarısı görünür; borçlu yalnız kart atma penceresini kullanır.
- **Botlar (`scripts/bot.ts`).** RUSH'ta her `state` mesajında en güncel görünümle karar verir; eylemler arası 600-1500 ms rastgele bekler: borçluysa atar, taşıyıcıysa taşır/çalar, başkasının teklifine (`from` ile) yanıt verir, aksi halde %30 olasılıkla en ucuz yasal inşayı yapar (yol, köy, şehir).

## Hızlı başlangıç (isteğe bağlı)
Lobide açılır (`LobbyConfig.quickStart`, varsayılan kapalı; motorda `GameConfig.quickStart?: boolean`). Kurulum evresini kısaltır, oyuncular ilk turdan güçlü başlar.
- **Tur 1** klasik: 1 köy + 1 yol, kaynak yok.
- **Tur 2** (tersten): `setup.expecting = 'keep'`. Aynı `buildOutpost` eylemiyle konan bina doğrudan **şehir** (keep) olur (`built` olayı `kind: 'keep'`). Komşu üretken karolardan (barren hariç) **ikişer** kaynak verilir; ardından **2 yol** konur. İkinci yol şehre ya da birinci yolun ucuna değmeli (rakip binalı köşeden geçmez).
- `SetupState = { round: 1|2; expecting: 'outpost'|'keep'|'road'; lastVertex: number|null; roadsLeft: number; lastRoad: number|null }`. Eski kayıtlarda `quickStart` yoksa `false`, `roadsLeft` yoksa 1, `lastRoad` yoksa `null` sayılır.
- Son yol konunca ana evre klasik kuruluşla aynı biçimde başlar.
- Kilitlenme koruması: kurulumda yalnızca ardından gerekli yol(lar)ın konabileceği köşeler sunulur/kabul edilir (şehir için ikinci yol yeri de kalmalı); yine de yol yeri kalmazsa o oyuncunun kurulum sırası erken biter.
- Hızlı başlangıç Muhafızlar (knights) kipinde kullanılmaz; o kipin kendi kurulumu vardır.

## Gizli harita (isteğe bağlı) — `config.hidden`

- Oda ayarı; dört kipte de seçilebilir (klasik, RUSH, Seferler, Muhafızlar). Kurallar değişmez, yalnız görünüm.
- Kurulum evresi boyunca (`phase === 'setup'`) `getView` kara karolarını boş gösterir: arazi `barren`, sayı yok, liman listesi boş, `bandit = -1`. Deniz karoları ve ada grupları açıktır (köşe seçmek için). Gizleme sunucudadır.
- Kurulum bitip ana evre başlayınca gerçek harita görünür. Kurulumun 2. turunda alınan başlangıç kaynaklarının türü günlüğe yazılmaz, yalnız sayısı (`startingGoods`: "Ayşe 3 kaynak aldı").
- **Seferler + Gizli:** kurulumda komşu üç karosundan en az ikisi su (ya da harita dışı) olan köşeye köy/kale konamaz (`setupVertexOk`). Ana evrede bu sınır yoktur.

## Temalı parça adları
Kimlikler sabittir; ekranda görünen ad ve 2B/3B biçim temaya göre değişir (`apps/client/src/themes.ts`).

| Kimlik | Anadolu | Takımada | Uzay |
|---|---|---|---|
| road | Yol | Yol | Hat |
| outpost | Oba | Bungalov | Yerleşke |
| keep | Kale | Liman Şehri | Metropol |
| levy (ferman) | Tekel | Ambargo | Talep Emri |

3B'de parçalar Blender'da yapılmış alçak poligon glTF modelleridir (kontrast çerçeveli, eğimli karoda alt karoya uzanan kaide ile); uzay temasında limanlar uzay istasyonu iskeleleridir. Model yüklenemezse 2B/prosedürel şekil gösterilir.

## Ana evre — sıra akışı
1. **roll**: 2 zar (2d6). Zarı oyuncunun cihazı atmaz:
   - **Sanal zar** (`dice: 'digital'`): sunucu Node'un kriptografik üreteciyle (`crypto.randomInt(1, 7)`) atar. Her yüz tam olarak 1/6; istemcinin gönderdiği değer yok sayılır.
   - **Yüz yüze** (`dice: 'tabletop'`): masada gerçek zar atılır, sonucu yalnızca oda kurucusu girer; sonuç sırası gelen oyuncu adına uygulanır.
   - Motorun yedek zarı (testler, sunucusuz kullanım) reddetme örneklemeli mulberry32: tam eşit dağılım.
   - Toplam ≠ 7: sayısı tutan ve eşkıya olmayan her karo, köşelerindeki binalara üretir: köy 1, şehir 2. Banka sınırsızdır. → `step = 'actions'`.
   - Toplam = 7: üretim yok, haraç seçeneği yok. Elinde **7'den fazla** kaynak kartı olan her oyuncu kartlarının yarısını (aşağı yuvarlanarak: 8→4, 9→4, 11→5) atar → `step = 'discard'`, `discards = {koltuk: adet}`. Sırası olsun olmasın her borçlu oyuncu `discard {resources}` gönderir; hepsi atınca → `moveBandit`. Kimse 7'yi aşmıyorsa doğrudan `moveBandit`.
2. **moveBandit**: eşkıyayı başka bir karoya taşır. O karonun köşelerinde binası olan ve en az 1 kaynağı olan *rakipler* aday olur:
   0 aday → `actions`; 1 aday → otomatik ondan rastgele 1 kaynak çalınır → `actions`; 2+ aday → `step = 'steal'`, oyuncu `steal {victim}` gönderir.
3. **actions**: sırası gelen oyuncu serbestçe (istediği sırayla, istediği kadar): yol/outpost kurar, yükseltir, ferman alır, en fazla 1 ferman oynar, bankayla takas eder, oyunculara takas teklif eder.
4. **endTurn**: tur sonunda el sınırı yoktur. Açık takas iptal olur, `newCards → cards`, `playedCardThisTurn/bargainActive/freeRoads` sıfırlanır, sıra bir sonraki koltuğa geçer (`turn += 1`, `step = 'roll'`).

Zar atmadan önce (`step = 'roll'`) yalnızca `roll` ve `playCard` (raider dahil her ferman) serbesttir.

## Banka takası
`bankTrade {give, want}`: oran kadar `give` verip 1 `want` alır (`give ≠ want`). Oran (`bankRate`):
- 2 — bargain fermanı bu tur etkinse **veya** oyuncunun binası `give` için 2:1 bir limanın köşesindeyse
- 3 — oyuncunun binası 3:1 bir limanın köşesindeyse
- 4 — aksi halde

## Oyuncular arası takas
- Sırası gelen oyuncu `offerTrade {give, want}` (ikisi de boş olamaz, aynı kaynak iki tarafta olamaz, `give` elinde olmalı). Yeni teklif eskisinin yerini alır.
- Diğer oyuncular `respondTrade {accept}`; kabul edebilmek için `want`'ı karşılayabilmeli (yoksa `cannotAfford`). (RUSH'ta `respondTrade {accept, from}` — bkz. RUSH bölümü.)
- Teklif sahibi `confirmTrade {with}` ile kabul edenlerden biriyle takası yapar (o anda iki tarafın da eli yetmeli) ya da `cancelTrade`.

## Ferman kartları (deste)
Resmi deste: standard 25, large 34 kart.
| Kart | standard | large | Etki |
|---|---|---|---|
| raider (akıncı) | 14 | 20 | Eşkıyayı taşı (→ `moveBandit` akışı, bitince oynandığı adıma döner: zar atılmadıysa `roll`, atıldıysa `actions`). `raidersPlayed += 1`. |
| caravan (kervan) | 2 | 3 | `freeRoads = min(2, kalan yol parçası)`; sonraki `buildRoad`'lar bedava. Tur sonunda yanar. |
| bounty (bereket) | 2 | 3 | Bankadan seçtiği 2 kaynak. |
| levy (tekel) | 2 | 3 | Bir kaynak türü seçilir; diğer tüm oyunculardaki o kaynağın tamamı alınır (`levied` olayı: `total`, `from`). |
| bargain (pazarlık) | 0 | 0 | Resmi destede yok (2026-12-20); kodda duruyor: tur sonuna kadar tüm banka takasları 2:1. |
| glory (şan) | 5 | 5 | Oynanmaz; elde durdukça gizli +1 puan. |

- Alındığı tur oynanamaz. Turda en fazla 1 ferman (glory sayılmaz). Deste boşsa `deckEmpty`.

## Bonuslar
- **En Uzun Güzergâh (+2):** en az 5 yolluk kesintisiz hat (yol tekrar etmeden; rakip binası hattı o köşede keser). Sahibini ancak *kesin olarak daha uzun* bir hat alır. Sahibin hattı kesilip kısalırsa: en uzun hatta tek başına olan (≥5) alır; eşitlik varsa kimse alamaz.
- **En Güçlü Muhafız (+2):** en az 3 raider oynamış ve en çok oynamış oyuncu; devralmak için kesin olarak fazlası gerekir.

## Kazanma
Puan = köy×1 + şehir×2 + bonuslar + glory kartları. Bir oyuncu **kendi sırasında** `targetPoints`'e ulaştığı anda (herhangi bir eylemden sonra kontrol edilir) oyun biter: `phase = 'finished'`, `winner` atanır. Varsayılan hedef: standard 10, large 11.

## Gizlilik (`getView`)
- Rakiplerin kaynak dağılımı ve ferman kartları gizli; yalnızca sayıları görünür. Deste ve `rng` gönderilmez; `config.seed` 0 gelir (harita ve deste sırası ondan hesaplanabilir).
- `totalPoints` yalnızca kişinin kendisine; oyun bitince herkese açık.
- `stole` olayında çalınan kaynak yazmaz.
- Knights (`PlayerView.knights: KnightsView`): `decks` gönderilmez, yalnız `deckCounts`; `hands` / `commodities` yalnız kişinin kendisine (başkalarında `null`), sayıları `handCounts` / `commodityCounts`. Casus (`takeProgress`) kuyruğun başındayken seçen oyuncu rakibin kartlarını, Usta Tüccar (`takeFromHand`) iken rakibin kaynak ve mallarını görür.
- Olaylar koltuk başına süzülür (`eventsFor`; sunucu canlı olaylarda ve `joined` günlüğünde uygular): `progressDrawn.card` yalnız çekene (puan kartları herkese), `progressTaken.card` yalnız iki tarafa; diğerlerinde `null`.
- Tahta (`board`) her görünümde yeniden gelir; Mucit onu değiştirebilir, istemci eskisini saklamamalı.

## Uzman botlar (klasik mod)
- Kurucu lobide boş koltuğa bot ekler ve çıkarır (haritanın oyuncu sınırına kadar). Yalnızca klasik mod, sanal zar ve en çok 12 puan hedefi (13–14'te kalabalık tahtada köşeler ve deste bitip oyun kazanansız kalabiliyor); hızlı başlangıç, gizli ve büyük harita olur. Odada bot varken diğer modlar, yüz yüze zar ve daha yüksek hedef seçilemez.
- **Hile yok:** bot kararını koltuğunun `getView` görünümünden ve `eventsFor` olaylarından verir (`packages/shared/src/bot`); rakip eli, kapalı ferman, deste sırası, gelecek zar ve tohum ona hiç verilmez. Rakip elini herkese açık olaylardan sayar.
- Bot hamlesi insan hamlesiyle aynı yoldan geçer. Bekleme: hamle 0,8–2 sn, teklife yanıt 1,5–3,5 sn, kendi teklifi en çok 15 sn açık kalır. Tur başına en çok 2 teklif; hedefe 2 puan kalana takas yok.
- Bağlı insan yokken ve oyun duraklatılmışken botlar durur. Karar hatası günlüğe yazılır, yerine güvenli bir yasal hamle oynanır. Bot koltuğu devralınamaz.

## Seferler (deniz) modu — `variant: 'sea'`
Harita (`engine/sea/maps.ts`): bir ana ada + küçük adalar, aralarında deniz; dış halka deniz. Yeni araziler `sea` (üretmez) ve `gold` (Altın Ocağı, yalnız küçük adalarda). `board.islands` küçük adaların petek listesidir. Kurulum yalnız ana adada; liman ana ada kıyısındadır. Hedef puan varsayılan 14 (10-16).

- **Gemi** (`buildShip {edge}`): 1 kereste + 1 yün, en çok 15. Yalnız en az bir yanı deniz olan kenara; kıyı kenarında yol **ya da** gemi (aynı kenarda ikisi olmaz). Kendi binasına ya da (rakip binası olmayan köşeden) kendi gemisine bağlanmalı. Yol ile gemi yalnız kendi binasının bulunduğu köşede birleşir. Kurulumda kıyıdaki köy için yol yerine gemi konabilir.
- **Gemi taşıma** (`moveShip {from,to}`): turda bir kez; açık uçlu (bir ucunda ne kendi binası ne kendi başka gemisi) ve bu tur yapılmamış gemi, başka bir yasal gemi yerine gider. Kapalı hat taşınamaz.
- **Korsan:** tahtanın dışında başlar ve ilk taşınışına dek etkisizdir (hiçbir kenarı kapatmaz). 7'de ya da Akıncı kartında oyuncu eşkıyayı (kara) ya da korsanı (deniz) taşır: `moveBandit {hex}` deniz peteğiyse korsan taşınır (korsan henüz tahtada değilken her deniz peteği geçerlidir). Korsan peteğine komşu gemisi olan rakiplerden birinden (oyuncu başına bir) rastgele kart çalınır (`steal`). Korsan peteğinin kenarlarına gemi konamaz, oradaki gemi taşınamaz; yol, bina ve üretim etkilenmez.
- **Altın:** altın petek üretince (eşkıya üzerinde değilse) köy 1, şehir 2 **istediği** kaynağı alır. `step = 'goldPick'`, `sea.goldPicks[seat]` borcu; borcu olanlar sırayla fark etmeksizin `pickGold {resources}` ile tam o sayıda kaynak seçer (`goldOwed`, `goldPicked` olayları), sonra `actions`.
- **Ada ödülü:** her oyuncunun ana ada dışındaki her adaya kurduğu **ilk** köy +2 puan (`sea.islandBonus`, kalıcı; şehir yükseltmesi vermez).
- **En Uzun Güzergâh** yol + gemi zincirinden hesaplanır (en az 5 parça; geçiş yalnız kendi binası olan köşede, rakip binası keser). **Kervan:** 2 yol ya da gemi (karışık).
- Mesafe kuralı gemiyle ulaşılan köşelerde de geçerlidir. Köy, kendi yoluna **veya gemisine** değen yasal köşeye kurulabilir.

## Doğrulama notları
Yayımlanmış deniz genişlemesi kurallarıyla (ikincil kaynaklar: ultraboardgames.com ve colonist.io kural sayfaları; resmî catan.com PDF'i makine tarafından okunamadı, basılı kitapçıkla elle denetlenmesi önerilir) karşılaştırma sonucu:
- Eşleşenler: gemi maliyeti (1 kereste + 1 yün) ve sınırı (15); yalnız deniz kenarlı kenarlara gemi; kıyı kenarında yol **ya da** gemi (ikisi aynı kenarda olmaz); yol-gemi geçişi yalnız kendi binası olan köşede; taşıma koşulları (turda bir, açık uç, bu tur yapılmamış, kapalı hat değil); korsan yalnız denizde, eşkıya yalnız karada; korsan komşu gemisi olandan kart çalar ve peteğinin kenarlarına gemi konamaz/oradaki gemi taşınamaz (yol ve bina etkilenmez); altın köy 1, şehir 2 serbest kaynak, eşkıya altın peteğini keser; ada ödülü +2 (oyuncu başına her ada için ilk köy); En Uzun Güzergâh yol+gemi, en az 5 parça; kervan kartı 2 yol/gemi; kurulum köyleri ana adada, kurulum yolu yerine gemi konabilir.
- **Karar: korsan tahtanın dışında başlar, ilk 7'de ya da Akıncı kartıyla bir deniz peteğine taşınana dek etkisizdir** (kural kitabı); o ana dek hiçbir kenarı kapatmaz, kimseden kart çalmaz.
- **Karar: hedef puan 14 kalır** (kaynaklar 13/14 arasında bölünüyor; sürüme ve senaryoya göre değişir); ev sahibi 10-16 arasında ayarlar.
- Eklenen/doğrulanan ayrıntılar: yol ve gemi aynı kenarı paylaşamaz; mesafe kuralı gemiyle ulaşılan köşelerde de geçerli; ada ödülü yalnız köy kurarken verilir (şehre yükseltmede değil) ve kalıcıdır.

## Muhafızlar (şövalye) modu — `variant: 'knights'`
Kurallar kural kitabıyla doğrulandı (aşağıdaki notlar). Durum `GameState.knights` (`KnightsState`, `packages/shared/src/knights.ts`), motor `packages/shared/src/engine/knights/`.

- **Hedef** 13 (izinli 10–16). Ferman destesi, `levy` ve En Güçlü Muhafız yoktur; `buyCard`/`playCard` → `badAction`. Hızlı başlangıç kullanılmaz. RUSH ve Seferler ile birleştirilemez.
- **Kurulum:** 1. tur köy + yol; 2. tur (ters) **şehir** + 1 yol; şehrin komşu üretken peteği başına 1 kaynak (mal yok). İlk turu son şehri koyan (koltuk 0) oynar.
- **Motor / sunucu:** `createGame` knights'ta `config.quickStart` hep `false`, `deck = []`, `knights = initialKnights(...)` (üç deste oyunun PRNG akışıyla karıştırılır; diğer modların rastgeleliği değişmez). Kurulumun 2. turunda `setup.expecting = 'keep'`, şehirden sonra `roadsLeft = 1` (`engine/knights/setup.ts` → `setupKeep`, `roundTwoKeep`). Lobide `variant: 'knights'` seçilince `quickStart` kapanır ve zar `digital` olur; knights'ta `quickStart: true`, `dice: 'tabletop'` ve `rush` ayarı `badRequest`; dokunulmamış hedef 13, izinli 10–16. `Step` += `'pending'` (yalnız knights: `knights.pending` doluyken yalnız baştaki koltuk `resolve` gönderir). Knights eylemleri: `improve`, `buildWall`, `buildKnight`, `promoteKnight`, `activateKnight`, `moveKnight`, `displaceKnight`, `chaseBandit`, `playProgress`, `resolve`; başka kiplerde `badAction`.
- **Mallar:** şehir ormanda 1 kereste + 1 kâğıt, yaylada 1 yün + 1 kumaş, madende 1 demir + 1 sikke; tarla ve taş ocağında 2 kaynak; köy hep 1 kaynak. Mallar el sınırına sayılır, çalınır, atılır. Takas: mal 4:1 (genel limanda 3:1) herhangi bir kaynak ya da mal karşılığı; özel 2:1 limanlar mallara uygulanmaz; kaynakla mal alınabilir; ticaret 3 → aynı türden mallarda 2:1.
- **Zarlar:** kırmızı + sarı üretim zarı ve olay zarı (3 istila gemisi, 3 kapı: ticaret/siyaset/ilim). Önce olay zarı: gemi → istila 1 adım (7. adımda saldırı); kapı → o yolda seviyesi ≥ 1 ve kırmızı ≤ seviye + 1 olan herkes (sıradaki oyuncudan başlayarak) o desteden 1 kart çeker, 7'de de. Sonra üretim ya da 7 (kart atma sınırı 7 + 2 × sur; eşkıya ilk saldırıdan önce taşınmaz). Su kemeri (ilim 3): 7 dışı bir zarda hiç kaynak ve hiç mal almayan 1 kaynak seçer.
- **Zar motoru** (`engine/knights/roll.ts`): `roll` eylemi `{ dice?, event? }` (`dice[0]` kırmızı; `event` yoksa motorun PRNG'si atar); Simya'dan sonra (`turnFx.fixedDice`) üretim zarları ve kapı denetimindeki kırmızı odur, gönderilen `dice` yok sayılır. Olaylar: `rolled`, `eventDie`, `barbarianMoved` / `progressDrawn`, sonra `produced` (+ `commodityProduced`) ya da `mustDiscard`. 7'de `discard` eylemi `commodities?` alır (toplam = borç); eşkıya taşıyıcısı mal da çalabilir. Kapı/su kemeri kararları `knights.pending` kuyruğuna girer (`discardProgress` → `resolve { card }`, kart destesinin altına; `aqueduct` → `resolve { resource }`); kuyruk doluyken `step = 'pending'`, üretim (ya da 7) kuyruk boşalınca sürer (`knights.resume`: `'produce'` | `'actions'`). Kendi turunda eli 4'ü aşan oyuncu `endTurn` gönderemez (`wrongStep`); `actions` adımında `resolve { card }` ile bir kartı destesinin altına bırakır. `endTurn` tur etkilerini (`turnFx`) sıfırlar.
- **İstila saldırısı:** güç = haritadaki şehir sayısı (metropollü şehir de bir kez sayılır; köy sayılmaz); savunma = tüm etkin muhafızların seviye toplamı. Savunma ≥ güç: tek en büyük katkı Koruyucu (+1; en çok 6 kart, 5–6 oyuncuda 8); eşitlikte eşitler birer deste seçip çeker; kimsenin etkin muhafızı yoksa ödül yok. Güç > savunma: metropol dışı şehri olanlar arasında en düşük katkılılar birer şehrini (kendileri seçer) köye çevirir, suru gider. Sonra tüm muhafızlar etkisiz, gemi başa, `attacks += 1`.
- **Gelişim:** ticaret (kumaş), siyaset (sikke), ilim (kâğıt); n. seviye n mal; seviye 1–3 için bir şehir, 4–5 için o yolun metropolü zaten oyuncuda olmalı ya da metropol olmayan bir şehri olmalı. Seviye 3: ticaret 2:1 mal, siyaset usta muhafız, ilim su kemeri. 4'e ilk çıkan metropol koyar (+2); 5'e çıkan, sahibi 5'te değilse metropolü alır.
- **Sur:** 2 taş, kendi şehrinin altına, şehir başına 1, oyuncu başına 3; el sınırı +2.
- **Muhafızlar:** temel/güçlü/usta, her seviyeden 2. Kurma 1 yün + 1 demir (kendi yoluna bağlı boş köşe), yükseltme 1 yün + 1 demir (usta için siyaset 3; turda bir kez), etkinleştirme 1 buğday. Etkin muhafız (bu tur etkinleşmediyse) bir eylem yapıp etkisizleşir: taşıma, yerinden etme, eşkıya kovma (ilk saldırıdan sonra). Rakip yollarını keser.
- **Gelişim kartları:** 3 × 18 (spec F tablosu). Elde en çok 4 (puan kartları hariç). Başkasının turunda çekilen 5. kart hemen atılır; kendi turunda 5 tutulabilir ama tur ≤ 4 ile biter. Zardan sonra istenen sayıda oynanır (Simya zardan önce); oynanan kart destesinin altına gider; puan kartları çekildiği an açılır.
  - **İlim (yeşil):** Simya (zardan önce üretim zarlarını seç; olay zarı yine atılır), Mucit (2, 12, 6, 8 dışındaki iki sayı pulunu değiştir), Vinç (sonraki gelişim 1 mal ucuz), Mühendis (bedava sur), Sulama / Madencilik (binana komşu her tarla / maden için 2 buğday / demir), Hekim (bir şehir 2 demir + 1 buğday), Yol Yapımı (2 bedava yol), Demirci (2 bedava muhafız yükseltmesi), Matbaa (+1 puan).
  - **Ticaret (sarı):** Liman Ticareti (her rakibe 1 kaynak ver; malı olan sana bir mal verir), Baş Tüccar (senden çok puanlı bir rakibin elinden 2 kart seç), Tüccar (binana komşu karoya; o kaynakta 2:1 ve +1 puan, sonraki Tüccar kartını oynayan alır), Tüccar Filosu (bu tur bir kaynak ya da mal 2:1), Kaynak Tekeli (her rakipten o kaynaktan en çok 2), Mal Tekeli (her rakipten o maldan en çok 1).
  - **Siyaset (mavi):** Kadı (eşkıyayı taşı, orada binası olan her rakipten 1 rastgele kart), Anayasa (+1 puan), Kaçak (rakip bir muhafızını kaldırır, sen aynı seviyede bir muhafız koyarsın), Elçi (açık uçlu bir yolu kaldır; seninse hemen başka yere koyabilirsin), Entrika (yoluna değen bir rakip muhafızı yerinden et), Sabotajcı (puanı ≥ seninki olan her rakip elinin yarısını atar), Casus (bir rakibin kartlarını gör, birini al), Komutan (tüm muhafızlarını bedava etkinleştir), Düğün (senden çok puanlı her rakip seçtiği 2 kartı verir).
  - Karar gerektiren kartlar (ve istila, Koruyucu eşitliği, kapı kartı fazlası, su kemeri, metropol yeri) `knights.pending` kuyruğuna girer; sıradaki karar sahibi `resolve` ile yanıtlar, diğerleri bekler. Kuyruk başlarken açık takas teklifi iptal olur.
- **Botlar (`scripts/bot.ts`):** Muhafızlar'da bot, görünümünden bir oyun durumu kurar (gizli eller, desteler ve rakip malları doğru sayıda yer tutucuyla) ve motorun test botunu (`testkit.ts` → `botMove`) kullanır; kendi turunda önce gelişim, sonra şehir dener. `BOT_DELAY=ms` hamle arasını kısaltır (varsayılan 600).

### Doğrulama notları (Muhafızlar)
Yayıncının şehir/şövalye genişlemesi kural kitabıyla ("Game Rules & Almanac", 2020 baskısı) ve 5–6 oyuncu ekiyle (2023) karşılaştırıldı; ikincil kaynak colonist.io. Ayrıntı: `docs/superpowers/plans/2026-12-11-knights-mode.md` → "Doğrulama notları". Kural kitabı esas alınarak verilen kararlar:
- **Kadı** ilk saldırıdan önce (`attacks === 0`) oynanamaz; ilk saldırıya dek eşkıyayı hiçbir kart ya da muhafız taşıyamaz.
- **5. gelişim kartı:** başkasının turunda çekilirse hemen atılır; kendi turunda tutulup oynanabilir, ama el ≤ 4 olmadan tur bitmez.
- **Kaçak:** konan muhafız kaldırılanın seviyesini (usta için siyaset 3 gerekmez; o seviyeden parça yoksa temel) ve etkin/etkisiz durumunu alır; konduğu tur eylem yapamaz (kural kitabı sessiz; muhafazakâr karar). Yer ve parça varsa koymak zorunludur (kural kitabı "koyabilir" der; koymak hep oyuncu lehine olduğundan zorunlu tutuldu).
- **İstila gücü:** haritadaki şehir sayısıdır; metropollü şehir de bir kez sayılır (yayıncı SSS: güç = metropolsüz şehirler + metropoller; kural kitabı örneği: iki şehir + bir metropol = 3).
- **Güç 0 saldırı:** güç 0 olan saldırı (hiç şehir kalmadıysa) savunmanın zaferi sayılır; tek en yüksek etkin muhafız katkısı Koruyucu puanı alır.
- **Demirci:** güçlü → usta için yine siyaset 3; etkisiz muhafızlar da yükseltilir.
- **Vinç, Mühendis, Hekim** tek kullanımlıktır; iki Vinç birikmez.
- **Koruyucu kartları** 6 (5–6 oyuncuda 8) ile sınırlıdır.
- **Seviye 4–5** için o yolun metropolünü zaten tutmak ya da metropol olmayan bir şehre sahip olmak gerekir.
- **Zar** yalnız sanal: yüz yüze zar knights'ta reddedilir.
- **Yerinden etme:** yerinden eden etkisizleşir, yerinden edilen durumunu korur; kendi muhafızının durduğu köşeye köy kurulamaz.
- **Mal takası:** 4:1 / genel liman 3:1; özel 2:1 limanlar mallara uygulanmaz; ticaret evi aynı türden mallarda 2:1; oyuncular arası serbest.
- **Sunucu zarı (knights):** sunucu iki üretim zarını ve olay zarını `crypto.randomInt` ile atar; Simya'dan sonra yalnız olay zarı atılır.
- **Köy kalmamışken şehir kaybı** (kural kitabı sessiz): şehir yine köye döner (6. köy, parça sınırının üstünde); `piecesLeft.outpost` 0'ın altına inmez, yeni köy kurulamaz, şehir yeniden kurulabilir. colonist.io'nun "önce o şehri yeniden kur" kısıtı alınmadı.
- **Komutan ile etkinleşen muhafızlar** genel kurala uyar: etkinleştiği tur eylem yapamaz.
- **Demirci, Yol Yapımı, Mühendis** her oynayışta ayrı etki verir; aynı turda iki kart oynanırsa etkiler toplanır (Vinç ve Hekim'den farklı olarak).
- **Hedefsiz oynayış:** Casus elinde kart olmayan rakibe, Komutan etkisiz muhafız yokken, Baş Tüccar eli boş rakibe oynanabilir; kart yine harcanır, bir şey olmaz.
- **Elçi — açık yol:** yolun bir ucunda sahibinin başka yolu, binası ya da muhafızı yoksa açıktır; o uçtaki rakip parçaları yolu kapatmaz.
- **Kaçak sırası:** önce rakip kaldıracağı muhafızı seçer, sonra oynayan kendi muhafızını koyar; koyacak yer ya da muhafız parçası yoksa rakip yine kaldırır, oynayan bir şey koymaz.
- **İstila yolu 7 adım** (okunan metinde yazmıyor; doğrulanmamış kabul). 5–6 oyuncu için deste farkı yoktur.
