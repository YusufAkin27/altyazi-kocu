# Altyazı Koçu

Dizi ve film izlerken dil öğrenmek için bir Chrome eklentisi. Netflix'te ve altyazılı video oynatan diğer sitelerde:

- Altyazıyı seçtiğin dile (varsayılan Türkçe) çevirir ve orijinalin altında gösterir.
- Klavyeyle cümle cümle gezinmeni sağlar; istersen her cümlenin sonunda videoyu durdurur.
- Altyazıdaki kelimelere tıklayıp çevirisini, tanımını ve örnek cümlelerini görmeni; kelimeyi "biliyorum" ya da "bilmiyorum" diye işaretlemeni sağlar.
- İstersen bilgisayarında çalışan (cihaz içi) AI ile kelime açıklaması ve çeviri yapar.

## Kurulum

1. Bu klasörü bilgisayarında kalıcı bir yere koy (eklenti buradan çalışır; klasörü silersen eklenti de gider).
2. Chrome'da `chrome://extensions` adresini aç.
3. Sağ üstten **Geliştirici modu**nu aç.
4. **Paketlenmemiş öğe yükle**'ye tıkla ve bu klasörü (`manifest.json` dosyasının bulunduğu klasör) seç.
5. Açık olan video sekmelerini yenile.

Chrome 111 veya üstü gerekir. Derleme adımı yoktur.

## Kullanım

1. Videoyu aç ve **oynatıcının kendi altyazısını** aç (çevirmek istediğin dilde, örneğin İngilizce).
2. Altyazı, altında çevirisiyle birlikte videonun üzerinde görünür.
3. Araç çubuğundaki eklenti simgesinden hedef dili, öğrendiğin dili ve diğer ayarları değiştirebilirsin.

**Görünüm:** Eklenti penceresindeki Görünüm bölümünde yazı ve çeviri boyutu, yazı tipi, kalınlık, zemin opaklığı, konum (alt/üst) ve renkler ayarlanır; yaptığın değişikliği canlı önizlemede anında görürsün. Tek tıkla uygulanan hazır temalar da var (Sinema, Yüksek kontrast, Sade, Büyük).

**Bulanık çeviri:** "Çeviriyi bulanık göster" açıkken çeviri satırı okunmaz görünür; üstüne gelince (ya da **R** ile) açılır ve sonraki cümleye kadar açık kalır. Önce kendin anlamaya çalışmak için kullanışlıdır.

### Kısayollar

| Tuş | İşlev |
|---|---|
| **Q** | Cümle sonunda otomatik durmayı aç/kapat |
| **A** | Önceki cümle |
| **D** | Sonraki cümle |
| **W** | Şu anki cümleyi baştan oynat |
| **E** | Çeviri satırını gizle/göster |
| **R** | Bulanık çeviriyi aç (bulanık çeviri açıkken) |

Kısayollar yalnızca altyazılı bir video algılandığında ve bir yazı alanına yazmıyorken çalışır; diğer sayfalarda bu tuşlara dokunulmaz.

### Kelimeler: yeni / bilmiyorum / biliyorum

Her kelime üç durumdan birindedir ve altyazıda buna göre görünür: **yeni** (henüz işaretlemediğin; ince mavi alt çizgi), **bilmiyorum** (kehribar renkli) ve **biliyorum** (sade).

- Altyazıdaki bir kelimeye tıkla: video durur; kelimenin çevirisi, alternatif anlamları ve varsa tanımı ile örnek cümleleri küçük bir kartta açılır.
- **Bilmiyorum** (`1` ya da Enter) ya da **Biliyorum** (`2`) ile işaretle. Kelime; geçtiği cümle, cümlenin çevirisi, örnek cümleler, dizi/film adı ve zamanıyla birlikte deftere eklenir. **Kaldır** kelimeyi yeniden "yeni" yapar.
- "Cümledeki diğer yeni kelimeleri biliyorum" düğmesi, o cümlede kalan yeni kelimeleri tek seferde biliyorum olarak işaretler.
- **Kelime Defteri**'ni eklenti penceresindeki düğmeden açabilirsin: bilmediklerim / bildiklerim sekmeleri, arama, not ekleme, çalışma kartları, CSV (Anki'ye uygun) ve JSON dışa aktarma, JSON içe aktarma.

### Cihaz içi AI (isteğe bağlı)

Eklenti, Chrome'un **yerleşik, bilgisayarında çalışan** AI modellerini kullanabilir. Ayrı bir program ya da hesap gerekmez; modelleri Chrome indirir ve çalıştırır, metinlerin bu özellik için bilgisayarından çıkmaz.

- **Kelime yardımcısı (Gemini Nano):** Kelime kartında, kelimenin o cümledeki anlamını kısaca açıklar ve iki örnek cümle üretir.
- **Cihaz içi çeviri:** Cümle çevirisini Google yerine bilgisayarında yapar. Dil paketi hazır değilse ya da çeviri gecikirse (yaklaşık 1,5 saniye) eklenti kendiliğinden Google çevirisine döner.

Açmak için eklenti penceresindeki **Cihaz içi AI** bölümünden modeli / dil paketini indir, sonra ilgili anahtarı aç. İndirme yalnızca buradan, senin tıklamanla başlar; bitene kadar pencereyi açık tut.

Gereksinimler (Chrome'un belgelerine göre; zamanla değişebilir):

- Güncel bir masaüstü Chrome (138 ve üstü); Windows 10/11, macOS 13+, Linux ya da Chromebook Plus.
- Kelime yardımcısı için: Chrome profilinin bulunduğu diskte en az 22 GB boş alan ve 4 GB'tan fazla VRAM'li bir ekran kartı ya da 16 GB RAM + en az 4 çekirdekli işlemci. Model birkaç GB'tır.
- Cihaz içi çevirinin gereksinimi daha düşüktür; her dil çifti için küçük bir paket indirilir.
- Kelime yardımcısı şimdilik yalnızca birkaç dilde çıktı verebilir (İngilizce, İspanyolca, Japonca, Almanca, Fransızca). Öğrendiğin dil bunlardan biri değilse kartta "desteklenmiyor" bilgisi görünür; eklentinin geri kalanı aynen çalışır.
- Cihazın desteklemiyorsa bu bölüm "desteklenmiyor" der; diğer özellikler etkilenmez.

AI yalnızca eklenti ve ilgili ayar açıkken, gerçekten gerektiğinde çalışır; yaklaşık 10 dakika kullanılmazsa arka plandaki AI belgesi kapanır. Yanıt 8 saniyeyi geçerse beklenmez.

### Önbellek

Bir kelimeye bir kez bakıldıysa sonucu (çeviri, tanım, örnekler ve AI açıklaması) tarayıcında saklanır; aynı kelime için bir daha ağa ya da AI'ye gidilmez. Önbellek en fazla 4000 kelime sorgusu ve 2000 AI açıklaması tutar, dolunca en eskiler silinir. Eklenti penceresindeki **Önbelleği temizle** düğmesiyle boşaltabilirsin; kelime defterin bundan etkilenmez.

## Hangi sitelerde çalışır?

- **Netflix:** Seçtiğin altyazı dosyası yakalanır; zamanlamalar tam bilindiği için cümleler arası gezinme ve otomatik durma hassastır.
- **Diğer siteler:** Sayfada (ya da sayfadaki bir oynatıcı çerçevesinde) bir video ve metin tabanlı altyazı bulunduğunda eklenti kendiliğinden devreye girer. Altyazı bulunamazsa hiçbir şey göstermez ve tuşlara karışmaz.
- Bir sitede eklentiyi istemiyorsan eklenti penceresindeki **bu sitede kapalı** anahtarını kullan.

### Sınırlar

- **Görüntüye gömülü ya da resim tabanlı altyazılar çevrilemez.** Eklenti yalnızca metin olarak gelen altyazıları okuyabilir.
- **Tam ekran:** Bazı oynatıcılar tam ekranı doğrudan video öğesinin üzerinde açar. Bu durumda eklentinin altyazısı çizilemez; oynatıcının kendi altyazısı görünmeye devam eder. Mümkünse oynatıcının kendi tam ekran düğmesini kullan.
- **Çerçeve (iframe) ve DRM kısıtları:** Bazı siteler oynatıcıyı eklentilerin erişemediği korumalı çerçevelerde çalıştırır ya da altyazıyı eklentinin okuyamayacağı biçimde yükler. Bu sitelerde eklenti çalışmayabilir ya da "sınırlı mod"da çalışır (yalnızca görmüş olduğun cümlelere geri dönülebilir).
- Site güncellemeleri (özellikle Netflix) eklentinin altyazıyı bulma yöntemini bozabilir.

## Çeviri ve gizlilik

- Çeviri için Google Translate'in **resmi olmayan, anahtarsız genel ucu** (`translate.googleapis.com`) kullanılır. Bu uç için bir hizmet garantisi yoktur; yavaşlayabilir, istekleri sınırlayabilir ya da tamamen kapanabilir.
- **Çevrilen altyazı cümleleri ve baktığın kelimeler çeviri için bu servise gönderilir.** Bunun dışında hiçbir veri dışarı gönderilmez; hesap, analiz ya da izleme yoktur.
- Çeviri motoru olarak "Cihaz içi" seçiliyse ve dil paketi hazırsa cümleler bilgisayarında çevrilir. Yine de şu durumlarda Google'a istek gider: altyazının dili henüz algılanmamışken, cihaz içi çeviri geciktiğinde ya da hata verdiğinde ve kelime kartındaki sözlük sorgularında. AI'nin ürettiği açıklama ve örnekler de aynı çeviri hattıyla hedef dile çevrilir.
- Ayarların, kelime defterin ve önbellek yalnızca kendi tarayıcında (`chrome.storage.local`) saklanır. Yedek almak için defterden JSON dışa aktar.
- Eklenti altyazıyı bulabilmek için tüm sitelerde çalışma izni ister.
- Geliştiriciler için: çeviri sağlayıcısı `src/background/service-worker.js` içindeki `translateText()` fonksiyonunun arkasındadır; başka bir servise geçmek için orayı değiştirmek yeterlidir.

## Sorun giderme

| Sorun | Deneyebileceklerin |
|---|---|
| Altyazı hiç görünmüyor | Oynatıcının kendi altyazısı açık mı? Sekmeyi yenile. Eklenti penceresinde eklentinin açık olduğunu ve sitenin kapatılmadığını kontrol et. |
| Eklentiyi yükledikten/güncelledikten sonra çalışmıyor | Açık video sekmelerini yenile. |
| "Çeviri şu an yapılamıyor" | İnternet bağlantını kontrol et. Çeviri servisi geçici olarak istekleri sınırlamış olabilir; birkaç dakika sonra yeniden dene. |
| Çeviri satırı yok | **E** tuşuyla ya da eklenti penceresinden çeviri satırını aç. Altyazı zaten hedef dildeyse çeviri gösterilmez. |
| A / D beklenen cümleye gitmiyor | Eklenti "sınırlı mod"da olabilir (altyazı dosyası yakalanamadı). Altyazıyı kapatıp yeniden açmayı ya da sayfayı yenilemeyi dene. |
| Kartta "AI hazır değil" yazıyor | Eklenti penceresindeki Cihaz içi AI bölümünden modelin indiğini kontrol et. Cihazın gereksinimleri karşılamıyorsa bu özellik kullanılamaz. |
| AI "zaman aşımı" veriyor | İlk kullanımda model belleğe yüklenirken olabilir; aynı kelimeye yeniden tıkla. Sürekli oluyorsa cihazın model için yavaş olabilir. |
| "Cihaz içi" seçili ama çeviriler Google'dan geliyor | Dil paketi (öğrendiğin dil → hedef dil) inmemiş olabilir ya da cihaz içi çeviri gecikiyordur; eklenti bu durumda bilerek Google'a döner. |
| Tam ekranda eklentinin altyazısı kayboluyor | Oynatıcının kendi tam ekran düğmesini kullan (yukarıdaki "Tam ekran" sınırına bak). |
| Kısayollar çalışmıyor | Önce videoya bir kez tıkla; bir yazı alanında olmadığından ve Ctrl/Alt basılı olmadığından emin ol. |
