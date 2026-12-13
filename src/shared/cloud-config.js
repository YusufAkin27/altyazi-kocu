// Bulut eşitleme yapılandırması (sözleşme 0.22). Kurulum: docs/SUPABASE-KURULUM.md
//
// İkisi de boşsa eklenti tümüyle yerel çalışır: hesap istenmez, hiçbir sunucuya bağlanılmaz.
// Doldurmak için Supabase panosundaki projenin değerlerini kullan:
//   SUPABASE_URL       Proje adresi, ör. "https://abcdefghijklmnop.supabase.co" (yalnızca https kabul edilir)
//   SUPABASE_ANON_KEY  Herkese açık anahtar: "sb_publishable_..." ya da eski tip "anon" anahtarı (eyJ... ile başlar)
//
// UYARI: "service_role" ya da "sb_secret_..." anahtarını ASLA buraya yazma. O anahtar satır düzeyi
// güvenliği (RLS) aşar; eklentiyi kuran herkes bütün kullanıcıların verisini okuyabilir. Eklenti böyle bir
// anahtarı görürse buluta bağlanmayı reddeder.
//
// requireAccount: true → sunucu yapılandırılmışsa kelime defteri ve oyunlar giriş yapmadan kullanılamaz
// (altyazı ve çeviri yine çalışır). false → hesap isteğe bağlıdır.
//
// Bu dosya hem eklenti sayfalarından <script> ile hem service worker'dan importScripts ile yüklenir.
(() => {
  "use strict";

  globalThis.AK_CLOUD_CONFIG = Object.freeze({
    SUPABASE_URL: "https://zhtybjaxecdisdtrucso.supabase.co",
    SUPABASE_ANON_KEY: "sb_publishable_qlC4tlP7qR5TttAQN--pgw_jE9UsKVH",
    requireAccount: true
  });
})();
