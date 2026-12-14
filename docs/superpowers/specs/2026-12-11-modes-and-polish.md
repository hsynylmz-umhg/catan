# Şartname: Son iyileştirmeler + RUSH, Seferler (deniz) ve Muhafızlar (şövalye) modları

Tarih: 2026-12-11. Kaynak: kullanıcının 2026-12-11 isteği. Bu belge dört planın ortak şartnamesidir:

| Plan | Dal | Taban |
|---|---|---|
| `docs/superpowers/plans/2026-12-11-polish.md` | `polish` | `test` |
| `docs/superpowers/plans/2026-12-11-rush-mode.md` | `mode/rush` | `polish` |
| `docs/superpowers/plans/2026-12-11-sea-mode.md` | `mode/sea` | `mode/rush` |
| `docs/superpowers/plans/2026-12-11-knights-mode.md` | `mode/knights` | `mode/sea` |

Dallar sırayla, her biri bir öncekinin üstüne açılır (ortak varyant altyapısı ilk mod dalında kurulur, sonrakiler onu kullanır). Her dal testleri geçince GitHub'a gönderilir; `main`'e birleştirme kullanıcı onayıyla, en sonda.

## Özgünlük
Oyun özgündür (Kervan Yolu). Modlar türün bilinen mekaniklerini izler ama **isimler, kart adları, haritalar ve görseller bizimdir**. Mod adları: **RUSH**, **Seferler** (EN *Voyages*), **Muhafızlar** (EN *Wardens*). Kart/parça adları bu belgede verilir. Hazır senaryo haritaları kopyalanmaz; kendi haritalarımız çizilir.

## A. Görsel iyileştirmeler (dal `polish`)
1. **3D yapılar zemine oturmalı.** Petekler farklı yüksekliktedir; köşe ve kenarlardaki yapılar en yüksek petekte durur, alçak petek tarafında havada kalır. Her yapının altına, en alçak komşu kara peteğine kadar inen bir kaide (bina) / dolgu (yol) eklenir. Deniz tarafı hesaba katılmaz.
2. **Tema başına yapı adları** (2D, 3D, metinler):
   | Tema | road | outpost (1 puan) | keep (2 puan) |
   |---|---|---|---|
   | Anadolu Beylikleri | Yol / Road | Oba / Camp | Kale / Castle |
   | Takımada Kolonileri | Yol / Road | Bungalov / Bungalow | Liman Şehri / Harbour City |
   | Uzay Kolonileri | Hat / Line | Yerleşke / Habitat | Metropol / Metropolis |
3. **Tema başına 3D modeller**, az poligonlu (parça başına ≤ 600 üçgen), Blender'da yapılıp `.glb` olarak dışa aktarılır:
   - Anadolu: Oba = Türk çadırı (yuvarlak keçe çadır, kubbe çatı, tepede tündük halkası; taş detayı yok), Kale = mazgallı tek kule + sur parçası.
   - Takımada: Bungalov = kazık üstünde sazdan çatılı kulübe, Liman Şehri = fener kulesi + iki ev.
   - Uzay: Yerleşke = beyaz/buzlu cam kubbe, metal halka taban; Metropol = üç ince kule, cam tepe.
   - Oyuncu rengi gövdede; yüksek karşıtlık için her yapının çevresinde koyu kontur (`#0d1220`) ve açık renkli bir üst şerit.
4. **2D yapılar** da temaya göre aynı şekilleri çizer (aynı konturla).
5. **Uzay temasında iskele yok:** limanlar uzay istasyonu takas noktası (halka + yanaşma kolu) olarak gösterilir. Anadolu/Takımada ahşap iskeleyi korur.
6. Oyun sesleri değişmeyecek (kullanıcı bir kütüphane bulacak; beklemede).

## B. Yeni ferman kartı (dal `polish`)
- Kimlik `levy`. Etki: oynayan bir kaynak seçer; **diğer tüm oyuncular ellerindeki o kaynağın tamamını** oynayana verir.
- Adlar: Anadolu TR **Tekel**, EN **Corner the Market**; Takımada TR **Ambargo**, EN **Embargo**; Uzay TR **Talep Emri**, EN **Requisition**.
- Destede: standart 2, büyük 3. Diğer fermanlar gibi: alındığı tur oynanamaz, turda en fazla 1 ferman, zar öncesi de oynanabilir.

## C. Hızlı başlangıç (dal `polish`)
- Oda ayarı `quickStart` (varsayılan kapalı).
- Açıksa kurulum: 1. tur (sıra ile) **köy + 1 yol**, kaynak yok. 2. tur (ters sıra) **şehir + 2 yol**; şehrin komşu olduğu her üretken petekten **2'şer** kaynak alınır.
- 2. turdaki ilk yol şehre değmeli; ikinci yol şehre ya da bu turda konan ilk yola bağlı olmalı.
- Muhafızlar modunda kullanılmaz (o mod kendi resmi kurulumunu kullanır, bkz. E).

## D. RUSH modu (dal `mode/rush`) — kullanıcının kuralları
1. **Sıra yok.** Tüm oyuncular istedikleri an, paralel olarak inşa eder, ferman alır/oynar, takas yapar.
2. **Otomatik zar.** Zar sunucu tarafından düzenli aralıklarla atılır (oda ayarı). Üretim herkese aynı anda dağıtılır.
3. **7.** Her 7'de bir sonraki oyuncu eşkıyayı taşır (oyuncular sırayla). Taşıyan oyuncu bunu yaparken diğerleri oynamaya devam eder. Bir sonraki 7'de eşkıyayı taşıyacak oyuncunun yanında her zaman eşkıya simgesi görünür.
4. **Kart atma.** Varsayılan sınır 9: elinde 9'dan fazla kaynak olan yarısını (aşağı yuvarlayarak) atar. Kart atma gerekiyorsa yalnızca atması gerekenler hamle yapabilir; diğer herkes kilitlenir. Atmalar bitince oyun sürer.

Boşlukları dolduran kararlar (kullanıcı onayına sunuldu):
- Zar aralığı seçenekleri 5, 10, 15, 20, 30, 45, 60 sn; **varsayılan 10 sn**. Kart atma sınırı seçenekleri 7, 9, 11; **varsayılan 9**.
- Kart atma beklenirken **ve** eşkıya taşınmayı beklerken zar saati durur; işlem bitince sayaç baştan başlar. Eşkıyayı taşıyan oyuncunun 30 sn süresi vardır; dolarsa sunucu rastgele yasal bir petek ve rastgele bir aday seçer.
- Zaman sınırı içinde yeni 7 gelemez (zar durduğu için); sıradaki taşıyıcı her 7'de bir koltuk ilerler.
- Fermanlar: alınan kart bir sonraki zara kadar oynanamaz; her oyuncu iki zar arasında en fazla 1 ferman oynar. Pazarlık o oyuncu için bir sonraki zara kadar geçerli; Kervan'ın bedava yolları da öyle. Akıncı oynayan, eşkıyayı o an kendisi taşır (bekleyen bir taşıma varken oynanamaz).
- Takas: her oyuncunun aynı anda bir açık teklifi olabilir; teklifler herkese görünür.
- Puan hedefine ulaşan, hangi an olursa olsun kazanır.
- Kurulum klasik sıralı kurulumdur (hızlı başlangıç dahil); bittiğinde RUSH başlar.
- RUSH'ta yüz yüze zar kullanılamaz (zar her zaman sanal).

## E. Seferler modu (dal `mode/sea`) — tanınmış deniz genişlemesi mekaniği
- **Harita:** deniz ve adalar. Bir ana ada + birkaç küçük ada, aralarında en az bir deniz peteği; dış halka tamamen deniz. Yeni araziler: `sea` (üretmez) ve `gold` (*Altın Ocağı* / *Gold Field*): üretimde her köy 1, her şehir 2 **istediği** kaynağı alır. Altın yalnızca küçük adalarda. Haritalar kendi şablonlarımızdır; arazi ve sayılar tohumla karıştırılır.
- **Kurulum** yalnızca ana adada; kurulum yolu yerine (kıyıdaki köye) gemi de konabilir.
- **Gemi** (*Gemi / Ship*, Uzay'da *Mekik / Shuttle*): maliyet 1 kereste + 1 yün, sınır 15. Yalnız en az bir yanı deniz olan kenarlara konur (kıyı kenarına yol da gemi de konabilir; kara-kara kenarına yalnız yol, deniz-deniz kenarına yalnız gemi).
- Gemi; kendi binasına ya da (rakip binası olmayan köşeden) kendi gemisine bağlanmalı. **Yol ile gemi yalnızca kendi binasının bulunduğu köşede birleşir.** Köy, kendi yoluna **veya gemisine** değen yasal köşeye kurulabilir.
- **Gemi taşıma:** turda bir kez, açık uçtaki (bir ucunda ne kendi binası ne kendi başka gemisi olan) ve bu tur yapılmamış bir gemi, başka bir yasal gemi yerine taşınabilir. Kapalı hat (iki binayı bağlayan) taşınamaz.
- **Korsan** (*Korsan / Pirate*): oyun başında tahta dışında ve etkisizdir; ilk 7 veya Akıncı kartıyla bir deniz peteğine konur (kural kitabı). 7'de veya Akıncı kartında oyuncu ya eşkıyayı (kara) ya korsanı (deniz) taşır. Korsan, peteğine komşu gemisi olan bir rakipten kart çalar. Korsan peteğinin kenarlarına gemi yapılamaz/taşınamaz.
- **En Uzun Güzergâh** yol + gemi zincirinden hesaplanır (geçiş yalnız kendi binası olan köşede).
- **Ada ödülü:** bir oyuncunun ana ada dışındaki her adaya kurduğu **ilk** köy +2 puan.
- Kervan kartı 2 yol **veya** gemi (karışık) verir.
- Hedef puan varsayılan 14 (izinli 10–16). Limanlar ana ada kıyısındadır.

## F. Muhafızlar modu (dal `mode/knights`) — tanınmış şehir/şövalye genişlemesi mekaniği
- **Hedef** 13. Fermanlar ve En Güçlü Muhafız bonusu yoktur; yerine gelişim kartları gelir.
- **Kurulum:** 1. tur köy + yol; 2. tur (ters) **şehir + yol**; şehrin komşu petek başına 1 kaynak.
- **Mallar** (commodity): şehir ormanda 1 kereste + 1 *kâğıt*, yaylada 1 yün + 1 *kumaş*, madende 1 demir + 1 *sikke*; tarla ve taş ocağında 2 kaynak. Tema adları: Anadolu Kâğıt/Kumaş/Akçe; Takımada Harita/Yelken Bezi/İnci; Uzay Veri/Nanolif/Kredi.
- **El sınırı** 7 (kaynak + mal); her **sur** (2 taş, yalnız şehrin altına, oyuncu başına en çok 3) sınırı 2 artırır.
- **Zarlar:** kırmızı + sarı üretim zarı ve **olay zarı** (3 yüz *istila gemisi*, 3 yüz kapı: ticaret/sarı, siyaset/mavi, ilim/yeşil). Sıra: (1) önce olay zarı: gemi yüzüyse istila ilerler, yolun sonuna (7. adım) varırsa saldırı; kapı yüzüyse o renkte seviyesi ≥ 1 olup kırmızı zar ≤ seviye + 1 olan herkes (sıradaki oyuncudan başlayarak) o desteden 1 kart çeker — toplam 7 olsa bile; (2) sonra üretim ya da 7.
- **İstila saldırısı:** güç = haritadaki şehir sayısı (metropollü şehir de bir kez sayılır); savunma = tüm **etkin** muhafızların gücü toplamı. Savunma ≥ güç ise: en büyük katkıyı tek başına yapan **Koruyucu** puan kartı (+1) alır; eşitlikte eşitler istediği desteden 1 gelişim kartı çeker. Güç > savunma ise: en az katkıyı yapan ve metropol olmayan şehri olan oyuncular birer şehir kaybeder (şehir köye döner, suru gider). Sonra tüm muhafızlar etkisizleşir, gemi başa döner. **Eşkıya ilk saldırıdan önce hareket etmez** (7'de yine kart atılır).
- **Şehir gelişimi:** ticaret (kumaş), siyaset (sikke), ilim (kâğıt), seviye 0–5; n. seviye n mal; en az bir şehir gerekir. Seviye 3 yetenekleri: ticaret → mallarda 2:1 banka; siyaset → ustalaşmış muhafız; ilim → **su kemeri** (7 dışındaki bir zarda hiç üretim almazsan 1 kaynak seç). Bir yolda 4. seviyeye ilk ulaşan bir şehrini **metropol** yapar (+2 puan, saldırıda kaybedilmez); başkası o yolda 5'e ilk çıkarsa (sahibi 4'teyken) metropolü alır.
- **Muhafız:** temel (1), güçlü (2), usta (3); her seviyeden oyuncu başına 2. Kurma 1 yün + 1 demir (kendi yoluna bağlı boş köşe; köy mesafe kuralı yok), yükseltme 1 yün + 1 demir (usta için siyaset ≥ 3; turda aynı muhafız bir kez), etkinleştirme 1 buğday. Etkin muhafız (bu tur etkinleşmediyse) eylem yapıp etkisizleşir: kendi yolu üzerinden başka köşeye gider, daha zayıf rakip muhafızı yerinden eder (sahibi onu bağlı boş köşeye taşır, yer yoksa kalkar), komşu olduğu petekteki eşkıyayı kovar (eşkıyayı taşır + çalar). Muhafızlar rakip yollarını keser.
- **Gelişim kartları:** 3 deste × 18. Elde en çok 4 (puan kartları sayılmaz; fazlası seçilip atılır). Kendi turunda, zardan sonra istediğin kadar oynanır (Simya zardan önce). Oynanan kart destenin altına gider. Puan kartları hemen açılır.
  | Deste | Kart (adet) — etki |
  |---|---|
  | İlim (yeşil) | **Simya** (2) zar öncesi üretim zarlarını seç · **Mucit** (2) 2, 12, 6, 8 dışındaki iki sayı pulunu değiştir · **Vinç** (2) gelişim 1 mal ucuz · **Mühendis** (1) bedava sur · **Sulama** (2) binana komşu her tarla için 2 buğday · **Hekim** (2) şehir 2 demir + 1 buğday · **Madencilik** (2) binana komşu her maden için 2 demir · **Matbaa** (1) +1 puan · **Yol Yapımı** (2) 2 bedava yol · **Demirci** (2) 2 muhafızı bedava yükselt |
  | Ticaret (sarı) | **Liman Ticareti** (2) her rakibe 1 kaynak ver, karşılığında 1 malını al · **Baş Tüccar** (2) senden çok puanlı birinin elini gör, 2 kart al · **Tüccar** (6) kendi binana komşu bir kara peteğine tüccar koy: o kaynakta 2:1, tüccar sendeyken +1 puan · **Tüccar Filosu** (2) bu tur bir kaynak/mal türünde 2:1 · **Kaynak Tekeli** (4) bir kaynak söyle, herkes en çok 2 verir · **Mal Tekeli** (2) bir mal söyle, herkes en çok 1 verir |
  | Siyaset (mavi) | **Kadı** (2) eşkıyayı taşı, komşu binası olan herkesten 1 rastgele kart çal · **Anayasa** (1) +1 puan · **Kaçak** (2) bir rakip (kendi seçtiği) muhafızını kaldırır, sen aynı güçte bir muhafızı bedava koyarsın · **Elçi** (2) açık uçlu bir yolu kaldır (kendininse başka yere koyabilirsin) · **Entrika** (2) kendi yoluna bağlı köşedeki rakip muhafızı yerinden et · **Sabotajcı** (2) puanı seninkine eşit ya da fazla olan herkes elinin yarısını atar · **Casus** (3) bir rakibin gelişim kartlarını gör, puan olmayan birini al · **Komutan** (2) tüm muhafızlarını bedava etkinleştir · **Düğün** (2) senden çok puanlı herkes sana seçtiği 2 kartı verir |
- Kart adları tema bağımsızdır (TR/EN). İstila adı: Anadolu *Yağmacı Donanması*, Takımada *Fırtına Filosu*, Uzay *Göktaşı Sürüsü*.
- Büyük harita (5–6 oyuncu) aynı kurallar ve aynı destelerle oynanır (karar, kullanıcı onayına sunuldu).

## Ortak kurallar
- Modlar birbirini dışlar: `variant` ∈ `classic | rush | sea | knights`. Hızlı başlangıç classic, rush ve sea ile birlikte seçilebilir.
- Kayıtlı eski oyunlar `variant` alanı yoksa `classic` sayılır.
- Sunucu otoriterdir; motor saf ve deterministik kalır; zarlar sunucunun kriptografik üretecinden gelir.
- Her dal: typecheck temiz, tüm testler geçer, gerçek sunucu + botlarla tarayıcıda denenir, `docs/RULES.md` ve `docs/DEVLOG.md` güncellenir, GitHub'a gönderilir.
