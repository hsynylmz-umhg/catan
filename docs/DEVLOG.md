# Geliştirme Günlüğü

## 2026-11-16
- Kapsam netleşti (bkz. PLAN.md → Kullanıcı kararları). Birebir kopya yerine özgün oyun: **Kervan Yolu**.
- Mevcut `Catan_6_Kisilik_Baski/` klasörü (fiziksel baskı dosyaları) projeye dahil edilmedi; `.gitignore`'da, içeriğine dokunulmadı.
- Monorepo iskeleti kuruldu (npm workspaces, TypeScript). Node 24.11 / npm 11.6.
- Sözleşme yazıldı: `types.ts`, `protocol.ts`, motor API imzaları (stub). Kural seti: `RULES.md`.
- Karar: SQLite için yerleşik `node:sqlite` (yerel derleme gerektirmez).
- Agent sistemi kuruldu: motor, sunucu, istemci agentleri paralel başlatıldı (her biri yalnızca kendi klasöründe).
- Dockerfile + DEPLOY.md eklendi.
- **Motor agenti bitti:** `packages/shared/src/engine/` (board, game, rules, view, rng). 67 test; 2–6 oyunculu rastgele tam oyun testleri dahil.
  - Sözleşme notları: zar atma adımında `dice = null` ("bu tur zar atıldı mı" bilgisi buradan); kurulumdaki başlangıç kaynakları `produced` olayıyla bildirilir; `respondTrade` olay üretmez; `turn` kurulumda 0.
- **Sunucu agenti bitti:** `apps/server/src/` (index, app, ws, rooms, db). 20 test (gerçek motorla WebSocket e2e dahil).
  - Ek hata kodları: `rateLimited`, `internal`. Koltuk başka sekmeden devralınınca eski soket 4000 koduyla kapanır.
- Orkestratör doğrulaması: 87/87 test geçti, shared + server tip denetimi temiz.

## 2026-11-17
- İstemci agenti API kullanım limitine takılıp yarıda kaldı; kaldığı yerden sürdürüldü ve tamamlandı (ana ekran, lobi, oyun, 3D/2D tahta, HUD, temalar, TR/EN, PWA).
- Birleştirme: `npm run typecheck` temiz, `npm test` 87/87, `npm run build` başarılı. `typecheck` betiği düzeltildi (`tsc -b` yerine sırayla `tsc -p`).
- `scripts/bot.ts` eklendi: odaya katılıp basit yasal hamleler oynayan test botu.
- **Tarayıcıda uçtan uca test (derlenmiş tek servis, gerçek sunucu + motor):**
  - Oda kurma → bot katılımı → başlatma; 3D tahtada kurulum (yılan sırası, ikinci obadan başlangıç kaynağı).
  - Zar, oyuncular arası takas (teklif → bot kabul → onay), oyun günlüğü, sohbet, 2D/3D geçişi.
  - Duraklatma → sayfa yenileme (koltuk geri geldi, duraklatma ekranı) → **sunucuyu kapatıp yeniden başlatma** → "Oyunlarım"da "Duraklatıldı" → devam; durum, günlük ve sohbet korunmuş.
  - 6 oyunculu büyük harita (37 karo, hedef 11), Uzay teması, geniş ekran yan paneli, 3D.
- Test edilmeyenler: gerçek telefonda dokunmatik, PWA kurulumu (HTTPS gerekir), oyunun sonuna kadar tarayıcıdan oynanması (motor testlerinde 2–6 oyunculu tam oyunlar var), Docker imajının derlenmesi (bu makinede Docker yok).

## 2026-11-18 — Görsel tasarım v2
- Kullanıcı ilk tasarımı yeterince etkileyici bulmadı. v1, krem zemin + kiremit vurgu + düz prizmalar ile şablon görünümündeydi.
- Yeni yön `docs/DESIGN.md`'de: "Gece kervansarayı" (lapis lake paneller, varak altın, İznik turkuazı/mercanı, Alegreya + Alegreya Sans, Selçuklu yıldızı deseni).
- Agent düzeni: 3D tahtayı orkestratör, 2D arayüzün tamamını (ana ekran, lobi, HUD, diyaloglar, 2D tahta, ikonlar, temalar) UI tasarım agenti yaptı.
- **3D tahta** (`board/Scene3D.tsx`, `decor3d.ts`, `look3d.ts`) — canlı diorama:
  - Kumsal ve koylarıyla bir ada, kıyıda köpük, shader ile deniz ve gökyüzü.
  - Araziye göre süsler: çam/servi, rüzgârda sallanan başaklar, koyunlar, kesme taş, karlı dağ + maden ağzı, yıkık kemer. Temaya göre palmiye ve kristal.
  - Altın çerçeveli madalyon sayı pulları; çadır, kale ve bedesten parçaları kurulunca düşüp yerine oturuyor.
  - Pelerinli eşkıya, parlayan seçim halkaları, açılışta kamera süzülmesi.
- **Ana ekran:** arkada yavaşça dönen canlı ada (`board/Showcase.tsx`). WebGL yoksa boyalı gradyana düşer.
- Bulutlar kaldırıldı: kamera açısında kaya yığını gibi görünüyorlardı.
- Doğrulama: typecheck temiz, 87/87 test, build başarılı.
  - Tarayıcıda gerçek sunucu + 2 botla telefon (375×812) ve masaüstü (1440×900) boyutlarında denendi: ana ekran, lobi, kurulum, zar.
  - Üç temanın 3D görünümü ve 2D tahta da kontrol edildi.
- Not: PWA `autoUpdate` olduğundan bir güncellemeden sonra ilk açılış eski sürümü gösterebilir; ikinci açılışta yenisi gelir.

## 2026-11-19 — Tanıtım klibi ve limanlar
- `/brag` ile 23 sn tanıtım klibi (`brag-output/`, git'e eklenmedi).
  - Gerçek uygulama başsız Chrome'da sanal saatle kare kare çekildi.
  - Müzik ve efektler yerelde sentezlendi.
- **Limanlar (kullanıcı isteği):** kıyı kenarlarına rastgele yerleşen ticaret noktaları.
  - Sayılar: standard 9 (4 × 3:1, 5 × 2:1), large 11 (5 × 3:1, 6 × 2:1).
  - Yerleşim: kıyıya eşit aralıkla yayılıyor, iki liman köşe paylaşmıyor. Ayrı bir PRNG akışı kullanıldığı için mevcut tohumlardaki arazi ve sayılar değişmedi.
  - `bankRate` limanları hesaba katıyor: limanın iki köşesinden birinde binası olan oyuncu yararlanıyor.
  - Sözleşmede `Board.harbors?` var. Alan isteğe bağlı; limanlardan önce kaydedilmiş oyunlar limansız devam ediyor.
  - 3D'de denize uzanan iskele, köşelere kalaslar ve oran madalyonu; liman önündeki kumsal açık suya çevrildi. 2D'de de aynı öğeler var.
  - 7 yeni test, toplam 94/94. Kurallar ve oyun içi özet güncellendi.
- `npm test` artık yalnızca `packages` ve `apps` klasörlerini tarıyor; çekimden kalan Chrome profili testlere karışıyordu.

## 2026-12-05 — Onaylı katılım ve geçici yayın (`test` dalı)
- Odaya katılım oda kurucusunun onayına bağlandı: bekleyen cihaz "Onay bekleniyor" ekranında kalıyor; kurucu adı ve kaba cihaz türünü görüp onaylıyor ya da reddediyor.
- Cloudflare hesapsız tüneliyle (`cloudflared`, winget ile kuruldu) geçici HTTPS adresinden test edildi.
  - Kullanıcı 1 dizüstü, 1 tablet ve 2 telefonla 4 kişilik bir oyunu sonuna kadar oynadı (74 tur).
  - Tünel ve sunucu sonra kapatıldı.

## 2026-12-07 — Kural düzenlemeleri ve yüz yüze modu (`test` dalı)
- **Yapılar:** yalnızca yol, köy (1 puan) ve şehir (köy yükseltmesi, 2 puan, 2 kat üretim). Pazar kaldırıldı; banka indirimi artık yalnızca limanlardan geliyor.
- **7 kuralı:** haraç seçeneği kaldırıldı.
  - Elinde 7'den fazla kart olan herkes yarısını (aşağı yuvarlanarak) atıyor: yeni `discard` adımı.
  - Sonra eşkıya taşınıyor; o karoda yerleşimi olanlardan biri seçilip ondan rastgele 1 kart alınıyor.
  - Tur sonundaki 10 kart el sınırı kaldırıldı.
- **Adil zar:**
  - Zarı oyuncu cihazı atmıyor; sunucu `crypto.randomInt(1, 7)` ile atıyor (kriptografik, eşit dağılımlı). İstemcinin gönderdiği değer yok sayılıyor.
  - Motorun yedek zarı reddetme örneklemeli hale getirildi.
  - Ki-kare testleri eklendi.
- **Yüz yüze modu** (`LobbyConfig.dice = 'tabletop'`): masada gerçek zar atılıyor, sonucu yalnızca kurucu giriyor ve sonuç sırası gelen oyuncu adına uygulanıyor. Kurucu dışından gelen zar `notHost` ile reddediliyor.
- **Takas ekranları:** banka, takas ve kart atma pencerelerinde eldeki kaynak sayıları, takas sonrası önizleme ve "İhtiyaçların" (her yapı için eksikler) gösteriliyor.
- 3D'de köy beşik çatılı ev, şehir iki ev arasında kubbeli kule oldu.
- İstemci değişikliklerini paralel bir agent yaptı; motor, sunucu ve 3D modelleri orkestratör.
- Doğrulama:
  - Typecheck temiz, 103/103 test, build başarılı.
  - Gerçek sunucu + 2 botla yüz yüze modu denendi: kurucu kendi zarını ve botların zarını girdi; 7 gelince eşkıya akışı haraçsız işledi.
  - Kart atma penceresi demo ile kontrol edildi.

## 2026-12-11 — Tanıtım klibi yeniden çekildi (`test` dalı)
- 24 sn, 1920×1080, 30 fps. Gerçek uygulamadan başsız Chrome ve sanal saatle kare kare çekildi; müzik (120 BPM, Hicaz) aynı vuruş ızgarasında yeniden yazıldı.
- Yeni sahneler:
  - Kurucu onaylı katılım: katılma isteği gerçek sunucudan geliyor, telefon User-Agent'ıyla.
  - Yüz yüze modda 3+4 girişi; 7 gelince kart atma.
  - Yol ve köyden şehre yükseltme.
  - Kıyıdaki 3:1 / 2:1 limanlar.
  - Temalar.
- `docs/media`: video (8 MB), GIF (zar girişi + kart atma) ve kapak karesi yenilendi; README açıklaması güncellendi.
- Çekim araçları ve ara dosyalar `brag-output-*/` altında, git dışında.

## 2026-12-11 — Yapılar, Tekel kartı ve hızlı başlangıç (`polish` dalı)
- **Tekel (`levy`) ferman kartı:** bir kaynak türü seçilir, diğer oyuncuların o kaynağının tamamı alınır (`levied` olayı). Temalara göre Tekel / Ambargo / Talep Emri; deste: standard 2, large 3.
- **Hızlı başlangıç** (`LobbyConfig.quickStart`): 2. turda köy yerine doğrudan şehir, ikişer kaynak ve 2 yol. Lobide anahtar, istemcide kısa başlangıç kartı.
- **Temalı parça adları ve 2B şekiller:** Oba/Kale, Bungalov/Liman Şehri, Yerleşke/Metropol.
- **3B:**
  - Parçalar eğimli karoda alt karoya uzanan kaide ile yere oturuyor.
  - Blender'da yapılan alçak poligon glTF modeller, kontrast çerçeveyle (kalınlık 0.012'den 0.02'ye çıkarıldı; varsayılan uzaklıkta görünmüyordu).
  - Uzay temasında istasyon iskeleli limanlar.
  - Model yüklenemezse eski şekle düşülüyor ve konsola hangi modelin yüklenemediği yazılıyor.
- Doğrulama: typecheck, test ve build temiz; gerçek sunucu + 2 botla hızlı başlangıçlı oyun denendi (ayrıntı: `.superpowers/sdd/2026-12-11-polish/task-7-report.md`).

## 2026-12-11 — RUSH modu: botlar, uçtan uca deneme ve belgeler (`mode/rush` dalı)
- **Sıra yok, sunucu zarı atıyor:** herkes aynı anda oynar; zar aralığı lobide 5-60 sn, 7'de sıradaki koltuk eşkıyayı taşır, kart atma sürerken yalnız borçlular oynar. Motor, sunucu saati (`RushClock`, `clock` mesajı) ve istemci (mod seçici, geri sayım halkası, eşkıya simgesi, kilit perdesi, teklif listesi) daha önceki görevlerde geldi.
- **Bu görev:**
  - `scripts/bot.ts` RUSH oynuyor: borçluysa atıyor, taşıyıcıysa taşıyor/çalıyor, başkasının teklifine yanıt veriyor, aksi halde %30 ile en ucuz inşayı yapıyor; eylemler arası 600-1500 ms.
  - `apps/server/src/e2e.test.ts`: iki gerçek istemci, el ile sürülen sahte zamanlayıcıyla 3 zar, ardından 7 -> `locked` yanıtları, kart atma, taşıyıcı süresi dolunca otomatik taşıma. `startServer` artık `clock: { now, timers }` kabul ediyor.
  - Borçlu koltuklar kart atarken Kur/Banka/Takas'ı da kullanamıyor (istemcide `Dock` ve `Game`); kullanılmayan `isLocked`, `discardCount` içe aktarması ve `demo.ts`'teki gereksiz üçlü ifade temizlendi.
  - `rush.test.ts` oynanış testi artık her koltuğun görünümünde başkalarının `resources` değerinin gizli (null) olduğunu doğruluyor.
- Doğrulama: typecheck, test ve build temiz. Gerçek sunucu + 2 botla 10 sn'lik RUSH odası: geri sayım halkası, eşkıya simgesi, 7'de eşkıya taşıma ve kart atma penceresi ("Kart atma bekleniyor" kilidi) çalıştı. Ekran görüntüleri: `.superpowers/sdd/2026-12-11-rush-mode/task-7-*.jpg`.

## 2026-12-11 — Seferler (deniz) modu: botlar, uçtan uca deneme ve belgeler (`mode/sea` dalı)
- **Mod:** `variant: 'sea'` — ana ada + küçük adalar, gemi (kur/taşı), korsan, altın ocağı, ada ödülü (+2), yol+gemi En Uzun Güzergâh. Motor (`engine/sea/`), sunucu, istemci (Lobi'de Seferler, 2B/3B gemi ve korsan, altın penceresi) önceki görevlerde geldi; kurallar `docs/RULES.md` "Seferler" bölümünde, kural kitabı karşılaştırması "Doğrulama notları"nda.
- **Bu görev:**
  - `scripts/bot.ts` deniz oynuyor: kurulumda yol yerine gemi, adalara doğru gemi kurma/taşıma, altın borcunu sırasından bağımsız seçme; olayları (ada ödülü, altın, korsan) günlüğe yazıyor; `BOT_TOKEN` ile var olan bir koltuğu (ör. ev sahibi) devralabiliyor.
  - 3B'de gemi ve korsan büyütüldü (`SHIP_SCALE` 1.9, korsan 2); 2B/3B ortak `SHIP_NUDGE` (0.2); korsan/eşkıya `useFrame` içinde her karede vektör üretmiyor.
  - Kurulumda gemi/yol seçimi her yerleştirmeden sonra sıfırlanıyor (yılan sonunda aynı koltuk iki kez oynar).
  - `sea.test.ts`: oynanış testinin adı gerçeği yansıtıyor, boş `toBeDefined` kaldırıldı.
- Doğrulama: typecheck, test ve build temiz. Gerçek sunucu + 2 botla hızlı başlangıçlı Seferler odası (~125 tur): gemiyle başka adaya köy ve ada ödülü, korsan taşıma ve çalma, altın seçimi (5 kez) görüldü. Ekran görüntüleri: `.superpowers/sdd/2026-12-11-sea-mode/task-7-*.jpg`.

## 2026-12-15 — Muhafızlar (şövalye) modu: botlar, uçtan uca deneme ve belgeler (`mode/knights` dalı)
- **Mod:** `variant: 'knights'` — mallar (kâğıt, kumaş, sikke), olay zarı ve istila gemisi, şehir gelişimleri ve metropoller, surlar, üç seviyeli muhafızlar, üç gelişim destesi (ilim, ticaret, siyaset) ve karar kuyruğu (`knights.pending` + `resolve`). Motor (`engine/knights/`), sunucu (sanal zar + sunucunun attığı olay zarı, koltuk başına süzülen görünüm ve olaylar), 3B modeller ve istemci önceki görevlerde geldi; kurallar `docs/RULES.md` "Muhafızlar" bölümünde.
- **Bu görev:**
  - `scripts/bot.ts` Muhafızlar oynuyor: görünümden (gizli eller/desteler/mallar doğru sayıda yer tutucuyla) bir oyun durumu kurup motorun test botunu (`testkit.ts` → `botMove`) kullanıyor, böylece her eylemi ve her bekleyen kararı aynı kodla oynuyor; kendi turunda önce gelişim, sonra şehir deniyor (yerel motorda yasal mı diye sınayarak). Reddedilen hamle yeni zarla yeniden denenir; `BOT_DELAY=ms` hamle aralığını ayarlar; istila, metropol, gelişim ve kart olaylarını günlüğe yazıyor.
  - `docs/RULES.md`: "taslak" kalktı; kart listesi, karar kuyruğu ve bot notu eklendi; doğrulama notlarına uygulamadaki kararlar işlendi (Komutan'la etkinleşen muhafız o tur eylem yapmaz; Demirci/Yol Yapımı/Mühendis her kartta toplanır; hedefsiz Casus/Komutan/Baş Tüccar kartı harcar; Elçi'de açık yol tanımı; Kaçak'ta önce rakip kaldırır).
- Doğrulama: typecheck, test ve build temiz. Gerçek sunucu + 3 bot (ev sahibi koltuğu `BOT_TOKEN` ile) dört Muhafızlar odası: üçü 13 puanla bitti (316, 233 ve 91 tur; ilki gelişim önceliği eklenmeden önceydi ve metropol görmedi), dördüncüde tarayıcı koltuğu devraldı; hiç reddedilen hamle ya da sunucu hatası yok. Görülenler: istila saldırıları (kazanılan ve kaybedilen, şehir kaybı), metropol (siyaset ve ilim), üç desteden de oynanan kartlar. Tarayıcıda koltuk devralınıp canlı oyunda zar atıldı ve tur bitirildi. Ekran görüntüleri yerel olarak alındı (ayrıntı: `.superpowers/sdd/2026-12-11-knights-mode/task-12-report.md`).

## 2026-12-18 — Dock'ta takas paneli, inşa kartları ve klavye (`ui/trade-dock` dalı)
- **Neden:** takas ve inşa için büyük pencereler açıp +/− düğmelerine basmak yavaştı; oyuncu elini zaten görüyor. Kılavuz, onaylanan prototip `docs/prototypes/el-takas-insa.html`; tasarım `docs/superpowers/specs/2026-12-18-trade-dock-design.md`, plan `docs/superpowers/plans/2026-12-18-trade-dock.md`.
- **Takas paneli** (`hud/TradeStrip.tsx`, mantık `hud/tradeDraft.ts`): el kartına (Muhafızlar'da mala da) her dokunuş +1 istek; panel dock'un üstünde açılır, satırlar alttan üste el → istiyorum → veriyorum → vereceğini seç. Oyuncular sekmesi tek tek verir ve "Herkese teklif et" ile `offerTrade` gönderir; Banka sekmesi motorun oranıyla (`bankRate`) bir dokunuşta 4/3/2 kart ekler, istenen her kart için bir `bankTrade` gönderir. Aynı mal iki tarafta olamaz. Sıra/eylem hakkı bitince panel kapanır.
- **İnşa kartları** (`hud/BuildTiles.tsx`): Yol, Gemi (Seferler), Oba, Kale, Ferman (Muhafızlar'da yok) bedel noktaları ve durumla dock'ta bekler; hazırsa yerleştirir/satın alır, eksikse paneli tam eksiklerle açar (Hekim indirimi dahil). Takas taslağı varken "Takasla ✓" / "Takasla eksik" gösterir. Sur ve gemi taşıma "Diğer" kartına taşındı; eski Banka/Takas pencereleri ve İnşa/Banka/Takas düğmeleri kaldırıldı.
- **Klavye (PC):** 1–5 kaynak iste (6–8 mal), Shift+rakam ver, B sekme, Enter gönder, Esc kapat/vazgeç, Q W E R T Y soldan sağa inşa kartları (sonra Diğer), Space zar at / turu bitir. Yazarken ve pencere açıkken çalışmaz; PC'de kartlarda tuş ipuçları görünür.
- Doğrulama: typecheck, test (takas mantığı + klasik/deniz/muhafızlar motor uyum testleri) ve build temiz. Tarayıcıda klasik, Seferler, Muhafızlar ve RUSH demoları mobil (375px) ve PC (1280px) boyutunda; teklif, banka (çoklu kart dahil), eksikten takasa, Ferman alma, Diğer, kilit ve klavye akışları denendi. Klasik demo takası uygulamadığı için klasik takas motor testleriyle doğrulandı.

## 2026-12-29 — Uzman bot v0, klasik mod (`feat/bots-v0` dalı)
- `packages/shared/src/bot/`: hafıza (açık olaylardan rakip eli tahmini), hedefe kalan tur tahmini, karar (kendi turunda 3 adım ileri arama), ağırlıklar `weights.v0.ts`. Tasarım ve plan `docs/superpowers/` altında.
- Sunucu: lobiden bot ekleme/çıkarma, bot koltukları insanla aynı hamle yolundan oynar; bağlı insan yokken durur, yeniden başlatmada sürer. Yazılamayan hamle artık odayı eski hâline döndürür.
- `npm run bots`: iki botu aynı tahta ve zarla, koltuk değiştirerek oynatır.
- Ölçümler (1000 oyun, tohum 1, bir v0'a karşı üç rakip; eşit oyuncu %25 kazanır):
  - `random`: %100,0 (%98,5–100), 55 tur. `basit`: %89,2 (%87,1–91,3), 78 tur. Takılan oyun 0, reddedilen hamle 0.
  - Hedef 12: 2–6 kişi, standart ve büyük haritada 4.500'den çok bot oyununda takılma 0.
  - Karar süresi (bu bilgisayarda): ortalama 0,7–1,1 ms, %99'u 13 ms altında, en uzun 97 ms.
  - Yazılan satır: eylem başına 3, olay başına 2 (wrangler dev'de `rowsWritten` ile ölçüldü). Dört botluk kayıt 374 eylem + 395 olay = yaklaşık 1.900 satır; ücretsiz 100.000 satır/gün ile günde yaklaşık 50 oyun.
- Ağırlık denemesi: 24 tek değişiklik, öne çıkanlar başka tohumlarda yeniden denendi. Kazananlar: kartı erken kullanma primi 0,06 → 0,3 ve ferman değeri 0,15 → 0,7 (birlikte %35,4, eşitlik %25); yola prim verilmemesi (%30,9).
- Kendi kendine oyunda bulunup düzeltilen hatalar: paylaşılan en uzun yolu bot kendinin sanıyordu; birbirine komşu iki köşeyi ayrı ayrı kurulabilir sayıp son obayı hiç kurmuyordu.
- Karar: odada bot varken hedef en çok 12. 13–14'te kalabalık tahtada köşeler ve deste tükenip kimse kazanamayabiliyor (dört botla 14'te oyunların yaklaşık %10'u).
- Bilinen zayıflıklar: rakibin sonraki hamlesini aramaz; takası yalnızca tek tür eksik için açar; yalnızca dört kişilik oyunda ayarlandı; insana karşı gücü ölçülmedi.
