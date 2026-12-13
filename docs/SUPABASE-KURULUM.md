# Supabase kurulumu — hesap ve bulut eşitleme

Bu belge, Altyazı Koçu'nu kendi Supabase projene bağlamak için gereken adımları anlatır. Kurulum bir
kez yapılır ve yaklaşık 10 dakika sürer. Kurulum yapılmazsa eklenti bugünkü gibi tümüyle yerel çalışır:
hesap istemez, hiçbir sunucuya bağlanmaz.

Kurulumdan sonra:

- Kullanıcılar e-posta + şifre ile hesap açar ya da giriş yapar.
- Kelimeler, öğrenme puanları, çalışma istatistikleri ve cihazdan bağımsız ayarlar hesaba bağlanır ve
  aynı hesapla giriş yapılan cihazlar arasında eşitlenir.
- Herkes yalnızca kendi verisini görür (satır düzeyi güvenlik, RLS).

> **Önce bunu oku: gizli anahtar eklentiye konmaz.**
> Supabase iki tür anahtar verir. **Herkese açık** olan (`sb_publishable_...` ya da eski adıyla `anon`)
> eklentiye yazılır; bu anahtar herkesin görebileceği şekilde tasarlanmıştır ve veriyi RLS korur.
> **Gizli** olan (`sb_secret_...` ya da eski adıyla `service_role`) RLS'yi tümüyle aşar; onu ele geçiren
> bütün kullanıcıların verisini okuyup silebilir. Gizli anahtarı **asla** `cloud-config.js` dosyasına,
> başka bir eklenti dosyasına ya da bir depoya (GitHub vb.) yazma. Eklenti böyle bir anahtar görürse
> buluta bağlanmayı reddeder ve Hesap sayfasında uyarı gösterir. Yanlışlıkla yazdıysan anahtarı Supabase
> panosundan hemen yenile (rotate).

---

## 1. Proje aç

1. <https://supabase.com/dashboard> adresinde oturum aç (ücretsiz plan yeterlidir).
2. **New project** → bir ad ve sana yakın bir bölge seç.
3. Senden bir **veritabanı şifresi** ister. Bu, Postgres'in yönetici şifresidir; güçlü bir şifre üret ve
   sakla. Eklentiyle ilgisi yoktur, eklentiye yazılmaz.
4. Proje hazır olana kadar bekle (bir iki dakika).

## 2. Tabloları kur

1. Sol menüden **SQL Editor** → **New query**.
2. Eklenti klasöründeki `supabase/schema.sql` dosyasının tamamını yapıştır ve **Run**'a bas.
3. "Success. No rows returned" görmelisin.

Dosya yeniden çalıştırılabilir: ileride güncellenirse aynı şekilde yeniden çalıştır; var olan veriler
silinmez. Dosya şunları kurar:

| Ne | Açıklama |
|---|---|
| `words` tablosu | Her kullanıcının kelime defteri (kelime başına bir satır; silinenler işaretli tutulur). |
| `user_state` tablosu | Kullanıcı başına tek satır: eşitlenen ayarlar ve günlük çalışma istatistikleri. |
| RLS politikaları | Giriş yapmış kullanıcı yalnızca `user_id`'si kendisi olan satırları okur/yazar. Giriş yapmamış istemci hiçbir şey göremez. |
| Tetikleyiciler | `updated_at` sütununu sunucu saatiyle doldurur; eski bir cihazın daha yeni bir kaydı ezmesini engeller. |
| `delete_my_account()` | Kullanıcının kendi hesabını ve bütün verisini silen fonksiyon. |

Denetim: **Table Editor**'da `words` ve `user_state` tablolarını ve yanlarında RLS'nin açık olduğunu
görmelisin. **Advisors → Security** bölümünde bu tablolar için uyarı olmamalı.

## 3. Proje adresini ve herkese açık anahtarı bul

- **Proje adresi (URL):** panoda üstteki **Connect** düğmesinde ya da **Integrations → Data API**
  bölümünde yazar. Biçimi: `https://abcdefghijklmnop.supabase.co`
- **Herkese açık anahtar:** **Project Settings → API Keys**.
  - Yeni tip: **Publishable key** — `sb_publishable_` ile başlar. Bunu kullan.
  - Eski tip: "Legacy API keys" sekmesindeki **anon / public** anahtarı — `eyJ` ile başlayan uzun bir
    metin. O da çalışır; Supabase eski tip anahtarları 2027 başında kullanımdan kaldıracağını duyurdu,
    yeni projede publishable anahtarı seç.
  - Aynı sayfadaki **Secret key** (`sb_secret_...`) ve **service_role** anahtarına dokunma.

(Supabase panosundaki menü adları zamanla değişebiliyor; aradığını bulamazsan panodaki aramaya
"API keys" yaz.)

## 4. Eklentiye yaz

`src/shared/cloud-config.js` dosyasını bir metin düzenleyiciyle aç ve iki alanı doldur:

```js
globalThis.AK_CLOUD_CONFIG = Object.freeze({
  SUPABASE_URL: "https://abcdefghijklmnop.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_xxxxxxxxxxxxxxxxxxxxxxxx",
  requireAccount: true
});
```

- Adres **https** ile başlamalı ve sonunda yol olmamalı (`/rest/v1` ekleme). `http://` adresleri kabul edilmez.
- `requireAccount: true` → kelime defteri ve oyunlar giriş yapmadan kullanılamaz; uygulama sayfaları ve
  eklenti penceresi giriş ekranına yönlendirir. Altyazı, çeviri ve kısayollar giriş yapmadan da çalışır;
  yalnızca kelime kaydı "kaydetmek için giriş yap" der.
- `requireAccount: false` → hesap isteğe bağlı olur; giriş yapmayanlar eklentiyi yerel kullanır.

Sonra `chrome://extensions` sayfasında Altyazı Koçu kartındaki **yeniden yükle** (↻) düğmesine bas.
Eklentinin **Hesap** sayfası artık giriş / kayıt ekranını gösterir. Bir şey yanlışsa (ör. gizli anahtar,
`http` adresi, eksik alan) aynı sayfa neyin yanlış olduğunu söyler.

## 5. E-posta doğrulama ayarı

Ayar: **Authentication → Sign In / Providers → Email → Confirm email**.
Supabase'in barındırdığı projelerde varsayılan olarak **açıktır**.

| | **Açık** (varsayılan) | **Kapalı** |
|---|---|---|
| Kayıt sonrası | Oturum açılmaz. Kullanıcıya doğrulama e-postası gider; eklenti "E-postanı kontrol et" ekranını gösterir. Doğrulamadan giriş yapılamaz ("e-posta doğrulanmadı"). | Hesap hemen açılır ve giriş yapılmış olur. E-posta gönderilmez. |
| Kayıtlı adresle yeniden kayıt | Sunucu, adresin kayıtlı olup olmadığını **belli etmez** (hata vermez, yeni e-posta da göndermez). Eklenti bu yüzden doğrulama ekranında "bu adresle daha önce hesap açtıysan giriş yapmayı dene" notunu gösterir. | Sunucu açıkça "zaten kayıtlı" der; eklenti "Bu e-posta zaten kayıtlı" hatasını gösterir. |
| Sahte adres | Açılamaz (e-postaya erişim gerekir). | Açılabilir; şifresini unutan kullanıcı hesabını kurtaramaz. |
| Ne zaman seçilir | Başkalarının da kullanacağı kurulumlar. | Yalnızca kendin kullanacaksan ve e-posta ayarıyla uğraşmak istemiyorsan. |

**Doğrulama açıksa iki şeyi daha ayarla:**

1. **Doğrulama e-postasına kod ekle (önerilir).** E-postadaki bağlantıya tıklamak hesabı doğrular, ama
   Supabase ardından kullanıcıyı projenin *Site URL* adresine yönlendirir. Bu varsayılan olarak
   `http://localhost:3000` olduğundan kullanıcı "siteye ulaşılamıyor" sayfası görür (hesap yine de
   doğrulanmıştır; eklentiye dönüp giriş yapabilir). Bunu önlemek için e-postaya kod koy; kullanıcı kodu
   eklentideki "E-postada kod varsa buraya yaz" alanına yazar ve doğrudan giriş yapmış olur.
   **Authentication → Emails → Templates → Confirm sign up** şablonunu şöyle düzenle:

   ```html
   <h2>Altyazı Koçu hesabını doğrula</h2>
   <p>Doğrulama kodun:</p>
   <p style="font-size: 24px; letter-spacing: 4px;"><strong>{{ .Token }}</strong></p>
   <p>Kodu eklentinin Hesap sayfasındaki kutuya yaz.</p>
   ```

   Bağlantıyı da tutmak istersen **Authentication → URL Configuration → Site URL** alanına kullanıcıya
   gösterilecek gerçek bir sayfa (ör. "Hesabın doğrulandı, eklentiye dönebilirsin" yazan basit bir sayfa)
   yaz ve şablonda `{{ .ConfirmationURL }}` satırını bırak.

2. **E-posta gönderimi.** Supabase'in yerleşik e-posta hizmeti yalnızca deneme içindir: saatte birkaç
   e-posta gönderir ve yalnızca proje ekibindeki adreslere teslim eder. Başka kullanıcılar için
   **Authentication → Emails → SMTP Settings** altında kendi SMTP hizmetini (Resend, Brevo, Postmark,
   Amazon SES vb.) tanımla. Tanımlamazsan kayıt sırasında eklenti "Sunucu bu adrese e-posta gönderemiyor"
   ya da "çok fazla e-posta istendi" hatasını gösterir.

## 6. Şifre sıfırlama

Eklentide şifre sıfırlama **kodla** çalışır: kullanıcı "Şifremi unuttum"a basar, e-postasına gelen kodu
ve yeni şifresini eklentiye yazar. (Bağlantıyla sıfırlama, şifrenin değiştirileceği bir web sayfası
gerektirir; eklentinin böyle bir sayfası yoktur ve eklenti sayfaları e-postadaki bağlantıyla açılamaz.)

Bu yüzden **Authentication → Emails → Templates → Reset password** şablonuna kodu eklemen **gerekir**;
varsayılan şablonda yalnızca bağlantı vardır:

```html
<h2>Altyazı Koçu şifreni sıfırla</h2>
<p>Sıfırlama kodun:</p>
<p style="font-size: 24px; letter-spacing: 4px;"><strong>{{ .Token }}</strong></p>
<p>Kodu ve yeni şifreni eklentinin Hesap sayfasındaki "Şifremi unuttum" ekranına yaz.
Bu isteği sen yapmadıysan bu e-postayı yok sayabilirsin.</p>
```

Şablonda bağlantı (`{{ .ConfirmationURL }}`) bırakırsan, tıklayan kullanıcı *Site URL* adresine
yönlendirilir ve şifresini orada değiştiremez; bu yüzden bağlantıyı şablondan çıkarman önerilir.
Sunucu, adres kayıtlı olmasa da aynı yanıtı verir; eklenti de "adres kayıtlıysa e-posta gönderdik" der.

## 7. Dene

1. Hesap sayfasında **Hesap oluştur** → e-posta + şifre (en az 8 karakter).
2. Doğrulama açıksa e-postadaki kodu yaz (ya da bağlantıya tıklayıp giriş yap).
3. Bir videoda bir kelimeye tıkla; birkaç saniye sonra Supabase **Table Editor → words** tablosunda
   satırı görmelisin.
4. Başka bir Chrome profilinde aynı kurulumla giriş yap: kelimeler gelmeli.
5. Hesap sayfasında **Eşitleme** bölümü "Eşit" göstermeli; **Şimdi eşitle** elle tetikler.

## Sorun giderme

| Belirti | Neden / çözüm |
|---|---|
| Hesap sayfası "Hesap sunucusu bağlanmadı" diyor | `cloud-config.js` boş ya da eklenti yeniden yüklenmedi. Kırmızı bir uyarı varsa metnini oku (gizli anahtar, `http` adresi, eksik alan). |
| Eşitleme: "Sunucuda tablolar bulunamadı" | `supabase/schema.sql` çalıştırılmamış ya da başka bir projede çalıştırılmış. |
| Eşitleme: "Sunucu erişimi reddetti" | Yetkiler/politikalar eksik; `schema.sql` dosyasını yeniden çalıştır. |
| Kayıtta "Sunucu bu adrese e-posta gönderemiyor" | Yerleşik e-posta hizmeti yalnızca proje ekibine gönderir; SMTP tanımla (5. adım) ya da doğrulamayı kapat. |
| Doğrulama bağlantısı "siteye ulaşılamıyor" sayfası açıyor | Hesap doğrulandı; eklentiye dönüp giriş yap. Kalıcı çözüm 5. adımdaki kod ya da Site URL ayarı. |
| Şifre sıfırlama e-postasında kod yok | 6. adımdaki şablon değişikliği yapılmamış. |
| "Çok fazla deneme" | Supabase'in hız sınırı; birkaç dakika bekle. |
| "Oturumun süresi doldu" | Oturum sunucuda sonlandırılmış (ör. başka cihazdan hesap silindi, uzun süre kullanılmadı). Yeniden giriş yap; cihazdaki kelimeler durur ve eşitlenir. |

## Güvenlik ve gizlilik özeti

- **Şifre** eklentide saklanmaz ve loglanmaz; yalnızca giriş/kayıt anında HTTPS ile Supabase Auth'a gider.
- **Oturum belirteçleri** `chrome.storage.local`'da değil, eklentinin kendi kökenine ait IndexedDB'de
  (veritabanı `ak-cloud`) durur ve yalnızca service worker tarafından okunur. Web sayfalarında çalışan
  içerik betiği bu veritabanına erişemez ve hesapla ilgili bir istek gönderemez; eklenti sayfaları
  yalnızca "giriş yapıldı / son eşitleme" özetini (`cloudState`) görür. Eski sürümden kalan
  `cloudSession` kaydı ilk açılışta IndexedDB'ye taşınır ve `chrome.storage.local`'dan silinir.
- **Sunucuya giden veri:** kelime kayıtların (kelime, çeviri, cümle, dizi/film adı, video adresi ve
  süresi, notun, öğrenme puanı), günlük çalışma sayıların ve cihazdan bağımsız ayarların. Altyazı
  metinlerinin tamamı, tarama geçmişin ya da çeviri önbelleğin gönderilmez.
- **Kim görebilir:** RLS sayesinde yalnızca hesabın sahibi. Proje sahibi (sen) panodan bütün tabloları
  görebilir; başkalarına hizmet veriyorsan bunu kullanıcılarına söylemen gerekir.
- **Hesap silme:** Hesap sayfasındaki "Hesabımı ve verilerimi sil", şifre doğrulandıktan sonra
  `delete_my_account()` fonksiyonunu çağırır; kullanıcı ve bütün satırları sunucudan kalıcı olarak silinir.

## Mobil uygulama için not

İleride yazılacak mobil uygulama aynı projeyi, aynı tabloları ve aynı kuralları kullanır. İstemci
sözleşmesi (alan adları, çakışma kuralı, silme işaretleri, istek biçimleri) `supabase/schema.sql`
dosyasının başındaki yorumlarda yazılıdır. Mobil uygulamaya da yalnızca herkese açık anahtar konur.
