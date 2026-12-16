# Altyazı Koçu

Dizi ve film izlerken dil öğrenmek için bir Chrome eklentisi. Netflix'te ve altyazılı video oynatan diğer sitelerde:

- Altyazıyı seçtiğin dile (varsayılan Türkçe) çevirir ve orijinalin altında gösterir.
- Klavyeyle cümle cümle gezinmeni sağlar; istersen her cümlenin sonunda videoyu durdurur.
- Altyazıdaki kelimelere tıklayıp çevirisini, tanımını ve örnek cümlelerini görmeni; kelimeyi "biliyorum" ya da "bilmiyorum" diye işaretlemeni sağlar. Sol tık kelimeyi çevirir ve bilmediklerine ekler, sağ tık yalnızca çevirir.
- Kaydettiğin kelimeleri **Çalış** bölümündeki kısa oyunlarla (kartlar, eşleştirme, çoktan seçmeli, yazma, boşluk doldurma, dinleme) ve aralıklı tekrarla öğrenmeni sağlar.
- İstersen bilgisayarında çalışan (cihaz içi) AI ile kelime açıklaması ve çeviri yapar.

## 1.5.0 ile gelenler

- **Yerel AI çevirisi (Ollama):** Altyazıyı bu bilgisayarda çalışan bir model çevirir; anahtar ya da ücret gerekmez. Satırlar tek tek değil, önceki ve sonraki repliklerle birlikte çevrilir: birkaç satıra bölünmüş cümle önce bütün olarak anlaşılır, sonra satırlara dağıtılır. Kelimeyi kaydederken saklanan cümle çevirisi de aynı çeviridir.
- Kurulum: **Ayarlar > AI ve çeviri** bölümünde **Kur**'a bas. Eklenti Ollama'nın resmi kurulum dosyasını (yaklaşık 2 GB) ilerleme çubuğuyla indirir; **Kurulumu başlat**'a basıp açılan pencerede **Install**'a tıkla (Chrome, eklentilerin program kurmasına tıklamasız izin vermez). Sonrasında eklenti Ollama'yı kendisi algılar, yalnızca çeviri için eğitilmiş modeli (`translategemma:4b`, yaklaşık 3,3 GB) indirir, dener ve yerel AI çevirisini açar. Model 3 dakika kullanılmazsa bellekten çıkar. Modeller aynı yerden indirilir, seçilir ve silinir. Ollama hesabı gerekmez; metni internete gönderen Ollama bulut modelleri listede gösterilmez.
- **Gemini (isteğe bağlı):** Yerel model yerine kendi anahtarınla da çevirebilirsin. **Ayarlar > AI ve çeviri > Gemini** alanına [Google AI Studio](https://aistudio.google.com/apikey) anahtarını yapıştırıp **Kaydet ve dene**'ye bas. Varsayılan model `gemini-3.5-flash-lite`, daha güçlü seçenek `gemini-3.6-flash`. Anahtar yalnızca eklentinin kendi deposunda durur, hesabınla eşitlenmez.
- `downloads` ve `downloads.open` izinleri yalnızca bu kurulum dosyasını indirmek ve senin tıklamanla açmak için kullanılır.
- `declarativeNetRequestWithHostAccess` izni, yalnızca eklentinin yerel Ollama'ya gönderdiği isteklerden `Origin` başlığını kaldırmak için kullanılır; böylece elle `OLLAMA_ORIGINS` ayarlamak gerekmez.
- Pratikte güncel sürücülü bir ekran kartı gerekir. Model açılamazsa ya da iki satırı 4 saniyede çeviremezse eklenti nedenini yazar ve çeviriyi Google'da bırakır. Eski NVIDIA sürücülerinde model açılamaz; sürücüyü güncelle.
- Ekrandaki satır 4 saniyede yetişmezse ya da Ollama çalışmıyorsa o satır Google ile çevrilir. 1.2.0'daki Gemini API seçeneği kaldırıldı.

## 1.1.0 ile gelenler

- Eklenti penceresinde günlük hedefini ve bekleyen tekrarları gör. **Mini tur** en fazla beş kelimeyle başlar.
- **Kelime Defteri → Kelime ekle** ile bir kelime veya ifade ve çevirisini yaz. İstersen kaynak adı ve örnek cümle ekle. Kayıtta ayarlardaki dil çifti kullanılır. **Çeviriyi düzenle** puanını ve kaynağı korur. Satırdaki **Çalış** bağlantısı tek kelimelik tur açar.
- **Çalış** ekranındaki grafik bugün dahil son yedi takvim gününün doğru cevaplarını gösterir. Kaynak ile birlikte **Yanlış yaptıklarım** veya **Son 7 günde eklenenler** filtresini seçebilirsin. Bu filtreler tüm oyunların hedef kelimelerini değiştirir. Yanlış seçenekler defterin tamamından gelebilir.
- **Bağlam → Replik avı** için aynı dilde en az iki uygun kayıt gerekir. Oyun en fazla 220 karakterlik, hedef kelimenin tam olarak bir kez geçtiği farklı repliklerden seçenekler oluşturur. Cevabını verdikten sonra cümlelerin tamamını görebilir ve uygun ses varsa doğru repliği dinleyebilirsin.

## Kurulum

1. Bu klasörü bilgisayarında kalıcı bir yere koy (eklenti buradan çalışır; klasörü silersen eklenti de gider).
2. Chrome'da `chrome://extensions` adresini aç.
3. Sağ üstten **Geliştirici modu**nu aç.
4. **Paketlenmemiş öğe yükle**'ye tıkla ve bu klasörü (`manifest.json` dosyasının bulunduğu klasör) seç.
5. Açık olan video sekmelerini yenile.

Chrome 111 veya üstü gerekir. Derleme adımı yoktur. Mevcut kurulumu güncelliyorsan dosyaları aynı klasörde güncelle, ardından `chrome://extensions` sayfasında eklentiyi yeniden yükle. Eklentiyi kaldırmana gerek yok. Kelime kaydetmek ve oyun oynamak için bu sürümde hesapla giriş gerekir.

## Kullanım

1. Videoyu aç ve **oynatıcının kendi altyazısını** aç (çevirmek istediğin dilde, örneğin İngilizce).
2. Altyazı, altında çevirisiyle birlikte videonun üzerinde görünür.
3. Araç çubuğundaki eklenti simgesinden en sık kullanılan ayarları (hedef dil, öğrendiğin dil, görünüm) değiştirebilirsin.

### Sayfalar

Eklenti penceresindeki **Kelime Defteri** düğmesi eklentinin tam boy sayfalarını açar. Sol kenardaki (dar ekranda alttaki) gezinmeyle aralarında geçilir:

- **Kelime Defteri:** kaydettiğin kelimeler (aşağıya bak).
- **Çalış:** öğrenme oyunları ve aralıklı tekrar (aşağıya bak).
- **Ayarlar:** bütün ayarlar, her birinin kısa açıklamasıyla: Genel, Oynatma ve tıklama, Altyazı görünümü (canlı önizlemeli), Kelime renkleri, Kısayollar, Cihaz içi AI ve Veri (dışa/içe aktarma, önbelleği temizleme, tüm kelimeleri silme).
- **Cihaz içi AI:** AI kurulumu (model ve dil paketi indirme, hız testi).
- **Yardım:** nasıl çalışır, kısayollar, renklerin anlamı, oyunlar, sınırlar, sorun giderme ve gizlilik.

Bu sayfalar açık ve koyu temada çalışır; tema gezinmedeki düğmeden ya da Ayarlar'dan seçilir (Sistem / Açık / Koyu).

**Görünüm:** Eklenti penceresindeki Görünüm bölümünde ya da Ayarlar sayfasında yazı ve çeviri boyutu, yazı tipi, kalınlık, zemin opaklığı, konum (alt/üst) ve renkler ayarlanır; yaptığın değişikliği canlı önizlemede anında görürsün. Tek tıkla uygulanan hazır temalar da var (Sinema, Yüksek kontrast, Sade, Büyük).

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
| **Sol tık** (kelimeye) | Kelimeyi çevir ve bilmediklerime ekle |
| **Sağ tık** (kelimeye) | Kelimeyi yalnızca çevir; hiçbir şey kaydedilmez |
| **Tık** (çevirideki sözcüğe) | O sözcüğün İngilizce satırdaki karşılığını vurgula (AI gerekir) |

Kısayollar yalnızca altyazılı bir video algılandığında ve bir yazı alanına yazmıyorken çalışır; diğer sayfalarda bu tuşlara dokunulmaz.

### Kelimeler: yeni / bilmiyorum / biliyorum

Her kelime üç durumdan birindedir ve altyazıda buna göre görünür: **yeni** (henüz işaretlemediğin; ince mavi alt çizgi), **bilmiyorum** (kehribar renkli) ve **biliyorum** (sade).

- Altyazıdaki bir kelimeye **sol tıkla**: video durur; kelimenin çevirisi, alternatif anlamları ve varsa tanımı ile örnek cümleleri küçük bir kartta açılır **ve kelime bilmediklerine eklenir** (geçtiği cümle, cümlenin çevirisi, dizi/film adı ve zamanıyla birlikte). Yanlışlıkla eklediysen karttaki **Geri al**'a bas.
- Yalnızca bakmak istiyorsan kelimeye **sağ tıkla**: kart açılır, hiçbir şey kaydedilmez. Sol tıkın kendiliğinden eklemesini istemiyorsan Ayarlar'dan "Kelimeye sol tıklayınca bilmediklerime ekle"yi kapat.
- Yeni bir kelimenin kartında **Bilmiyorum** (`1` ya da Enter) ve **Zaten biliyorum** (`2`) düğmeleri vardır; **Kaldır** kelimeyi yeniden "yeni" yapar. Bilmediklerine eklediğin bir kelime elle "biliyorum" yapılamaz: Çalış bölümündeki oyunlarda puanı 100'e ulaşınca kendiliğinden öğrenilmiş sayılır.
- "Cümledeki diğer yeni kelimeleri biliyorum" düğmesi, o cümlede kalan yeni kelimeleri tek seferde biliyorum olarak işaretler.
- **Kelime Defteri**'ni eklenti penceresindeki düğmeden açabilirsin: bilmediklerim / bildiklerim sekmeleri, arama, dizi/filme göre süzme, not ekleme, CSV (Anki'ye uygun) ve JSON dışa aktarma, JSON içe aktarma. Tarayıcında o dil için ses varsa her kelimenin yanında küçük bir **dinle** düğmesi görünür.

### Çalış: oyunlar, öğrenme puanı ve aralıklı tekrar

**Çalış** sayfası, bilmediklerim listendeki kelimeleri kısa turlarla sorar. Çevirisi kayıtlı olmayan kelimeler oyunlara alınmaz.

**Öğrenme puanı:** her kelimenin 0–100 arası bir puanı vardır.

- Oyunda doğru cevap puanı artırır (oyuna göre +6 … +15; aşağıdaki tablo), yanlış cevap 10 puan düşürür (0'ın altına inmez). İpucuyla bilinen kelime puan kazanmaz.
- Bir kelime bir günde en çok 40 puan kazanır ("bugünlük doldu"); yani bir kelimeyi öğrenmek en az üç ayrı gün sürer.
- Puanı 100'e ulaşan kelime **kendiliğinden** Bildiklerim'e geçer. Kelime Defteri'nde bir kelimeyi elle "biliyorum" yapmanın yolu yoktur.
- Yanlış olduğunu düşündüğün kelimeyi Bildiklerim'deki **Bilmediklerime geri al** ile geri alabilirsin; kelime 40 puandan ve ilk kutudan devam eder.
- Kelime Defteri'nde her bilmediğin kelimenin yanında puan çubuğu ve **Çalış** bağlantısı durur; "Öğrenmeye en yakın" ve "En zorlanılan" sıralamaları vardır.

**Ana ekran:** günün hedefi (10 / 20 / 40 doğru cevap; halka ve seri), bugün tekrar zamanı gelen kelime sayısı, puan ve kutu dağılımı, öğrenmeye en yakın kelimeler. **Tur ayarları:** kaynak (tüm kelimeler ya da tek bir dizi/film), "yalnızca zamanı gelenler" ve tur uzunluğu (5 / 10 / 20 kelime). **Karışık tur** her kelimeye puanına uygun oyunu getirir: yeni kelimeye tanıma oyunları, ilerlemiş kelimeye yazma, harf ve cümle oyunları.

| Grup | Oyun | Puan | Nasıl oynanır | Tuşlar |
|---|---|---|---|---|
| Tanıma | **Kartlar** | +6 | Kelimeyi gör, anlamını hatırla, kartı çevir, kendini değerlendir | Space, `1` Bilemedim, `2` Biliyordum |
| Tanıma | **Çoktan seçmeli** | +10 | Dört seçenekten doğrusunu seç; bazen kelime, bazen çeviri sorulur | `1`–`4` |
| Tanıma | **Eşleştirme** | +8 | Karışık duran kelimeleri çevirileriyle eşleştir; süre ve hata sayılır | kelimeler `1`–`6`, çeviriler `A`–`F` |
| Tanıma | **Hafıza** | +8 | Kapalı kartları ikişer ikişer açıp kelimeyi çevirisiyle eşleştir; bir kartı ikiden fazla kez açıp eşini bulamazsan kelime yanlış sayılır | kartın harfi (`Q W E R` / `A S D F` / `Z X C V`) ya da ok tuşları + Enter |
| Tanıma | **Hızlı tur** | +6 | Kelime ve bir çeviri gösterilir: eşleşme doğru mu? 60 saniyelik ya da süresiz | `→` Evet, `←` Hayır |
| Hatırlama | **Yazma** | +15 | Çevirisi (ve varsa kelimesi gizlenmiş cümlesi) gösterilen kelimeyi yaz | Enter, `?` ipucu |
| Hatırlama | **Harf karıştırma** | +12 | Karışık harfleri sırayla seçerek kelimeyi kur; üç yanlış harften sonra yanlış sayılır | harf tuşları |
| Hatırlama | **Harf tahmini** | +12 | Çevirisi verilen kelimeyi harf harf tahmin et; altı yanlış tahmin hakkı | harf tuşları |
| Bağlam | **Boşluk doldurma** | +12 | Kelimeyi kaydettiğin cümledeki boşluğa gelen kelimeyi seç | `1`–`4` |
| Bağlam | **Replik avı** | +12 | Verilen kelimeyi hangi replikte kaydettiğini bul | `1`–`3` |
| Bağlam | **Cümle kurma** | +12 | Kaydettiğin cümlenin karışık sözcüklerini sıraya diz; ilk denemede yanlışsa bir düzeltme hakkı (puansız) | `1`–`9` sözcük, Backspace geri al, Alt+`←`/`→` kaydır, Enter denetle |
| Dinleme | **Dinleme (yaz)** | +14 | Kelimeyi dinle ve yaz | Enter, `↑` yeniden dinle, `↓` yavaş dinle |
| Dinleme | **Dinle ve seç** | +10 | Kelimeyi dinle, dört seçenekten anlamını seç | `1`–`4`, `↑` yeniden, `↓` yavaş |

Her oyun fareyle/dokunarak da oynanır (harfler ve sözcükler ekranda düğme olarak durur; cümle kurmada sürükle-bırak da vardır); Esc turu bitirir. Ayrıntılar:

- Yazmada büyük/küçük harf ve baştaki-sondaki boşluk önemsizdir. Yalnızca aksan ya da özel harf farkı varsa (örneğin `uber` / `über`) yanıt "neredeyse doğru" sayılır ve doğru yazım gösterilir. Yanlışta doğru yazım harf harf farkla gösterilir. İpucu kullanıp doğru yazarsan kelime puan kazanmaz ve yeniden sorulur.
- Seçeneklerdeki çeldiriciler kendi kelimelerinden seçilir; aynı çeviriye sahip iki kelime aynı soruda seçenek olmaz.
- “Çoktan seçmeli”, “Boşluk doldurma” ve “Dinle ve seç” oyunları için çevirisi farklı en az 4 kelime, eşleştirme / hafıza / hızlı tur için en az 4 kelime, boşluk doldurma için cümlesiyle kaydedilmiş kelime, cümle kurma için 4–12 sözcüklü cümle gerekir. Harf karıştırmaya 3–20 harfli kelimeler girer. Dinleme oyunları tarayıcının yerleşik seslerini kullanır; öğrendiğin dil için ses yüklü değilse kapalı görünür ve nedeni yazar.
- Hızlı turda süre ilk cevabınla başlar; süre bitince yetişmeyen kelimeler sayılmaz.
- **Cevap geri bildirimi** kelimenin yeni puanını ve değişimi gösterir. **Tur sonu:** doğru/yanlış özeti, kazanılan puan, günün hedefi, o turda öğrenilen kelimeler, zorlandığın kelimeler ve "Yanlışları tekrar çalış".

**Aralıklı tekrar:** puandan ayrı olarak her kelime 0–5 arası bir kutudadır; kutu kelimenin ne zaman yeniden sorulacağını belirler. Doğru bildiğin kelime bir üst kutuya geçer ve daha geç sorulur (kutuya göre 1, 2, 4, 8, 16 gün sonra); yanlışta ilk kutuya döner ve aynı gün yeniden gelir. Turlara önce zamanı gelen ve en düşük kutudaki kelimeler alınır.

### Cihaz içi AI (isteğe bağlı)

Eklenti, Chrome'un **yerleşik, bilgisayarında çalışan** AI modellerini kullanabilir. Ayrı bir program ya da hesap gerekmez; modelleri Chrome indirir ve çalıştırır, metinlerin bu özellik için bilgisayarından çıkmaz.

- **Kelime yardımcısı (Gemini Nano):** Kelime kartında, kelimenin o cümledeki anlamını kısaca açıklar ve iki örnek cümle üretir.
- **Cihaz içi çeviri:** Cümle çevirisini Google yerine bilgisayarında yapar. Dil paketi hazır değilse ya da çeviri gecikirse (yaklaşık 1,5 saniye) eklenti kendiliğinden Google çevirisine döner.

Kurmak için **Cihaz içi AI** sayfasını aç (eklenti penceresindeki Cihaz içi AI sekmesinden "AI'yi kur ve optimize et" ya da sayfalardaki gezinmeden). Bu sayfa cihazının uygunluğunu denetler, modeli ve dil paketini indirir, hızını ölçer ve ayarları buna göre seçer. İndirme eklenti penceresinden değil, yalnızca bu sayfadan ve senin tıklamanla başlar. Başlattıktan sonra sayfayı kapatabilir ya da başka sekmelere geçebilirsin: indirme, hız testi ve ayar seçimi arka planda tamamlanır; bitince eklenti simgesinde küçük bir işaret (✓, sorun varsa !) görünür ve sonuç eklenti penceresinde yazar. Kurulum 2 saat içinde bitmezse durur ve yeniden başlatman istenir.

**AI'yi kaldırmak:** Aynı sayfadaki "AI'yi kaldır" düğmesi, Altyazı Koçu'nun cihaz içi AI kullanımını tek tıkla durdurur: AI açıklamasını kapatır, çeviriyi Google'a alır, açık model oturumlarını kapatır, süren kurulumu iptal eder ve AI yanıtlarının önbelleğini siler. Model dosyasının kendisi Chrome'a aittir; Chrome eklentilere onu silme imkânı vermez. Diskten silmek için sayfadaki "Chrome'da model dosyasını sil" düğmesi Chrome ayarlarını (`chrome://settings/ai`, "Yapay zeka yenilikleri") açar; oradaki "Cihaz üzerinde yapay zeka" anahtarını kapattığında Chrome model dosyalarını siler (bu anahtar Chrome'un tamamını etkiler; adı ve yeri Chrome sürümüne göre değişebilir). Bir şey yapmasan da Chrome modeli 30 gün (Chrome 160'tan itibaren 45 gün) kullanılmadığında ya da boş disk alanı 10 GB'ın altına düştüğünde kendisi siler.

Gereksinimler (Chrome'un belgelerine göre; zamanla değişebilir):

- Güncel bir masaüstü Chrome (138 ve üstü); Windows 10/11, macOS 13+, Linux ya da Chromebook Plus.
- Kelime yardımcısı için: Chrome profilinin bulunduğu diskte en az 22 GB boş alan ve 4 GB'tan fazla VRAM'li bir ekran kartı ya da 16 GB RAM + en az 4 çekirdekli işlemci. Model birkaç GB'tır.
- Cihaz içi çevirinin gereksinimi daha düşüktür; her dil çifti için küçük bir paket indirilir.
- Kelime yardımcısı şimdilik yalnızca birkaç dilde çıktı verebilir (İngilizce, İspanyolca, Japonca, Almanca, Fransızca). Öğrendiğin dil bunlardan biri değilse kartta "desteklenmiyor" bilgisi görünür; eklentinin geri kalanı aynen çalışır.
- Cihazın desteklemiyorsa bu bölüm "desteklenmiyor" der; diğer özellikler etkilenmez.

AI yalnızca eklenti ve ilgili ayar açıkken, gerçekten gerektiğinde çalışır; yaklaşık 10 dakika kullanılmazsa arka plandaki AI belgesi kapanır. Yanıt 8 saniyeyi geçerse beklenmez.

### Önbellek

Bir kelimeye bir kez bakıldıysa sonucu (çeviri, tanım, örnekler ve AI açıklaması) tarayıcında saklanır; aynı kelime için bir daha ağa ya da AI'ye gidilmez. Önbellek en fazla 4000 kelime sorgusu ve 2000 AI açıklaması tutar, dolunca en eskiler silinir. **Ayarlar > Veri** bölümündeki **Önbelleği temizle** düğmesiyle boşaltabilirsin; kelime defterin bundan etkilenmez. Aynı bölümdeki **Tüm kelimeleri sil** ise defteri (onay isteyerek) tümüyle boşaltır; önce JSON yedeği almanı öneririz.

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
- **Çevrilen altyazı cümleleri ve baktığın kelimeler çeviri için bu servise gönderilir.** Hesap eşitlemesinde gönderilen veriler aşağıda açıklanmıştır.
- Çeviri motoru olarak "Yerel AI (Ollama)" seçiliyse altyazı satırları bilgisayarındaki Ollama'ya (`127.0.0.1:11434`) gider. Model yetişemediğinde, hata verdiğinde ve kelime kartındaki sözlük sorgularında Google Translate kullanılır.
- Çeviri motoru olarak "Gemini" seçiliyse altyazı satırları, komşu satırlar ve video başlığı senin anahtarınla Google'ın Gemini API'sine gider. Ücretsiz katmanda Google bu içeriği ürünlerini geliştirmek için kullanabilir.
- Çeviri motoru olarak "Cihaz içi" seçiliyse ve dil paketi hazırsa cümleler bilgisayarında çevrilir. Yine de şu durumlarda Google'a istek gider: altyazının dili henüz algılanmamışken, cihaz içi çeviri geciktiğinde ya da hata verdiğinde ve kelime kartındaki sözlük sorgularında. AI'nin ürettiği açıklama ve örnekler de aynı çeviri hattıyla hedef dile çevrilir.
- Ayarların, kelime defterin, çalışma istatistiklerin (son 60 gün) ve önbellek kendi tarayıcında (`chrome.storage.local`) saklanır. Yedek almak için defterden ya da Ayarlar > Veri'den JSON dışa aktar.
- Seslendirme (dinle düğmeleri, Dinleme oyunu) tarayıcının ve işletim sisteminin yerleşik seslerini kullanır.
- Eklenti altyazıyı bulabilmek için tüm sitelerde çalışma izni ister.
- Geliştiriciler için: çeviri sağlayıcısı `src/background/service-worker.js` içindeki `translateText()` fonksiyonunun, AI çevirisi `src/background/ai-translate.js` dosyasının arkasındadır.

## Hesap ve eşitleme

Bu depoda Supabase bağlantısı yapılandırıldı ve `requireAccount` açık. Kendi sunucun için [kurulum belgesine](docs/SUPABASE-KURULUM.md) bakabilirsin. `src/shared/cloud-config.js` içinde URL ve genel anahtar boş bırakıldığında hesap eşitlemesi kapanır. Çeviri istekleri ayrı çalışır.

- **Hesap** sayfasından e-posta ve şifreyle hesap açar ya da giriş yaparsın. Giriş yapılmadan kelime kaydedilemez; altyazı ve çeviri çalışmaya devam eder.
- Kelime defterin (puanlar ve tekrar bilgileri dahil), çalışma istatistiklerin ve cihaza özel olmayan ayarların Supabase projendeki hesabına yazılır ve giriş yaptığın diğer cihazlara iner. Tema, altyazı konumu, AI ve site kapatma tercihleri cihazda kalır.
- Önce yerele yazılır, sonra eşitlenir: internet yokken çalışmaya devam edersin, değişiklikler bağlantı gelince gönderilir. Aynı kelime iki cihazda değiştiyse en son değiştirilen kazanır; silinen kelime diğer cihazlarda da silinir.
- Çıkış yaparken bu cihazdaki kelimeleri tutmayı ya da silmeyi seçersin. **Hesabı sil** sunucudaki tüm verini kalıcı olarak siler.
- Eklenti parolanı yerel depoda saklamaz. Oturum belirteci bu tarayıcıda tutulur. Yapılandırmaya yalnızca projenin **genel (publishable / anon)** anahtarı yazılır; `service_role` / secret anahtarı **asla** eklentiye konmaz.

## Sorun giderme

| Sorun | Deneyebileceklerin |
|---|---|
| Altyazı hiç görünmüyor | Oynatıcının kendi altyazısı açık mı? Sekmeyi yenile. Eklenti penceresinde eklentinin açık olduğunu ve sitenin kapatılmadığını kontrol et. |
| Eklentiyi yükledikten/güncelledikten sonra çalışmıyor | Açık video sekmelerini yenile. |
| "Çeviri şu an yapılamıyor" | İnternet bağlantını kontrol et. Çeviri servisi geçici olarak istekleri sınırlamış olabilir; birkaç dakika sonra yeniden dene. |
| Çeviri satırı yok | **E** tuşuyla ya da eklenti penceresinden çeviri satırını aç. Altyazı zaten hedef dildeyse çeviri gösterilmez. |
| A / D beklenen cümleye gitmiyor | Eklenti "sınırlı mod"da olabilir (altyazı dosyası yakalanamadı). Altyazıyı kapatıp yeniden açmayı ya da sayfayı yenilemeyi dene. |
| Kartta "AI hazır değil" yazıyor | Cihaz içi AI sayfasından modelin indiğini kontrol et. Cihazın gereksinimleri karşılamıyorsa bu özellik kullanılamaz. |
| AI "zaman aşımı" veriyor | İlk kullanımda model belleğe yüklenirken olabilir; aynı kelimeye yeniden tıkla. Sürekli oluyorsa cihazın model için yavaş olabilir. |
| "Cihaz içi" seçili ama çeviriler Google'dan geliyor | Dil paketi (öğrendiğin dil → hedef dil) inmemiş olabilir ya da cihaz içi çeviri gecikiyordur; eklenti bu durumda bilerek Google'a döner. |
| Tam ekranda eklentinin altyazısı kayboluyor | Oynatıcının kendi tam ekran düğmesini kullan (yukarıdaki "Tam ekran" sınırına bak). |
| Kısayollar çalışmıyor | Önce videoya bir kez tıkla; bir yazı alanında olmadığından ve Ctrl/Alt basılı olmadığından emin ol. |
| Çalış'ta bir oyun kapalı görünüyor | Kartın altında nedeni yazar: yeterli kelime yok (çevirisi farklı en az 4 kelime), cümlesiyle kaydedilmiş kelime yok ya da öğrendiğin dil için tarayıcıda ses yok. "Yalnızca zamanı gelenler" açıksa kapatmayı dene. |
| Dinle düğmesi / Dinleme oyunu yok | Tarayıcında o dil için ses yüklü değil. İşletim sisteminin dil ayarlarından o dil için konuşma (metin okuma) sesi ekle, sonra sayfayı yenile. |

## Testler

Node.js 20 veya üstüyle proje kökünde `node --test tests/*.test.js` çalıştır. Testler ek paket gerektirmez. Çalışma mantığı ve arka plan mesajları örnek verilerle sınanır. Gerçek bir hesaba veya ağa bağlanılmaz.
