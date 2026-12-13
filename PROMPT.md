# Altyazı Koçu — Chrome Eklentisi Ana Prompt / Spesifikasyon

Bu dosya, eklentiyi yazan tüm agentların ortak sözleşmesidir. Kendi dosyalarını yazarken
buradaki isimlere, mesaj şekillerine ve depolama anahtarlarına **birebir** uy; diğer
agentlar aynı anda, senin kodunu görmeden, bu sözleşmeye göre yazıyor.

## 0. KAPSAM: Netflix + tüm video siteleri (bu bölüm önceliklidir)

Eklenti yalnızca Netflix'te değil, altyazılı HTML5 video oynatan **her sitede** çalışmalıdır
(JW Player, Video.js, Plyr, hls.js, Shaka, ArtPlayer, DPlayer vb. kullanan film siteleri; çoğunda
oynatıcı **farklı kaynaklı bir iframe** içindedir). Aşağıdaki bölümlerde "Netflix" diye anlatılan
davranışlar genel durumun Netflix'e özel halidir; bu bölümle çelişen her yerde bu bölüm geçerlidir.

### 0.1 Manifest farkları
- `host_permissions: ["<all_urls>"]`, `permissions: ["storage", "activeTab"]`
- İki content script girdisi de `matches: ["<all_urls>"]`, `all_frames: true`, `match_about_blank: true`.

### 0.2 Site bağdaştırıcısı (content.js içinde)
`isNetflix = location.hostname.endsWith("netflix.com")`.
- **Sarma:** Netflix'te yalnızca bridge `seek`; diğer sitelerde doğrudan `video.currentTime = ms / 1000`.
- **Etkinleşme:** Netflix'te `/watch/` yolu. Diğer sitelerde: çerçevede (frame) uygun bir `<video>`
  bulunduğunda (görünür, en büyük alanlı, genişlik ≥ 200 px; yeni eklenen videolar için MutationObserver)
  ve bir altyazı kaynağı tespit edildiğinde "oturum" başlar. Altyazı kaynağı yokken overlay
  görünmez ve **hiçbir tuş yutulmaz** (kullanıcı sıradan sitelerde q/a/d yazabilmeli).
- **Site anahtarı:** `siteHost = (location.ancestorOrigins?.length ? new URL(location.ancestorOrigins[location.ancestorOrigins.length-1]).hostname : location.hostname)`.
  `settings.disabledSites` (string dizisi, varsayılan `[]`) bu hostu içeriyorsa o sitede eklenti kapalıdır.
  DEFAULT_SETTINGS'e `disabledSites: []` eklenir.

### 0.3 Altyazı kaynakları (öncelik sırasıyla)
1. **Netflix:** bridge track'leri + DOM doğrulaması (7.2).
2. **`video.textTracks`:** `kind` `subtitles`/`captions` olan, `mode` `showing` (ya da bizim gizlediğimiz
   `hidden`) ve `cues` dolu track → doğrudan cue modu (doğrulama gerekmez). `cues` zamanla dolabilir
   (hls.js parça parça ekler): `addtrack`, `change`, `cuechange` olaylarını ve periyodik (≈1 sn) yeniden
   okumayı kullan. Cue metni `VTTCue.text` içindeki etiketlerden arındırılır. Kullanıcı oynatıcıdan
   altyazıyı kapatınca (`disabled`) overlay gizlenir.
   Yerel çizimi gizlemek için track `mode`'una dokunma; bunun yerine videoya `ak-hide-cue` sınıfı ekle
   ve `video.ak-hide-cue::cue { color: transparent; background: transparent; text-shadow: none; }` kullan.
3. **Bridge track'leri (ağdan yakalanan .vtt/.srt/.ttml) + DOM doğrulaması:** oynatıcı altyazıyı kendi
   DOM'unda çiziyorsa (aşağıdaki kapsayıcılar) 7.2'deki eşleştirme aynen uygulanır. Sayfada bilinen
   bir altyazı kapsayıcısı yok ama tam olarak bir bridge track'i varsa ve textTracks boşsa, o track
   doğrulamasız kullanılabilir.
4. **Yalnızca DOM modu** (7.1): bilinen altyazı kapsayıcılarını izle.

Bilinen altyazı kapsayıcı seçicileri (tek bir sabit dizi; hem gözlem hem `hideNative` için):
`.player-timedtext` (Netflix), `.jw-text-track-display`, `.jw-captions`, `.vjs-text-track-display`,
`.plyr__captions`, `.shaka-text-container`, `.art-subtitle`, `.dplayer-subtitle`, `.fp-captions`,
`.bmpui-ui-subtitle-overlay`, `.mejs__captions-layer`, `.ytp-caption-window-container`.

### 0.4 Overlay konumu (tüm siteler için tek yöntem)
`#ak-root`, `document.fullscreenElement ?? document.body` içine eklenir, `position: fixed`,
ve aktif videonun `getBoundingClientRect()` kutusuna hizalanır (boyut değişimi, kaydırma, tam ekran
değişimi ve düşük frekanslı periyodik kontrolle güncellenir). Tam ekran öğesi `<video>`'nun kendisiyse
overlay çizilemez; bu durumda bir kez toast yerine sessizce yerel altyazı geri gösterilir.
`z-index: 2147483647`. Sayfanın CSS'inden etkilenmemek için overlay bir **Shadow DOM** içinde
kurulmalı (`attachShadow({mode:"open"})`; `overlay.css` içeriği shadow'a `<style>` olarak
`chrome.runtime.getURL("src/content/overlay.css")` üzerinden `fetch` ile ya da `<link>` ile yüklenir —
bunun için manifest'te `web_accessible_resources: [{ resources: ["src/content/overlay.css"], matches: ["<all_urls>"] }]`
bulunur; content_scripts `css` alanı kullanılmaz). `::cue` ve yerel kapsayıcı gizleme kuralları ise
shadow dışına, sayfaya küçük bir `<style id="ak-page-style">` olarak eklenir.

### 0.5 Çerçeveler arası klavye
Oynatıcı iframe içindeyken odak üst sayfada olabilir. Bu yüzden:
- Oturumu olan çerçeve, `window.parent`'a (zincir boyunca yukarı) `{__ak:true, from:"content", type:"session", active:true|false}`
  yollar (`postMessage(msg, "*")`). Her çerçeve, hangi alt iframe'lerinin (`event.source`) aktif oturum
  bildirdiğini tutar ve bilgiyi kendi üstüne iletir.
- Kendi oturumu olmayan ama aktif oturumlu alt çerçevesi olan bir çerçevede Q/A/D/W/E basılırsa
  (aynı koşullar: girdi alanında değil, değiştirici tuş yok) tuş yutulur ve ilgili alt çerçeveye
  `{__ak:true, from:"content", type:"key", code}` iletilir; alt çerçeve oturumu varsa işler, yoksa
  kendi aktif alt çerçevesine aktarır.
- Çerçeveler arası mesajlarda yalnızca `__ak`, `from`, `type` ve beklenen alan tipleri doğrulanır;
  `key` mesajı yalnızca izinli beş `code` değerini kabul eder. Başka hiçbir veri çerçeveler arasında taşınmaz.

### 0.6 Bridge farkları (Agent A)
- Tüm sitelerde ve tüm çerçevelerde çalışır; bu yüzden **çok temkinli** olmalı.
- Netflix'te (`hostname` netflix.com ile bitiyorsa): 6. bölümdeki `nflxvideo.net` koklama kuralı.
- Diğer sitelerde yanıt **yalnızca** şu durumlarda okunur: URL yolu `.vtt`, `.srt`, `.ttml`, `.dfxp`,
  `.xml` (yalnızca TTML çıkarsa kullanılır) ile bitiyorsa (sorgu dizesi hariç) ya da `Content-Type`
  `text/vtt`, `application/x-subrip`, `application/ttml+xml` içeriyorsa. Başka hiçbir yanıt
  klonlanmaz/okunmaz. Boyut sınırı 5 MB.
- **SRT ayrıştırıcı** eklenir (`HH:MM:SS,mmm --> HH:MM:SS,mmm`; `format: "srt"`). `track.format` artık `"ttml" | "vtt" | "srt"`.
- HLS parçalı WebVTT (`X-TIMESTAMP-MAP` içeren küçük dosyalar) yok sayılır — bunlar zaten `video.textTracks`'e düşer.
- `seek` komutu Netflix dışı sitelerde `{ok:false, error:"not-netflix"}` döner (content orada kendi sarar).
- Bridge yalnızca aynı pencereye (`window.postMessage(msg, location.origin)`; origin `"null"` ise `"*"`) yayın yapar.

### 0.7 Kayıt alanları (Netflix dışı)
`title`: `document.title` (iframe'de anlamsızsa/boşsa `siteHost`). `url`: Netflix'te `?t=` ekli adres;
diğer sitelerde üst sayfanın bilinebilen adresi (`location.ancestorOrigins` varsa en üst origin, yoksa `location.href`).

### 0.8 Popup farkı (Agent D)
Popup, `chrome.tabs.query({active:true, currentWindow:true})` ile etkin sekmenin hostunu alır ve
"Bu sitede kapalı" anahtarı gösterir (`settings.disabledSites`'a ekler/çıkarır). Metinlerde yalnızca
"Netflix" deme; "Netflix ve altyazılı video oynatan diğer siteler" kapsamını yansıt.

### 0.9 Kelime durumları: biliyorum / bilmiyorum / yeni (sonradan eklendi, önceliklidir)

Her kelimenin üç durumundan biri vardır; ek depolama yok, mevcut `words` şeması kullanılır:
- **yeni**: `words` içinde yok (kullanıcı henüz işaretlemedi).
- **bilmiyorum**: `words` içinde, `learned: false`.
- **biliyorum**: `words` içinde, `learned: true`. (Bilinen kelimelerde `translation`/`sentence` boş olabilir.)

Service worker değişmez: yeni kayıt için `saveWord` gönderilen `learned` değerini kabul eder; mevcut
kaydın durumunu değiştirmek için `updateWord {id, patch:{learned}}` kullanılır (mevcut kayıtta `saveWord`
`learned`'ı korur).

**Altyazı renkleri (Agent B):** her kelime span'i durumuna göre sınıf alır —
`ak-word--unknown` (kehribar, belirgin), `ak-word--known` (sade beyaz, işaretsiz), `ak-word--new`
(soğuk açık mavi tonda ince alt çizgi; kehribardan açıkça ayırt edilir). Yalnızca harf içeren
belirteçler durum alır (sayılar/noktalama almaz). `ak-word--saved` sınıfı yerine bunlar kullanılır.
`settings.highlightSaved` bilmiyorum renklendirmesini, yeni ayar `settings.highlightNew`
(varsayılan `true`, DEFAULT_SETTINGS'e eklenir) yeni kelime işaretini açıp kapatır.
`words` değişince görünen altyazı anında yeniden renklendirilir.

**Kelime kartı (Agent B, 7.7'yi günceller):** tek "Kaydet" yerine iki düğme: **Bilmiyorum** ve
**Biliyorum**; kelimenin şu anki durumu kartta görünür ve ilgili düğme seçili gösterilir.
- Bilmiyorum: yeni ise `saveWord` (tüm bağlam alanlarıyla, `learned:false`); biliyorum ise `updateWord {learned:false}`.
- Biliyorum: yeni ise `saveWord` (`learned:true`, bağlam alanları yine doldurulur); bilmiyorum ise `updateWord {learned:true}`.
- Kayıtlıysa ayrıca **Kaldır** (yeniye döner).
- Kart açıkken klavye: `1` = Bilmiyorum, `2` = Biliyorum, `Enter` = Bilmiyorum, `Escape` = kapat
  (bu tuşlar da yutulur). İşaretleme sonrası kısa toast ve kart kapanır.
- Kartta ayrıca **"Cümledeki diğer yeni kelimeleri biliyorum"** düğmesi: o cue'daki durumu "yeni"
  olan diğer tüm kelimeler için sırayla `saveWord` (`learned:true`, `translation:""`, bağlam alanlarıyla). Yeni kelime yoksa düğme gizlenir.

**Kelime Defteri (Agent D, 9'u günceller):** durum filtresi belirgin sekmeler olur:
**Bilmediklerim** (varsayılan) / **Bildiklerim** / **Tümü**, her birinde sayı. Her satırda durumu
değiştiren anahtar ("Biliyorum" ↔ "Bilmiyorum"). Çevirisi/cümlesi boş kayıtlar düzgün görünür
(boş alanlar çizilmez). Çalışma modu yalnızca bilmediklerimle çalışır. Arayüzde "öğrenildi/öğreniliyor"
yerine "biliyorum/bilmiyorum" terimleri kullanılır. Bildiklerim sekmesinde çoklu satır kalabalık
etmesin diye daha kompakt satır düzeni kullanılabilir.

**Popup (Agent D, 8'i günceller):** "Yeni kelimeleri işaretle" anahtarı (`highlightNew`), bilmediklerim /
bildiklerim sayıları ve üç rengin küçük bir açıklaması (lejant: yeni / bilmiyorum / biliyorum).

### 0.10 Kalıcı önbellek, cihaz içi AI, örnek cümleler, bulanık çeviri (sonradan eklendi, önceliklidir)

Kullanıcı isteği: (1) bir kelime bir kez sorgulandıysa bir daha ağa/AI'ye gidilmesin; (2) isteğe bağlı,
popup'tan indirilebilen, bilgisayarda çalışan AI; AI yalnızca eklenti açıkken ve gerçekten gerektiğinde
çalışsın, yanıtlar birkaç saniyeyi geçmesin; (3) kelime kartında örnek cümleler ve çevirileri;
(4) çeviri AI ile de yapılabilsin ama yavaşlık kullanıcıya yansımasın; (5) çeviri satırı bulanık
gösterilebilsin, üstüne gelince açılsın ve sonraki cümleye kadar açık kalsın.

**Kullanılan teknoloji:** Chrome'un yerleşik (built-in) cihaz içi AI API'leri — harici indirme/sunucu yok:
- **Prompt API** (`LanguageModel`, Gemini Nano): kelime açıklaması + örnek cümle üretimi.
- **Translator API** (`Translator`): cihaz içi cümle çevirisi (LLM'den çok daha hızlı; "AI ile çeviri" budur).
- Bu API'ler sürümden sürüme değişti. **Yazmadan önce güncel belgeleri oku** (developer.chrome.com/docs/ai/
  altında built-in APIs, prompt-api, translator-api, ve extensions/reference/api/offscreen) ve gerçek
  imzalara göre yaz; ezberden yazma. Her kullanım özellik algılamalı (`"LanguageModel" in self` vb.)
  olmalı; API yoksa eklentinin geri kalanı aynen çalışır.

**Yeni ayarlar (DEFAULT_SETTINGS'e eklenir, herkes kopyalar):**
```js
highlightNew: true,          // 0.9
blurTranslation: false,      // çeviri satırını bulanık göster
aiEnabled: false,            // kelime kartında AI açıklaması/örnekleri
translationEngine: "google", // "google" | "device"
learnLang: "en"              // öğrenilen (izlenen) dil — dil paketi indirme ve kaynak dil yedeği
```

**Yeni depolama anahtarları (yalnızca service worker yazar):** `lookupCache`, `aiCache` — nesne,
anahtar → `{v: sonuç, t: Date.now()}`. Sınır: lookupCache 4000, aiCache 2000 giriş; aşılınca en eski
`t`'ye göre budanır. Yazımlar toplu/gecikmeli (ör. 2 sn debounce) yapılır ki her sorguda koca nesne
yeniden yazılmasın; worker uyanınca bir kez belleğe yüklenir.

**Mimari — offscreen belge (Agent C):** AI oturumları `src/offscreen/offscreen.html` + `offscreen.js`
içinde yaşar (içerik betikleri yabancı sitelerin iframe'lerinde çalıştığı için AI'yi oradan çağırmak
güvenilmez). Worker ilk AI isteğinde offscreen belgeyi **tembel** oluşturur (`chrome.offscreen`,
manifest'e `"offscreen"` izni; geçerli bir `reasons` değerini güncel belgelere göre seç ve
`justification` yaz), ~10 dk AI isteği gelmezse kapatır. Eklenti kapalıyken (`enabled:false`) ya da
ilgili ayar kapalıyken offscreen hiç oluşturulmaz. Model indirme **asla** worker/offscreen'den
başlatılmaz (kullanıcı hareketi gerekir) — yalnızca popup'taki düğmeyle; offscreen yalnızca
`availability()` "available" ise oturum açar, değilse hata kodu döner.
Worker ↔ offscreen mesajları `chrome.runtime.sendMessage` ile, `target: "offscreen"` alanıyla ayrışır
(worker `target`'lı mesajları kendi işleyicisinde yok sayar; offscreen yalnızca `target:"offscreen"` olanları işler).

**Service worker API değişiklikleri (Agent C sağlar):**
| İstek | Yanıt |
|---|---|
| `translate` (aynı) | `{ok, translation, detectedLang, engine: "google"\|"device"}` |
| `lookup` (aynı) | `{ok, translation, alternatives, detectedLang, definitions: string[], examples: string[], cached: boolean}` |
| `{type:"aiWord", word, sentence, from, to}` | `{ok, meaning: string, examples: [{text, translation}], cached}` ya da `{ok:false, error, code}` |
| `{type:"aiWarm"}` | `{ok}` — AI açıksa ve model hazırsa offscreen'i ve temel oturumu önceden hazırlar; değilse hiçbir şey yapmaz |
| `{type:"clearCache"}` | `{ok}` — lookupCache + aiCache + bellek önbellekleri |

- `lookup`: önce kalıcı önbellek (`from|to|id`); yoksa Google ucu, isteğe `&dt=bd&dt=md&dt=ex` eklenir.
  `definitions` (data[12]) ve `examples` (data[13], `<b>` etiketleri atılmış, en fazla 3) **en iyi çabayla**
  ayrıştırılır — bu alanlar çoğu kelimede/dilde boş gelebilir; ayrıştırma hatası asla lookup'ı düşürmez. Sonuç kalıcı önbelleğe yazılır.
- `translate` yönlendirme: `settings.translationEngine === "device"` ve `from` somut bir dil ise
  (auto değil) offscreen'deki `Translator` denenir; 1500 ms içinde yanıt yoksa, API/dil paketi hazır
  değilse ya da hata olursa sessizce Google'a düşülür. `from` auto ise Google kullanılır (dil algılaması
  oradan gelir; content sonraki isteklerde `from`'u gönderir). Cümle çevirileri bellek LRU'sunda kalır
  (kalıcı değil). Offscreen, dil çifti başına tek `Translator` nesnesini yeniden kullanır.
- `aiWord`: `settings.enabled && settings.aiEnabled` değilse `code:"ai-disabled"`. Önce `aiCache`
  (`from|to|id`). Yoksa offscreen'de Prompt API: önceden ısıtılmış temel oturum (kısa sistem yönergesi)
  her istekte `clone()` edilir ve iş bitince yok edilir. Model **kaynak dilde** çok kısa çıktı üretir:
  kelimenin bu cümledeki anlamını anlatan tek kısa cümle + 2 kısa (≤ 12 kelime), gündelik örnek cümle;
  JSON şema kısıtıyla (`responseConstraint`) `{meaning, examples: string[]}`. Hedef dile çevirileri
  LLM yapmaz: `meaning` ve örnekler mevcut çeviri hattıyla (device/Google) çevrilir — `meaning` hedef
  dilde döner, `examples[i] = {text: kaynak dilde, translation: hedef dilde}`. Toplam süre sınırı 8 sn
  (`AbortController`); aşılırsa `code:"ai-timeout"`. Model hazır değilse `code:"ai-unavailable"`,
  dil desteklenmiyorsa `code:"ai-unsupported-lang"`. Başarılı sonuç `aiCache`'e yazılır.
  Diğer kodlar: `"ai-error"`.
- `saveWord` girişine isteğe bağlı `examples: [{text, translation}]` (en fazla 3, her metin ≤ 300) alanı
  eklenir; worker temizleyip saklar. Mevcut kayıtta boşsa yenisiyle dolar.

**Content (Agent B):**
- *Bulanık çeviri:* `blurTranslation` açıkken çeviri satırı `filter: blur(...)` ile okunmaz gösterilir;
  fare üstüne gelince (ya da klavyeden **R** tuşu — `KeyR`, diğer kısayollarla aynı kurallar) açılır ve
  **cue değişene kadar açık kalır**; yeni cue yine bulanık başlar. Otomatik duraklatmada bekleyen cue
  için de aynı. `showTranslation` kapalıysa satır hiç yok.
- Yalnızca ekranda görünen cue'nun çevirisi gösterilir (ön-yükleme arka planda kalabilir; `translationEngine`
  "device" iken ön-yükleme 2 cue ile sınırlanır).
- Algılanan kaynak dil (`detectedLang` ya da `track.lang`) oturum boyunca hatırlanır ve sonraki
  `translate`/`lookup`/`aiWord` isteklerinde `from` olarak gönderilir; bilinmiyorsa `"auto"`.
- *Kelime kartı:* `lookup` yanıtındaki `definitions`/`examples` varsa gösterilir. `settings.aiEnabled`
  ise kart açılır açılmaz `aiWord` istenir (kart Google sonucunu beklemeden gösterir; AI bölümü iskeletle
  yüklenir, gelince dolar; kart kapanmış ya da kelime değişmişse yanıt yok sayılır). AI bölümü: anlam +
  örnek cümleler ve altlarında çevirileri. Hata kodlarında tek satır sakin bilgi ("AI hazır değil —
  eklenti penceresinden indirebilirsin" / "Zaman aşımı" vb.); `ai-disabled`'da bölüm hiç çizilmez.
  Kaydederken eldeki örnekler (`aiWord` örnekleri, yoksa lookup örnekleri `{text, translation:""}`) `entry.examples`'a konur.
- Oturum başladığında (altyazı kaynağı bulundu) `enabled && aiEnabled` ise bir kez `{type:"aiWarm"}` gönderilir.
  Oturum yokken AI ile ilgili hiçbir mesaj gönderilmez.

**Popup (Agent D):** popup uzadığı için bölümlere ayrılır (ör. Genel / Görünüm / Cihaz içi AI; katlanabilir
ya da sekmeli). Yeni öğeler:
- "Çeviriyi bulanık göster (üstüne gelince açılır)" anahtarı; kısayol özetine **R** eklenir.
- "Öğrendiğim dil" seçimi (`learnLang`).
- **Cihaz içi AI** bölümü — popup bir eklenti sayfası olduğundan API'leri doğrudan çağırır:
  - Kelime yardımcısı (Gemini Nano): `LanguageModel.availability(...)` durumunu göster
    (hazır / indirilebilir / indiriliyor %… / bu cihazda desteklenmiyor). "AI'yi indir" düğmesi tıklamada
    `LanguageModel.create({monitor})` ile indirmeyi başlatır, `downloadprogress` ile ilerleme çubuğu,
    bitince oturumu yok eder. `aiEnabled` anahtarı yalnızca model hazırken açılabilir.
    İndirme boyutu/gereksinimler için kısa, dürüst bir not (birkaç GB disk alanı, uygun donanım).
  - Cihaz içi çeviri: `Translator.availability({sourceLanguage: learnLang, targetLanguage: targetLang})`
    durumu, "Dil paketini indir" düğmesi (`Translator.create({..., monitor})`), ve "Çeviri motoru"
    seçimi (Google / Cihaz içi). Paket hazır değilken "Cihaz içi" seçilebilir ama altında
    "paket hazır olana kadar Google kullanılır" notu görünür.
  - Popup kapanınca indirme sürer mi belirsizdir; kullanıcıya "indirme bitene kadar bu pencereyi açık tut" notu göster.
- "Önbelleği temizle" düğmesi (`clearCache`), önbellekteki kelime sayısıyla.
**Kelime Defteri (Agent D):** kayıtta `examples` varsa bağlam cümlesinin altında örnek cümleler + çevirileri gösterilir; çalışma kartının arka yüzünde de.

### 0.11 Görünüm ayarları (sonradan eklendi, önceliklidir)

Kullanıcı altyazının görünümünü ayrıntılı ve güzel bir arayüzle ayarlayabilmeli.

**Yeni ayarlar (DEFAULT_SETTINGS'e eklenir, herkes kopyalar):**
```js
translationScale: 0.8,          // çeviri satırının orijinale oranı, 0.5 – 1.2
bgOpacity: 0.55,                // altyazı kutusu zemin opaklığı, 0 – 1
position: "bottom",             // "bottom" | "top"
offsetY: 14,                    // seçili kenardan uzaklık, video yüksekliğinin %'si, 4 – 40
fontFamily: "sans",             // "sans" | "serif"
fontWeight: 600,                // 400 – 800, adım 100
textShadow: true,               // metin gölgesi/kontur (zemin saydamken okunaklılık)
originalColor: "#ffffff",
translationColor: "#f2d9a0",
colorUnknown: "#f2b84b",        // "bilmiyorum" kelime rengi
colorNew: "#8ecbff"             // "yeni" kelime işareti rengi
```
Renkler yalnızca `/^#[0-9a-f]{6}$/i` ile eşleşiyorsa uygulanır; sayılar aralığa sıkıştırılır; geçersiz değer → varsayılan.

**Content (Agent B):** tüm bu değerler shadow host üzerinde CSS değişkeni olarak uygulanır ve
`overlay.css` yalnızca değişkenleri kullanır: `--ak-scale`, `--ak-tr-scale`, `--ak-bg-alpha`,
`--ak-offset` (ör. `14%`), `--ak-color-original`, `--ak-color-translation`, `--ak-color-unknown`,
`--ak-color-new`, `--ak-weight`, `--ak-font` (sans → sistem sans yığını, serif → sistem serif yığını);
`position` ve `textShadow` host üzerinde `data-ak-position="top|bottom"` ve `data-ak-shadow="on|off"`
öznitelikleriyle. Ayar değişince (onChanged) anında, yeniden çizim gerektirmeden yansır.
Kelime kartı `position: "top"` iken altyazının altında açılır.

**Popup (Agent D) — "Görünüm" sekmesi özenli tasarlanır:**
- En üstte **canlı önizleme**: koyu, film karesi hissi veren (düz koyu degrade yeterli; görsel dosyası
  yok) 16:9 bir kutu içinde örnek altyazı — orijinal satır (içinde bir "bilmiyorum" ve bir "yeni" kelime
  örneği) + çeviri satırı. Önizleme content'teki ile aynı CSS değişken adlarını kullanır ve her kontrol
  değiştiğinde anında güncellenir (bulanık çeviri ve satır gizleme anahtarları dahil; konum üst/alt önizlemede de değişir).
- **Hazır temalar** (tek tıkla birkaç ayarı birden yazar, seçili olan işaretli görünür): "Sinema"
  (varsayılanlar), "Yüksek kontrast" (zemin 0.85, beyaz + sarı, kalın), "Sade" (zemin 0, gölge açık,
  ince), "Büyük" (fontScale 1.3, translationScale 0.9). Kullanıcı elle değişiklik yapınca "Özel" olur.
- Kontroller gruplu: **Metin** (yazı boyutu, çeviri boyutu, yazı tipi sans/serif segment, kalınlık),
  **Kutu** (zemin opaklığı, metin gölgesi, konum üst/alt segment, kenardan uzaklık),
  **Renkler** (orijinal, çeviri, bilmiyorum, yeni — her biri küçük hazır renk paleti (5–6 seçenek) +
  `<input type="color">`), ardından mevcut satır/bulanık/vurgu anahtarları.
  Kaydırıcıların yanında anlık değer görünür. "Görünümü sıfırla" düğmesi yalnızca görünüm ayarlarını varsayılana döndürür.
- Kaydırıcı sürüklenirken depoya yazım ~100 ms ile seyreltilir (storage yazım sınırı), önizleme anında güncellenir.

### 0.12 Optimizasyon kuralları (sonradan eklendi, önceliklidir)

İlke: **aynı iş asla iki kez yapılmaz** — aynı kelime/cümle için ağa ya da AI'ye ikinci kez gidilmez.

**Service worker (Agent C):**
- Arama sırası her zaman: bellek → kalıcı önbellek → süren (in-flight) aynı istek → ağ/AI. `lookup`
  ve `aiWord` için de süren isteği paylaş (aynı anahtarla eşzamanlı iki çağrı tek iş üretir).
- Önbellek anahtarı kelimenin normalize `id`'siyle kurulur ("Come", "come," ve "COME" aynı giriştir).
- Cümle çevirisi LRU'su `chrome.storage.session`'a da yansıtılır (debounce'lu; ~1500 giriş / boyut sınırına
  dikkat) ki worker uykuya geçip uyanınca aynı cümleler yeniden çevrilmesin.
- Olumsuz önbellek: `ai-unsupported-lang` ve `ai-unavailable` sonuçları bellekte kısa süre (≈60 sn)
  tutulur ki her kelime tıklamasında offscreen/model yeniden yoklanmasın. `ai-timeout`/`ai-error`
  kalıcı önbelleğe **yazılmaz** (sonra yeniden denenebilsin). `aiEnabled` ya da model durumu
  değişince (ayar onChanged) olumsuz önbellek temizlenir.
- AI zaman aşımına uğrasa bile arka planda tamamlanırsa sonucu `aiCache`'e yazmak serbesttir (bir
  sonraki tıklama anında gelsin) — ama iptal edilmiş oturumu boşta çalıştırma: 8 sn sınırı yanıt içindir,
  üretim en geç 20 sn'de kesilir.
- Temel AI oturumu bir kez oluşturulup yeniden kullanılır (her istekte `clone()`); `Translator`
  nesneleri dil çifti başına bir kez oluşturulur.

**Content (Agent B):**
- Kelime kartı açılırken kelime zaten `words` içinde ve `translation` doluysa kayıt anında gösterilir;
  `lookup` yine de önbellekten ucuzdur ama kayıt varken ağ beklenmez.
- Cümle çevirileri için content içi `Map` (oturum boyunca) + aynı cümle için süren isteği paylaşma.
  A/D/W ile geri dönülen cümleler yeniden istenmez.
- A/D'ye art arda hızlı basışta ara cue'lar için çeviri istenmez: çeviri isteği cue ~150 ms ekranda
  kaldıktan sonra gönderilir (önbellekte varsa anında gösterilir). Ön-yükleme yalnızca video oynarken yapılır.
- Aynı kelime kartı tekrar açıldığında `aiWord` sonucu content belleğinden gelir (worker'a bile gidilmez).
- Boşta (oturum yok) hiçbir zamanlayıcı/rAF döngüsü çalışmaz; video dururken rAF döngüsü durur.

### 0.13 Tek tıkla AI kurulumu ve hız ayarı (sonradan eklendi, önceliklidir; 0.10'daki popup indirme düğmelerinin yerini alır)

Popup dışına tıklanınca kapandığı için uzun indirme popup'ta yapılmaz. Bunun yerine **kurulum sayfası**:
`src/setup/setup.html` + `setup.css` + `setup.js` (Agent D), sekme olarak açılır
(`chrome.tabs.create({url: chrome.runtime.getURL("src/setup/setup.html")})`).

**Popup "Cihaz içi AI" sekmesi:** yalnızca durum özeti (kelime yardımcısı: hazır / kurulmadı / desteklenmiyor;
çeviri paketi: hazır / kurulmadı; son hız ölçümü), `aiEnabled` anahtarı, çeviri motoru seçimi ve
belirgin **"AI'yi kur ve optimize et"** düğmesi (kuruluysa "Kurulumu aç / yeniden test et") → kurulum sayfasını açar.

**Kurulum sayfası — tek düğmeli sihirbaz ("Kur ve optimize et"), adımlar görünür bir listede ilerler:**
1. *Uygunluk denetimi:* API'ler var mı, `availability()` durumları. Desteklenmiyorsa nedenini ve
   gereksinimleri (Chrome belgelerindeki güncel rakamlar) sade dille göster; kalan adımlardan mümkün olanlar yine yapılır.
2. *Çeviri dil paketi:* `learnLang → targetLang` için `Translator.create({monitor})`, ilerleme çubuğu.
3. *Kelime yardımcısı modeli (Gemini Nano):* `LanguageModel.create({monitor})`, ilerleme çubuğu (yüzde + varsa boyut).
4. *Hız testi:* gerçek birer örnek istek — Translator ile kısa bir cümle çevirisi (ms) ve Prompt API
   ile 0.10'daki kelime isteğinin aynısı biçiminde bir deneme (ilk istek "soğuk" + ikinci istek "sıcak" süre).
5. *Otomatik ayar:* sonuçlara göre ayarları yazar ve ne yaptığını açıklar:
   - Translator hazır ve sıcak çeviri ≤ 400 ms → `translationEngine: "device"`, değilse `"google"`.
   - Prompt API hazır ve sıcak istek ≤ 6000 ms → `aiEnabled: true`; daha yavaşsa `aiEnabled: false`
     ve "bu cihazda AI yanıtları yavaş; istersen yine de açabilirsin" notu + elle açma anahtarı.
   - Ölçüm `chrome.storage.local` `aiBench` anahtarına yazılır:
     `{at, translatorMs, promptColdMs, promptWarmMs, learnLang, targetLang}` (bu anahtarı kurulum sayfası yazar).
- İndirme yalnızca kullanıcı düğmeye basınca başlar (kullanıcı hareketi şartı); bir adım başarısız
  olursa o adımda anlaşılır hata + "yeniden dene", diğer adımlar etkilenmez.
- Sayfa kapatılırsa indirme yarıda kalabilir; sayfada "indirme bitene kadar bu sekmeyi açık tut" notu.
  Sayfa yeniden açıldığında durumlar `availability()` ile yeniden okunur (tamamlanan adımlar işaretli gelir).
- Ayrıca sayfada: "Önbelleği temizle", ve AI'yi kaldırma hakkında dürüst not (model Chrome'a aittir;
  eklenti silemez — `chrome://on-device-internals` / Chrome ayarlarından yönetilir; bunu belgelerden doğrula, emin değilsen genel ifade kullan).
- Görsel dil popup/defter ile aynı. `clearCache` düğmesi popup'ın Genel sekmesinde de kalır.

### 0.14 Tasarım sistemi ve uygulama kabuğu (sonradan eklendi, önceliklidir; arayüz sayfalarının görsel dilini yeniden tanımlar)

Kullanıcı isteği: ayarlar ve tüm sayfalar daha modern, şık, **kurumsal, düzgün, temiz ve anlaşılır**
olsun; mobil/dar ekranda da iyi çalışsın. Bu bölüm 8, 9, 0.11 ve 0.13'teki sayfaların *işlevini*
değiştirmez; görünümünü ve düzenini tek bir sisteme bağlar. Altyazı overlay'i (content) kapsam dışıdır.

**Ortak tasarım sistemi — `src/shared/ui.css`** (tüm eklenti sayfaları bunu yükler; sayfaya özel CSS yalnızca düzen içindir):
- *Belirteçler (CSS değişkenleri):* nötr renk skalası, tek marka vurgusu (kehribar, ölçülü kullanım:
  birincil eylem, seçili durum, odak), anlamsal renkler (başarı/uyarı/hata/bilgi), 4 px tabanlı boşluk
  skalası, 2–3 köşe yarıçapı, tipografi skalası (sistem font yığını; başlık / gövde / etiket / küçük),
  ince kenarlık + çok hafif gölge. Gradyan, cam efekti, neon, emoji ikon yok. İkonlar satır içi SVG, tek çizgi kalınlığı.
- *Açık ve koyu tema:* ikisi de tam tasarlanır. Yeni ayar `uiTheme: "system" | "light" | "dark"`
  (varsayılan `"system"`, `prefers-color-scheme`); `<html data-theme>` ile uygulanır, sayfa
  yüklenirken yanıp sönme olmamalı.
- *Bileşenler:* düğme (birincil / ikincil / sade / tehlike; boyutlar), anahtar, segment, kaydırıcı,
  seçim kutusu, metin alanı, kart/bölüm, sekme, rozet, ilerleme çubuğu, toast, boş durum, modal/sayfa,
  form satırı (etiket + kısa açıklama + kontrol). Tüm durumlar: hover, odak (görünür halka), basılı,
  devre dışı, yükleniyor.
- *Erişilebilirlik:* WCAG AA kontrast (iki temada), tam klavye kullanımı, anlamlı etiketler,
  `prefers-reduced-motion`, dokunmatikte ≥ 44 px hedefler.

**Uygulama kabuğu:** Kelime Defteri, Çalış, Ayarlar, Cihaz içi AI (kurulum) ve Yardım tek bir
uygulama gibi hissettirir: ortak üst başlık (ad + simge), gezinme — geniş ekranda sol kenar çubuğu,
≤ 760 px'te alt sekme çubuğu ya da üstte kaydırılabilir sekmeler. Tek sayfa (hash yönlendirmeli) ya da
ortak gezinmeli ayrı sayfalar olabilir; hangisi seçilirse `options_page` (src/vocab/vocab.html) ve
`src/setup/setup.html` yolları çalışmaya devam etmeli (gerekirse yönlendirme).
- **Ayarlar sayfası (yeni, tam boy):** popup'taki tüm ayarların rahat, gruplu, açıklamalı hali
  (Genel / Altyazı görünümü — büyük canlı önizlemeyle / Kelime renkleri / Kısayollar / Cihaz içi AI özeti /
  Veri: dışa-içe aktar, önbelleği temizle, tüm kelimeleri sil — onay adımıyla, `clearWords`).
  Her ayarın tek cümlelik açıklaması olur.
- **Yardım sayfası:** nasıl çalışır (3–4 adım), kısayol tablosu, renklerin anlamı, desteklenen siteler
  ve sınırlar, sorun giderme, gizlilik (hangi veri nereye gider).
- **Popup** aynı sistemi kullanan kompakt sürüm olarak kalır: en sık kullanılanlar + "Tüm ayarlar" ve
  "Kelime Defteri" bağlantıları. 340 px genişlik, ≤ 600 px yükseklik, kaydırmasız ana görünüm hedeflenir.

**Duyarlı tasarım:** 360 px, 768 px ve 1280 px genişliklerde tasarlanır; yatay kaydırma olmaz; tablo
benzeri düzenler dar ekranda karta dönüşür; uzun kelime/cümleler taşmaz.

**Doğrulama:** her sayfa × {açık, koyu} × {360, 768, 1280} ekran görüntüsüyle gözden geçirilir
(sahte `chrome.*` ile); bulunan kusurlar düzeltilir. Mevcut işlevler (0.9–0.13) yeniden denenir.

### 0.15 Sol tık = sorgula + bilmediklerime ekle, sağ tık = yalnızca sorgula (sonradan eklendi, önceliklidir; 0.9'daki kart davranışını günceller)

Yeni ayar `clickToSave: true` (DEFAULT_SETTINGS'e eklenir).

**Content:**
- **Sol tık** (kelimeye): kelime kartı açılır (lookup) **ve** `clickToSave` açıksa kelime hemen
  "bilmiyorum" yapılır: durumu *yeni* ise eklenir, *biliyorum* ise bilmiyoruma çevrilir, zaten
  *bilmiyorum* ise hiçbir yazım yapılmaz (count artmaz). Renk anında (iyimser) değişir; depoya yazım tek
  seferde yapılır — `lookup` sonucu gelince (çeviri/alternatifler/örneklerle) ya da lookup başarısız
  olursa/2,5 sn'yi geçerse çevirisiz `saveWord`, çeviri sonradan gelirse `updateWord {translation}`.
  `clickToSave` kapalıysa sol tık da yalnızca sorgular.
- **Sağ tık** (`contextmenu`): `preventDefault` + yayılım durdurulur (oynatıcının/sitenin menüsü açılmaz),
  kart açılır, **hiçbir şey kaydedilmez**. Kelime dışına sağ tık normal davranır.
- Kartta her iki durumda da Bilmiyorum / Biliyorum / Kaldır düğmeleri durur. Sol tıkla otomatik
  eklendiyse kartın üstünde "Bilmediklerime eklendi" satırı ve **Geri al** bulunur (önceki duruma
  döndürür: yeniyse kaldırır, biliyorumsa `learned:true`). Otomatik eklemede kart kapanmaz.
- **Animasyon (ekleme anında, ~450 ms, sakin):** tıklanan kelimenin üzerinden soldan sağa kehribar bir
  dolgu geçer ve kelime kehribar rengine oturur; kelimenin üstünde küçük bir "+ eklendi" etiketi
  yukarı doğru süzülüp solar; kartta durum satırı yumuşakça belirir. Sağ tıkta yalnızca kelimede ince
  bir çerçeve vurgusu. `prefers-reduced-motion`'da animasyon yok, yalnızca renk değişimi.
- Rozet/ipucu: oturumun ilk kelime tıklamasına kadar altyazı kutusunun yanında tek seferlik, küçük ipucu:
  "Sol tık: ekle · Sağ tık: yalnızca bak" (bir kez gösterilir; `chrome.storage.local` `hintSeen: true`).

**Popup / Ayarlar / Yardım (arayüz agentı):** "Kelimeye sol tıklayınca bilmediklerime ekle" anahtarı
(`clickToSave`) ve kısayol/yardım listelerinde "Sol tık: çevir + bilmediklerime ekle", "Sağ tık: yalnızca çevir".

### 0.16 Öğrenme oyunları ve aralıklı tekrar (sonradan eklendi, önceliklidir; 9'daki "çalışma modu"nu genişletir)

Uygulama kabuğundaki (0.14) **Çalış** bölümü, bilmediklerim listesindeki kelimelerle oynanan birkaç
kısa oyun sunar. Amaç gerçekten öğretmek: kısa turlar, anında geri bildirim, zorlanılan kelimelerin daha sık gelmesi.

**Depolama — kelime kaydına ek alanlar (yalnızca service worker yazar):**
`box` (0–5, varsayılan 0), `due` (ms zaman damgası, varsayılan 0 = hemen), `correct`, `wrong` (sayaç),
`lastReviewed` (ms, 0). Yeni mesaj:
| İstek | Yanıt |
|---|---|
| `{type:"reviewWord", id, correct: boolean}` | `{ok, entry}` |
Doğru → `box = min(box+1, 5)`, `correct+1`; yanlış → `box = 0`, `wrong+1`. `due = now + ARALIK[box]`,
ARALIK = [0, 1, 2, 4, 8, 16] gün (box 0 → aynı gün yeniden). `lastReviewed = now`. `learned` değişmez.
`saveWord`/`importWords` bu alanları korur (içe aktarmada temizlenip kabul edilir); kelime
"bilmiyorum"a geri alınırsa (`updateWord {learned:false}`) `box` 0'a, `due` 0'a döner.

**Çalış ana ekranı:** bugün tekrar zamanı gelen kelime sayısı, toplam bilmediğim, kutu dağılımı (küçük,
sade bir çubuk grafiği), seri/istatistik (bugün çalışılan, doğru oranı — `chrome.storage.local`
`studyStats: { "YYYY-MM-DD": {seen, correct} }`, bu anahtarı arayüz yazar, son 60 gün tutulur),
oyun kartları ve "Karışık tur" (oyunları sırayla karıştırır). Kaynak seçimi: tümü / belirli dizi-film / yalnızca zamanı gelenler.
Kelime seçimi: önce `due <= now` olanlar (en düşük `box` önce), yetmezse diğer bilmediklerim. Çevirisi boş kelimeler oyunlara alınmaz.
Tur uzunluğu 10 kelime (ayar: 5 / 10 / 20). Yeterli kelime yoksa (oyuna göre en az 4) anlaşılır boş durum.

**Oyunlar** (hepsi klavye + dokunmatik ile oynanır, tuşlar ekranda görünür):
1. **Kartlar** — mevcut çalışma kartı: kelime → çevir (Space) → Biliyordum / Bilemedim.
2. **Eşleştirme** — 6 kelime + 6 çeviri karışık iki sütun; doğru çifti seçince çift yumuşakça kaybolur,
   yanlışta kısa sallanma. Süre ve hata sayısı gösterilir. (Her kelime için ilk denemede doğruysa `correct:true`, değilse `false`.)
3. **Çoktan seçmeli** — kelime gösterilir, 4 çeviri seçeneği (çeldiriciler kullanıcının kendi
   kelimelerinden; 1–4 tuşları). Ters yön de karışık gelir (çeviri → kelime).
4. **Yazma** — çeviri (ve varsa kelimesi gizlenmiş bağlam cümlesi) gösterilir, kullanıcı kelimeyi
   yazar. Karşılaştırma büyük/küçük harf ve baş-son boşluk duyarsız, normalize `id` kuralıyla; aksan
   farkı "neredeyse doğru" olarak ayrı belirtilir. "İpucu" ilk harfi açar (ipucu kullanılırsa `correct:false`).
   Yanlışta doğru yazım harf harf farkla gösterilir.
5. **Boşluk doldurma** — bağlam cümlesinde kelime boş bırakılır, 4 seçenek; cümlesi olmayan kelimeler bu oyuna gelmez.
6. **Dinleme** (yalnızca `speechSynthesis` ve öğrenilen dil için ses varsa görünür) — kelime seslendirilir, kullanıcı yazar. Yeniden dinle düğmesi.
   Ayrıca tüm oyunlarda ve defterde kelimenin yanında küçük "dinle" düğmesi (varsa).

**Tur sonu:** doğru/yanlış özeti, zorlanılan kelimeler listesi (çevirileriyle), "Yanlışları tekrar çalış",
ve `box` 5'e ulaşan kelimeler için "Artık biliyorum olarak işaretle" önerisi (tek tek ya da hepsi).
Animasyonlar kısa ve sakin; `prefers-reduced-motion`'da yok. Görsel dil 0.14 tasarım sistemiyle aynı; oyun ekranları 360 px'te de rahat oynanır.

### 0.17 Seslendirme (sonradan eklendi, önceliklidir)

Kullanıcı altyazıdaki kelimeyi seslendirebilmeli: kelimeye sol tıklayınca hem bilmediklerine eklenir
hem kart açılır hem de kelime okunur; kartta ayrıca seslendirme düğmesi bulunur.

**Yeni ayarlar:** `speakOnClick: true` (kelime kartı açılınca kelimeyi otomatik oku — sol ve sağ tıkta),
`speechRate: 0.9` (0.5 – 1.3).

**Service worker:** manifest'e `"tts"` izni. Yeni mesajlar:
| İstek | Yanıt |
|---|---|
| `{type:"speak", text, lang, rate?}` | `{ok}` — `chrome.tts.speak(text, {lang, rate, enqueue:false})`; metin ≤ 300 karakter; önce süren konuşma kesilir |
| `{type:"stopSpeak"}` | `{ok}` — `chrome.tts.stop()` |
`lang` kaynak dil kodu (bilinmiyorsa `settings.learnLang`). O dil için ses yoksa `{ok:false, code:"no-voice"}`
(`chrome.tts.getVoices()` ile denetlenir). Seslendirme tarayıcının yerleşik seslerini kullanır; AI gerektirmez.
(chrome.tts tercih edilir çünkü yabancı sitelerin iframe'lerinde `speechSynthesis` güvenilir değildir.)

**Content — kelime kartı:** kelimenin yanında hoparlör düğmesi (kelimeyi okur); bağlam cümlesinin
yanında küçük ikinci düğme (cümleyi okur); örnek cümlelerin yanında da olabilir. Kart açıkken klavye:
`S` = kelimeyi seslendir (`KeyS`, yalnızca kart açıkken yutulur). `speakOnClick` açıksa kart açılır
açılmaz kelime bir kez okunur. Okuma sırasında düğme "çalıyor" durumunu gösterir; kart kapanınca ya da
video yeniden oynayınca `stopSpeak`. `no-voice` durumunda düğme soluk + "Bu dil için ses bulunamadı" ipucu, hata toast'ı yok.

**Arayüz:** Ayarlar ve popup'ta "Kelimeye tıklayınca seslendir" anahtarı ve "Okuma hızı" kaydırıcısı;
Yardım'da kısa açıklama.

## 1. Ürün

Netflix'te dizi/film izlerken dil öğrenmeye yarayan bir Chrome eklentisi (Manifest V3).
Kullanıcı Netflix'in kendi altyazısını açtığında eklenti:

1. Altyazıyı otomatik olarak hedef dile (varsayılan Türkçe) çevirir ve orijinalin altında gösterir (çift altyazı).
2. Klavye ile cümle cümle gezinmeyi sağlar:
   - **Q** — "cümle sonunda otomatik dur" modunu açar/kapatır. Açıkken her altyazı cümlesinin sonunda video durur.
   - **A** — bir önceki cümleye gider ve oynatır.
   - **D** — bir sonraki cümleye gider ve oynatır.
   - **W** — o anki cümleyi baştan tekrar oynatır.
   - **E** — çeviri satırını gizler/gösterir.
3. Altyazıdaki her kelime tıklanabilirdir: tıklayınca video durur, kelimenin çevirisi küçük bir
   kartta görünür, "Kaydet" ile kelime; geçtiği cümle, cümlenin çevirisi, dizi/film adı ve
   zaman bilgisiyle birlikte kelime defterine kaydedilir.
4. Kaydedilmiş kelimeler sonraki altyazılarda vurgulu görünür.
5. Kelime Defteri sayfası: arama, filtre (öğreniliyor / öğrenildi), not ekleme, silme,
   CSV (Anki uyumlu) ve JSON dışa aktarma, JSON içe aktarma.
6. Popup: aç/kapat, hedef dil, otomatik duraklatma, görünüm ayarları, kısayol özeti, deftere bağlantı.

Arayüz dili Türkçe. Derleme adımı yok: düz JavaScript (ES2022), framework yok, bundler yok,
harici CDN/font yok. Eklenti klasörü doğrudan "Paketlenmemiş öğe yükle" ile yüklenebilmeli.

## 2. Dosya yapısı ve sahiplik

```
altyazi-kocu/
  manifest.json                    (Agent C)
  icons/icon16.png, icon48.png, icon128.png   (Agent C)
  src/
    inject/bridge.js               (Agent A)  — MAIN world, Netflix sayfa bağlamı
    content/content.js             (Agent B)  — isolated world
    content/overlay.css            (Agent B)
    background/service-worker.js   (Agent C)
    popup/popup.html, popup.css, popup.js      (Agent D)
    vocab/vocab.html, vocab.css, vocab.js      (Agent D)
  README.md                        (Agent C)  — kurulum + kullanım, Türkçe, kısa
```

Sadece kendi dosyalarını yaz. Başka agentın dosyasına dokunma.

## 3. manifest.json (Agent C)

- `manifest_version: 3`, `name: "Altyazı Koçu"`, `version: "1.0.0"`, `default_locale` yok.
- `permissions: ["storage"]`
- `host_permissions: ["https://www.netflix.com/*", "https://translate.googleapis.com/*"]`
- `background: { "service_worker": "src/background/service-worker.js" }` (klasik script, module değil)
- `action: { default_popup: "src/popup/popup.html", default_icon: {...} }`
- `options_page: "src/vocab/vocab.html"`
- `content_scripts` (ikisi de `matches: ["https://www.netflix.com/*"]`):
  1. `js: ["src/inject/bridge.js"]`, `world: "MAIN"`, `run_at: "document_start"`
  2. `js: ["src/content/content.js"]`, `css: ["src/content/overlay.css"]`, `run_at: "document_idle"`
- `minimum_chrome_version: "111"`

## 4. Depolama (chrome.storage.local)

Herkes **doğrudan** `chrome.storage.local`'dan okur ve `chrome.storage.onChanged` ile canlı izler.

### `settings` (nesne) — herkes doğrudan yazabilir (oku-birleştir-yaz)
```js
const DEFAULT_SETTINGS = {
  enabled: true,          // eklenti açık/kapalı
  targetLang: "tr",       // çeviri hedef dili (ISO kodu)
  showTranslation: true,  // çeviri satırı
  showOriginal: true,     // orijinal satır
  autoPause: false,       // Q ile değişen mod
  hideNative: true,       // Netflix'in kendi altyazısını gizle
  fontScale: 1,           // 0.7 – 1.6
  highlightSaved: true,   // kayıtlı kelimeleri vurgula
  pauseOnWordClick: true  // kelimeye tıklayınca videoyu durdur
};
```
Eksik alanlar her zaman DEFAULT_SETTINGS ile tamamlanır (`{...DEFAULT_SETTINGS, ...stored}`).
Her dosya bu sabiti kendi içinde kopyalar (ortak modül yok).

### `words` (dizi) — **yalnızca service worker yazar** (yarış durumunu önlemek için); diğerleri mesajla ister
```js
{
  id: "serendipity",            // anahtar: normalize edilmiş kelime (aşağıya bak)
  word: "Serendipity",          // altyazıda göründüğü hali (baş/son noktalama atılmış)
  translation: "tesadüf",
  alternatives: ["şans eseri", "..."],   // olabilir boş dizi
  sentence: "It was pure serendipity.",
  sentenceTranslation: "Tamamen tesadüftü.",
  sourceLang: "en",             // algılanan dil, bilinmiyorsa ""
  targetLang: "tr",
  title: "Dizi/Film adı",       // bilinmiyorsa ""
  url: "https://www.netflix.com/watch/123?t=754",
  videoTime: 754,               // saniye (tam sayı)
  createdAt: 1765600000000,     // Date.now()
  learned: false,
  note: "",
  count: 1                      // aynı kelime tekrar kaydedildikçe artar
}
```
Normalize kuralı (id): `word.toLowerCase().normalize("NFC")` (**`toLocaleLowerCase` kullanma** — Türkçe
yerel ayarlı Chrome'da "It" → "ıt" üretir ve kimlikler bozulur), baştaki/sondaki harf-rakam
olmayan karakterler atılır (regex: `/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu`). İçteki kesme işareti ve tire korunur (don't, well-known).

## 5. Service worker mesaj API'si (Agent C sağlar; B ve D kullanır)

`chrome.runtime.sendMessage(msg)` → Promise ile yanıt. Tüm yanıtlar `{ ok: true, ... }` ya da `{ ok: false, error: "mesaj" }`.
Dinleyici asenkron yanıt için `return true` kullanmalı.

| İstek | Yanıt |
|---|---|
| `{type:"translate", text, to, from?}` | `{ok, translation, detectedLang}` |
| `{type:"lookup", word, to, from?}` | `{ok, translation, alternatives: string[], detectedLang}` |
| `{type:"saveWord", entry}` | `{ok, entry}` — upsert: id varsa `count+1`, cümle/başlık/url/videoTime güncellenir, `learned`/`note`/`createdAt` korunur |
| `{type:"removeWord", id}` | `{ok}` |
| `{type:"updateWord", id, patch}` | `{ok, entry}` — yalnızca `learned`, `note`, `translation` alanları |
| `{type:"importWords", entries}` | `{ok, added, updated}` — id'ye göre birleştirir |
| `{type:"clearWords"}` | `{ok}` |

`from` verilmezse `"auto"`. `saveWord`'de `entry.id` yoksa worker normalize kuralıyla üretir; eksik alanları varsayılanla doldurur.

### Çeviri arka ucu
Anahtarsız genel uç: `https://translate.googleapis.com/translate_a/single?client=gtx&sl=<from>&tl=<to>&dt=t&q=<encodeURIComponent(text)>`
- Yanıt JSON: `data[0]` parça dizisi, her parçanın `[0]`'ı çevrilmiş metin → birleştir. `data[2]` algılanan dil.
- `lookup` için ek olarak `&dt=bd`: `data[1]` sözlük girişleri (`[pos, [terimler...], ...]`) → `alternatives` (tekilleştirilmiş, en fazla 8).
- Bellek içi LRU önbellek (≈2000 giriş, anahtar `from|to|text`), aynı anda en fazla 3 istek (kuyruk),
  aynı anahtar için süren isteği paylaş, 429/5xx'te üstel beklemeyle en fazla 2 yeniden deneme.
- Bu resmi olmayan bir uçtur; kodu tek bir `translateText()` fonksiyonunun arkasına koy ki
  ileride başka sağlayıcıyla değiştirilebilsin. README'de bunu belirt.

## 6. Bridge ↔ content protokolü (Agent A sağlar; Agent B kullanır)

`bridge.js` sayfanın MAIN world'ünde `document_start`'ta çalışır. `window.postMessage(msg, location.origin)`
ile haberleşir. Her mesajda `__ak: true` ve `from: "bridge" | "content"` bulunur; alıcılar
`event.source === window`, `event.data?.__ak === true` ve doğru `from` kontrolü yapar.

### Bridge → content
- `{__ak:true, from:"bridge", type:"ready"}`
- `{__ak:true, from:"bridge", type:"track", track}`:
  ```js
  track = {
    id: "t3",              // bridge içinde artan benzersiz kimlik
    receivedAt: 1765600000000,
    format: "ttml" | "vtt",
    lang: "en" | null,     // TTML xml:lang varsa
    cues: [ { start: 12340, end: 15200, text: "Satır 1\nSatır 2" }, ... ]
  }
  ```
  Süreler **milisaniye tam sayı**. `cues` başlangıca göre sıralı. Metin: etiketler atılmış,
  `<br/>` → `\n`, boşluklar sadeleştirilmiş, HTML varlıkları çözülmüş. Aynı `start`+`end`'e sahip
  birden çok `<p>` tek cue'da `\n` ile birleştirilir. Boş cue'lar atılır.
- `{__ak:true, from:"bridge", type:"result", id, ok, error?}` — komut yanıtı

### Content → bridge
- `{__ak:true, from:"content", type:"hello"}` → bridge `ready` + tamponundaki tüm track'leri (son 8) yeniden yollar.
  (Content script bridge'den sonra yüklendiği için ilk track'leri kaçırabilir.)
- `{__ak:true, from:"content", type:"seek", id, ms}` → Netflix oynatıcı API'siyle sarar, `result` döner.

### Bridge'in iç işleri (Agent A)
**Altyazı yakalama:** Netflix seçili altyazı dosyasını `*.nflxvideo.net` üzerinden indirir (genelde
`?o=` içeren URL; TTML/IMSC XML, bazen WebVTT). `XMLHttpRequest` (open/send + load olayı) ve
`window.fetch` (response.clone()) sarmalanır. Video segmentlerini okumamak için: yalnızca
`nflxvideo.net` içeren URL'ler; yanıt boyutu 8 MB'tan küçük; ilk ~300 baytı koklayıp `<?xml`/`<tt`
veya `WEBVTT` ile başlıyorsa tamamını çöz. XHR `responseType` `""`/`"text"` ise `responseText`,
`"arraybuffer"` ise `TextDecoder("utf-8")`, `"blob"` ise `blob.text()`. Sarmalayıcılar Netflix'in
davranışını asla bozmamalı: her şey try/catch içinde, orijinal dönüş değerleri/hatalar aynen iletilir,
fetch klonu okunurken orijinal yanıt bekletilmez.

**TTML ayrıştırma:** `DOMParser` (`text/xml`). Kök `tt` öğesinde `ttp:tickRate` (varsayılan 10000000),
`ttp:frameRate` olabilir. `<p begin end>` zaman biçimleri: `"12345678t"` (tick), `"HH:MM:SS.mmm"`,
`"HH:MM:SS:FF"` (kare), `"12.5s"`, `"1500ms"`. `dur` varsa `end = begin + dur`. Namespace'li
öğeler için `getElementsByTagNameNS("*", "p")` kullan.

**WebVTT ayrıştırma:** `HH:MM:SS.mmm --> HH:MM:SS.mmm` (saat kısmı opsiyonel), cue ayarları
yok sayılır, `<c.xxx>`, `<i>` vb. etiketler atılır, NOTE/STYLE blokları atlanır.

Aynı içerik (cue sayısı + ilk/son cue aynı) ikinci kez gelirse yeniden yayınlama. Görüntü tabanlı
altyazılar (metin yok) yok sayılır.

**Sarma (seek):** `video.currentTime` atamak Netflix oynatıcısını çökertir — **asla yapma**. Bunun yerine:
```js
const vp = window.netflix.appContext.state.playerApp.getAPI().videoPlayer;
const ids = vp.getAllPlayerSessionIds();
const sid = ids.find(s => String(s).startsWith("watch-")) ?? ids[0];
vp.getVideoPlayerBySessionId(sid).seek(ms);
```
API yoksa `{ok:false, error:"player-api-unavailable"}`.

## 7. Content script davranışı (Agent B)

Netflix tek sayfa uygulamasıdır: content script her netflix.com sayfasında yüklenir, yalnızca
`location.pathname` `/watch/` ile başlarken etkinleşir; URL değişimini (ör. 500 ms aralıkla kontrol
ya da MutationObserver) izleyip oynatıcıya girildiğinde kurar, çıkıldığında temizler. `<video>` öğesi
bölüm değişince yenilenebilir — referansı tazele.

Kullanılacak DOM: video → `document.querySelector("video")`; Netflix altyazısı →
`.player-timedtext` (içinde `.player-timedtext-text-container`); başlık → `[data-uia="video-title"]`,
yoksa `document.title`'dan " - Netflix" / "Netflix" atılarak.

Videoyu oynat/durdur: `video.play()` / `video.pause()` (güvenli). Zaman okuma: `video.currentTime` (sn).
Sarma: **yalnızca** bridge `seek` mesajıyla.

### 7.1 İki çalışma modu
- **cue modu** (tercih edilen): bridge'den gelen track'lerle. Zamanlamalar tam bilinir.
- **dom modu** (yedek): track yoksa/doğrulanamadıysa, `.player-timedtext` MutationObserver ile izlenir;
  görünen her altyazı `{start: görüldüğü an, end: kaybolduğu an, text}` olarak geçmiş listesine eklenir.
  Bu modda A/W geçmişteki cue'lara sarar; D için sonraki cue bilinmiyorsa sadece oynatmaya devam eder;
  otomatik duraklatma, altyazı metni değiştiği/kaybolduğu anda yapılır (overlay son cümleyi göstermeye devam eder).

### 7.2 Aktif track seçimi
Bridge birden çok track gönderebilir (dil değişimi, sonraki bölümün ön yüklemesi). Track'lerin son
8'ini tut. Netflix'in DOM altyazısında metin göründükçe (normalize: küçük harf, boşluklar tek boşluk,
noktalama dışı karşılaştırma), her track'te `currentTime ± 400 ms`'yi kapsayan cue metniyle karşılaştır;
eşleşen track "doğrulanmış aktif track" olur. Aktif track art arda 3 farklı DOM altyazısıyla
uyuşmazsa doğrulama düşer ve yeniden aranır (bu sırada dom modu). Kullanıcı Netflix altyazısını
kapatırsa (video oynarken, track'e göre cue olması gereken yerde DOM ~3 sn boyunca boş) overlay gizlenir;
DOM'da metin yeniden görününce geri gelir. `hideNative` yalnızca `opacity: 0` ile uygulanır
(DOM'da kalmalı ki gözlemlenebilsin) ve yalnızca overlay gerçekten altyazı gösterirken.

### 7.3 Overlay
- Kök: `<div id="ak-root">`; `document.fullscreenElement` içindeyse onun içine, değilse oynatıcı
  kapsayıcısına (`.watch-video` / `[data-uia="player"]` / `video`'nun uygun atası), yoksa `body`'ye
  eklenir. `fullscreenchange` ve DOM değişimlerinde yeniden bağlanır. Tüm sınıf/id'ler `ak-` önekli.
- Altta ortalı altyazı kutusu: orijinal satır (her kelime `<span class="ak-word">`, noktalama/boşluk
  ayrı düğümler; satır sonları korunur) + altında çeviri satırı (daha küçük, farklı tonda).
  Netflix kontrol çubuğu görünürken üst üste binmemesi için alt boşluk yeterli olmalı (≈ %14–18).
- Kelime ayırma: `Intl.Segmenter` (granularity "word") varsa onu kullan (Japonca/Çince için de çalışır),
  yoksa Unicode regex. Kesme işaretli kısaltmalar (don't, l'amour) tek kelime kalmalı.
- Kayıtlı kelimeler (`words` id kümesi, normalize kuralıyla) `ak-word--saved` sınıfı alır (`highlightSaved`).
- Sağ üstte küçük, yarı saydam durum rozeti: otomatik duraklatma açık/kapalı göstergesi + mod (cue/dom
  kullanıcıya "tam zamanlama" / "sınırlı mod" gibi sade bir ipucuyla). Fare hareketsizken soluklaşır.
- Kısa süreli bildirim (toast): "Otomatik duraklatma: Açık", "Önceki cümle", "Kaydedildi: kelime" vb.
- `fontScale` CSS değişkeniyle (`--ak-scale`) uygulanır. Yazı boyutu video genişliğine göre `clamp()` ile ölçeklenir.
- Görsel dil: sinema üstü okunaklı altyazı — koyu yarı saydam zemin, beyaz orijinal metin, sıcak
  kehribar (#f2b84b civarı) vurgu rengi; kelime üzerine gelince belirgin ama sakin vurgu. Netflix'in
  marka kırmızısını ve logosunu kullanma. `prefers-reduced-motion`'a saygı.
- Overlay Netflix'in tıklamalarını engellememeli: kök `pointer-events: none`, yalnızca altyazı kutusu,
  kelime kartı ve rozet `pointer-events: auto`. Altyazı kutusundaki tıklamalar Netflix'e yayılmamalı
  (aksi halde video oynat/durdur tetiklenir): `click`, `mousedown`, `mouseup`, `pointerdown`, `pointerup`, `dblclick` için `stopPropagation`.

### 7.4 Çeviri
- Görünen cue + sonraki 4 cue için önceden `translate` iste (cue modu). Sonuçlar `Map` içinde
  (`targetLang|text`). Çeviri gelene kadar çeviri satırı boş/soluk yer tutucu; geldiğinde hâlâ aynı cue
  gösteriliyorsa yaz. Çok satırlı cue çevrilirken `\n` boşluğa çevrilip tek cümle olarak gönderilir.
- Algılanan kaynak dil hedef dille aynıysa çeviri satırı gösterilmez.
- `targetLang` değişince önbellek geçersiz, görünen cue yeniden çevrilir.
- Hata olursa sessizce yer tutucu kalır; art arda hatalarda bir kez toast: "Çeviri şu an yapılamıyor".

### 7.5 Klavye
`document`'te `keydown` **capture** aşamasında dinle; `event.code` kullan (`KeyQ`, `KeyA`, `KeyD`,
`KeyW`, `KeyE`). Yalnızca `/watch/` sayfasında, `enabled` iken, Ctrl/Alt/Meta basılı değilken ve
odak `input`/`textarea`/`contenteditable` içinde değilken. İşlenen tuşlarda `preventDefault()` +
`stopImmediatePropagation()` (Netflix'e gitmesin). `event.repeat` yok sayılır. Aynı tuşların `keyup`/`keypress`'i de yutulur.

- **Q**: `settings.autoPause` değiştir, depoya yaz, toast. Kapatılırken video otomatik duraklatma
  yüzünden durmuşsa oynatmaya devam et.
- **A**: önceki cue başına sar + oynat. "Şu anki cue" = `currentTime`'ı kapsayan cue; arada boşluktaysa
  en son başlamış cue. Önceki = onun bir öncesi.
- **D**: sonraki cue başına sar + oynat.
- **W**: şu anki cue başına sar + oynat.
- **E**: `showTranslation` değiştir, depoya yaz.

Sarma hedefi `cue.start + 10` ms (tam sınıra sarınca bir önceki bitişik cue'nun sonu yüzünden hemen
otomatik duraklatma tetiklenmesin). Sarma sonrası kelime kartı kapanır.

### 7.6 Otomatik duraklatma (cue modu)
Video oynarken `requestAnimationFrame` (ya da ≤50 ms aralık) ile zamanı izle. `autoPause` açıkken,
oynayan cue'nun `end - 80 ms`'sine ulaşıldığında `video.pause()`; o cue "duraklatıldı" olarak
işaretlenir ki kullanıcı Space/tıklama ile devam ettiğinde aynı cue için tekrar durmasın. Sonraki
cue'ya geçince ya da sarma yapılınca işaret sıfırlanır. Duraklamışken overlay o cue'yu göstermeye
devam eder (zaman cue'nun bitişini birkaç ms geçse bile). Art arda bitişik cue'larda (end == sonraki start)
her biri ayrı ayrı durdurulur. Kullanıcının kendi duraklatmasına karışma.

### 7.7 Kelime kartı
Kelimeye tıklayınca: (`pauseOnWordClick` ise) video durur, kelimenin üstünde kart açılır:
kelime, `lookup` ile gelen çeviri + alternatifler (yüklenirken iskelet), cümle içi bağlam,
**Kaydet** düğmesi (zaten kayıtlıysa "Kayıtlı ✓" + **Kaldır**). Kaydet → `saveWord` (4. bölümdeki tüm
alanlarla; `sentenceTranslation` önbellekte varsa oradan, yoksa çeviriyi bekleyip ekle; `url` =
`location.origin + location.pathname + "?t=" + saniye`). Kart `Escape`, dışına tıklama, sarma veya
cue değişimiyle kapanır. Kart ekran kenarlarına taşmamalı. Kart açıkken Enter = Kaydet.
Kartı kapatmak videoyu kendiliğinden başlatmaz (kullanıcı Space ile devam eder).

### 7.8 Sağlamlık
- `enabled: false` iken overlay tamamen kaldırılır, tuşlar yutulmaz, Netflix altyazısı geri görünür.
- Eklenti yeniden yüklenince eski content script "Extension context invalidated" hatası alır:
  `chrome.runtime?.id` yoksa sessizce kendini kapat (dinleyicileri/gözlemcileri kaldır).
- Hiçbir hata Netflix sayfasını bozmamalı; konsola yalnızca `[Altyazı Koçu]` önekiyle, az ve öz yaz.

## 8. Popup (Agent D) — 340 px genişlik
- Üstte ad + ana aç/kapat anahtarı.
- Hedef dil seçimi (`<select>`; en az: tr, en, de, fr, es, it, pt, ru, ar, ja, ko, zh-CN, nl, pl, az — Türkçe adlarıyla).
- Anahtarlar: otomatik duraklatma, çeviri satırı, orijinal satır, Netflix altyazısını gizle,
  kayıtlı kelimeleri vurgula, kelimeye tıklayınca durdur. Yazı boyutu kaydırıcısı (0.7–1.6, adım 0.05).
- Kısayol özeti (Q / A / D / W / E, `<kbd>`).
- Kayıtlı kelime sayısı + son 3 kelime + "Kelime Defterini Aç" düğmesi (`chrome.runtime.openOptionsPage()`).
- Ayarlar anında `settings`'e yazılır; `onChanged` ile dışarıdan değişimler (Q tuşu) yansır.

## 9. Kelime Defteri sayfası (Agent D)
- Başlık, toplam / öğreniliyor / öğrenildi sayıları.
- Arama (kelime, çeviri, cümle, başlıkta), durum filtresi, başlığa (dizi/film) göre filtre,
  sıralama (en yeni, en eski, alfabetik, en çok karşılaşılan).
- Her kelime: kelime, çeviri, alternatifler, vurgulanmış kelimeyle bağlam cümlesi + cümle çevirisi,
  dizi/film adı ve zamanı (Netflix'te o saniyeye bağlantı), kaç kez kaydedildiği, tarih, düzenlenebilir not,
  "öğrenildi" anahtarı, sil (geri al seçenekli toast ile; `confirm()` kullanma).
- Dışa aktar: CSV (UTF-8 BOM, sütunlar: kelime, çeviri, cümle, cümle çevirisi, kaynak, not — Anki içe
  aktarmaya uygun) ve JSON. İçe aktar: JSON dosyası → `importWords`.
- Çalışma modu (basit kart): kelime gösterilir, tıklayınca/Space ile çeviri + cümle açılır,
  "Biliyorum" (learned=true) / "Tekrar" ile sıradakine geçer. Yalnızca öğrenilmemişler, karışık sırada.
- Boş durum: nasıl kelime kaydedileceğini anlatan kısa yönerge.
- Tüm yazmalar service worker mesajlarıyla; liste `onChanged` ile canlı güncellenir.
- Kullanıcı verisi DOM'a yalnızca `textContent` / güvenli düğüm oluşturma ile yazılır (`innerHTML` ile veri basma yok).

### Popup + defter görsel dili
Koyu, sakin "sinema salonu" teması: çok koyu nötr zemin (#121214 civarı), kırık beyaz metin, tek vurgu
rengi sıcak kehribar (#f2b84b). Sistem font yığını; kelimeler için belirgin tipografi hiyerarşisi.
Mor gradyan, cam efekti, emoji ikon, aşırı yuvarlak kart yığını gibi şablon görünümlerden kaçın.
Klavye ile gezilebilir, görünür odak halkası, yeterli kontrast. Defter sayfası geniş ekranda
okunaklı tek sütun/liste düzeni (maks. ≈ 960 px), dar pencerede bozulmaz.

## 10. Kalite çıtası
- Her JS dosyası `node --check <dosya>` ile sözdizimi denetiminden geçmeli (node varsa çalıştır).
- Global sızıntı yok: her script IIFE içinde, `"use strict"`.
- Yorumlar az ve yalnızca "neden"i açıklayan yerlerde, Türkçe ya da İngilizce tutarlı.
- Sözleşmede belirsiz kalan bir nokta varsa en sade yorumu seç ve teslim raporunda belirt.
