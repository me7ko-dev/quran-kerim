# assetlinks.json — само копие за справка

**Този файл тук НЕ се чете от Android.** Android проверява само адреса в корена на домейна:

https://me7ko-dev.github.io/.well-known/assetlinks.json

Той е в другото репо — `me7ko-dev/me7ko-dev.github.io` (с `.nojekyll`, иначе GitHub Pages скрива папки с точка).
Сайтът на приложението е в подпапка (`/quran-kerim/`), затова файлът не може да е в това репо.

Тук е копие (взето на 18.11.2026), за да се вижда какво трябва да има там:

- `package_name`: `bg.quran.app`
- първият SHA-256 (`84:A8:…:A6:2B`) е ключът на Google (Play Console → *Тестване и издаване → Настройка → Цялост на приложението → Подписване на приложения*);
- вторият (`43:6A:…:08:F1`) е нашият ключ за качване от `android.keystore` (за APK, инсталиран директно, без Google Play).

Отпечатъците са публични, не са тайна. Ключът (`android.keystore`) и паролите му **никога** не се слагат в репо.

## Ако някога се смени ключът или пакетът

1. Вземи новия SHA-256 от Play Console (мястото по-горе).
2. Сложи го в `assetlinks.json` в репото `me7ko-dev/me7ko-dev.github.io` и го качи (push).
3. След ~1 минута провери:
   https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://me7ko-dev.github.io&relation=delegate_permission/common.handle_all_urls
4. Обнови и това копие.

Ако проверката не мине, приложението от Google Play показва горе адресна лента на Chrome — значи файлът или отпечатъкът е грешен.
