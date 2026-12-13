-- Altyazı Koçu — Supabase şeması (sözleşme 0.22)
--
-- Nasıl kullanılır: Supabase panosu → SQL Editor → bu dosyanın tamamını yapıştır → Run.
-- Yeniden çalıştırılabilir: var olan tabloları ve verileri silmez; politikaları, tetikleyicileri ve
-- fonksiyonları güncel haliyle yeniden kurar.
--
-- Bu şemayı Chrome eklentisi kullanır; ileride mobil uygulama da AYNI tabloları, aynı kurallarla
-- kullanacaktır. Aşağıdaki "İSTEMCİ SÖZLEŞMESİ" bölümü iki istemci için de bağlayıcıdır.
--
-- ───────────────────────────── İSTEMCİ SÖZLEŞMESİ ─────────────────────────────
--
-- Kimlik: Supabase Auth, yalnızca e-posta + şifre. Her istek iki başlık taşır:
--     apikey: <herkese açık anahtar>          Authorization: Bearer <kullanıcının access_token'ı>
--   service_role / sb_secret_ anahtarı hiçbir istemciye konmaz.
--
-- words — kullanıcının kelime defteri. Satır anahtarı (user_id, id).
--   id          Normalize edilmiş kelime: word.toLowerCase().normalize("NFC"), baştaki/sondaki harf-rakam
--               olmayan karakterler atılır (/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu). Yerel ayara bağlı
--               küçültme (toLocaleLowerCase, Türkçe "I" → "ı") KULLANILMAZ.
--   data        Kelime kaydının tamamı (jsonb). Alanlar:
--                 id, word, translation, alternatives[], sentence, sentenceTranslation,
--                 examples[{text, translation}], sourceLang, targetLang, title, url, videoTime,
--                 createdAt (ms), learned (bool), note, count,
--                 box (0–5), due (ms), correct, wrong, lastReviewed (ms),          -- aralıklı tekrar
--                 score (0–100), scoreDay ("YYYY-AA-GG"), scoreDayGain, masteredAt (ms),  -- öğrenme puanı
--                 updatedAt (ms)  ← kaydın İSTEMCİDE son değiştiği an; çakışma kuralı bunu kullanır.
--               Silinmiş satırda (deleted = true) data yalnızca { "id": "...", "updatedAt": <silinme anı, ms> } taşır.
--   updated_at  SUNUCU saati; her yazımda tetikleyici doldurur (istemcinin gönderdiği değer yok sayılır).
--               Yalnızca çekme imleci olarak kullanılır: "updated_at > son gördüğüm değer".
--               İstemci saatleri farklı olabildiği için çakışma kararında KULLANILMAZ.
--   deleted     Silme işareti (tombstone). Satır silinmez; böylece silme diğer cihazlara da ulaşır.
--               İstemciler kendi tarafında 30 günden eski silme kayıtlarını budar.
--
-- Eşitleme döngüsü (her istemci):
--   1. Çek:  GET /rest/v1/words?select=id,data,updated_at,deleted&updated_at=gt.<imleç>&order=updated_at.asc,id.asc
--            (sayfalama: limit + offset; imleçten birkaç saniye geriden başlamak güvenlidir, birleştirme tekrarlanabilir).
--   2. Birleştir (kayıt bazında):
--        • data.updatedAt değeri büyük olan taraf kazanır (eşitse sunucudaki).
--        • Puan/tekrar alanları (score, scoreDay, scoreDayGain, box, due, correct, wrong, lastReviewed) ayrı
--          değerlendirilir: lastReviewed değeri büyük olan tarafınkiler kalır.
--        • Silme ile güncelleme çakışırsa zaman damgası büyük olan kazanır (daha yeni güncelleme silmeyi yener).
--   3. İt:   POST /rest/v1/words?on_conflict=user_id,id      Prefer: resolution=merge-duplicates,return=minimal
--            gövde: [{ "user_id": "<kullanıcı>", "id": "...", "data": {...}, "deleted": false }, ...]
--   Sunucu ek bir güvence sağlar: data.updatedAt değeri sunucudakinden ESKİ olan bir yazım sessizce
--   yok sayılır (aşağıdaki words_before_write). İstemci bir sonraki çekmede yeni satırı alır.
--
-- user_state — kullanıcı başına tek satır.
--   settings     Cihazdan bağımsız ayarlar (dil, altyazı görünümü, çalışma tercihleri) + "_updatedAt" (ms).
--                Cihaza özgü ayarlar buraya yazılmaz: enabled, aiEnabled, translationEngine, disabledSites,
--                subPos, uiTheme, settingsVersion. Çakışma: _updatedAt değeri büyük olan kazanır.
--   study_stats  { "YYYY-AA-GG": { "seen": n, "correct": n } }. Gün bazında birleştirilir: her sayının büyüğü.
--
-- Hesap silme: POST /rest/v1/rpc/delete_my_account  (gövde {}). Çağıran kullanıcıyı ve — "on delete
--   cascade" sayesinde — bütün satırlarını siler. İstemci çağırmadan önce şifreyi yeniden doğrular.
--
-- ─────────────────────────────────── TABLOLAR ───────────────────────────────────

create table if not exists public.words (
  user_id    uuid        not null references auth.users (id) on delete cascade,
  id         text        not null check (char_length(id) between 1 and 100),
  data       jsonb       not null default '{}'::jsonb check (octet_length(data::text) <= 65536),
  updated_at timestamptz not null default now(),
  deleted    boolean     not null default false,
  primary key (user_id, id)
);

create table if not exists public.user_state (
  user_id     uuid        primary key references auth.users (id) on delete cascade,
  settings    jsonb       not null default '{}'::jsonb check (octet_length(settings::text) <= 16384),
  study_stats jsonb       not null default '{}'::jsonb check (octet_length(study_stats::text) <= 65536),
  updated_at  timestamptz not null default now()
);

-- Çekme sorgusu "bu kullanıcının, şu andan sonra değişen satırları" der; indeks tam bunu karşılar.
-- (RLS koşulu user_id üzerinden çalıştığı için user_id indeksin ilk sütunudur.)
create index if not exists words_user_updated_idx on public.words (user_id, updated_at);

-- ────────────────────────────── TETİKLEYİCİLER ──────────────────────────────

-- data.updatedAt değerini güvenle sayıya çevirir (yoksa ya da bozuksa 0).
create or replace function public.ak_client_stamp(data jsonb)
returns bigint
language sql
immutable
set search_path = ''
as $$
  select case
    when data->>'updatedAt' ~ '^[0-9]{1,15}$' then (data->>'updatedAt')::bigint
    else 0
  end
$$;

-- words: updated_at her yazımda sunucu saatiyle doldurulur; eski bir cihazın, sunucudaki kayıttan
-- daha eski bir sürümü üzerine yazması engellenir (satır atlanır, hata verilmez).
create or replace function public.words_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and public.ak_client_stamp(new.data) < public.ak_client_stamp(old.data) then
    return null;
  end if;
  new.updated_at := now();
  return new;
end
$$;

drop trigger if exists words_before_write on public.words;
create trigger words_before_write
  before insert or update on public.words
  for each row execute function public.words_before_write();

create or replace function public.user_state_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

drop trigger if exists user_state_before_write on public.user_state;
create trigger user_state_before_write
  before insert or update on public.user_state
  for each row execute function public.user_state_before_write();

-- ─────────────────────────── YETKİLER VE RLS ───────────────────────────
-- Giriş yapmamış istemci (anon rolü) bu tablolara hiç erişemez. Giriş yapmış kullanıcı (authenticated)
-- yalnızca user_id'si kendi kimliği olan satırları görür ve yazar.

alter table public.words      enable row level security;
alter table public.user_state enable row level security;

revoke all on table public.words, public.user_state from anon, authenticated;
grant select, insert, update, delete on table public.words, public.user_state to authenticated;

drop policy if exists "words: kendi satırlarını oku"      on public.words;
drop policy if exists "words: kendi satırlarını ekle"     on public.words;
drop policy if exists "words: kendi satırlarını güncelle" on public.words;
drop policy if exists "words: kendi satırlarını sil"      on public.words;

create policy "words: kendi satırlarını oku" on public.words
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "words: kendi satırlarını ekle" on public.words
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "words: kendi satırlarını güncelle" on public.words
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "words: kendi satırlarını sil" on public.words
  for delete to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "user_state: kendi satırını oku"      on public.user_state;
drop policy if exists "user_state: kendi satırını ekle"     on public.user_state;
drop policy if exists "user_state: kendi satırını güncelle" on public.user_state;
drop policy if exists "user_state: kendi satırını sil"      on public.user_state;

create policy "user_state: kendi satırını oku" on public.user_state
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy "user_state: kendi satırını ekle" on public.user_state
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy "user_state: kendi satırını güncelle" on public.user_state
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "user_state: kendi satırını sil" on public.user_state
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- ─────────────────────────────── HESAP SİLME ───────────────────────────────
-- Çağıran kullanıcının kendi hesabını siler; words ve user_state satırları "on delete cascade" ile gider.
-- security definer: fonksiyon sahibinin yetkisiyle çalışır, çünkü kullanıcı rolü auth.users tablosuna
-- yazamaz. Bu yüzden: parametre almaz, yalnızca auth.uid() ile eşleşen satırı siler, search_path boştur
-- ve çalıştırma yetkisi yalnızca giriş yapmış kullanıcılardadır.

create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Oturum yok' using errcode = '28000';
  end if;
  delete from auth.users where id = uid;
end
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- Yardımcı fonksiyonlar API üzerinden çağrılmak için değildir.
revoke all on function public.ak_client_stamp(jsonb)      from public, anon, authenticated;
revoke all on function public.words_before_write()        from public, anon, authenticated;
revoke all on function public.user_state_before_write()   from public, anon, authenticated;
-- Tetikleyici, tabloya yazan rolün yetkisiyle çalışır ve ak_client_stamp'i çağırır.
grant execute on function public.ak_client_stamp(jsonb) to authenticated;

-- PostgREST şema önbelleğini yenile (yeni tablo/fonksiyon hemen görünsün).
notify pgrst, 'reload schema';
