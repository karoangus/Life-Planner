# Life Planner — نسخه دسکتاپ (ویندوز) و موبایل (اندروید)

> اضافه‌شده در v24.24. برنامه «خودش» است: همون فایل‌های وب (index.html + js + css + audio)
> داخل یک پوسته‌ی بومی — هیچ قابلیت اضافه یا کم نشده، فقط یک پنجره/آیکون بومی دورش بسته شده.

## چه چیزی اضافه شده

| فایل | نقش |
|---|---|
| `electron/main.js`، `electron/preload.js` | پوسته‌ی ویندوز (Electron). برنامه را از یک سرور `127.0.0.1` سرو می‌کند تا service worker، `fetch` و `localStorage` دقیقاً مثل PWA کار کنند |
| `js/shell-update.js` | ماژول آپدیت داخل برنامه. **در مرورگر/PWA هیچ کاری نمی‌کند** (اول از همه برمی‌گردد)؛ فقط داخل پوسته‌ها فعال می‌شود و کارت «📴 آفلاین و اینترنت ملی» را با یک بلوک کوچک «🔄 به‌روزرسانی برنامه» تکمیل می‌کند |
| `update-manifest.json` | manifest آپدیت (چند صد بایت): نسخه + لینک دانلود EXE و APK. روی GitHub Pages (نه‌چشمی `main`) سرو می‌شود |
| `capacitor.config.json` | تنظیمات پوسته‌ی اندروید (Capacitor) |
| `android/` | پروژه‌ی بومی اندروید (خروجی `cap add android`) — build را فقط CI انجام می‌دهد |
| `scripts/stage-web.mjs` | کپی دقیقِ فقط فایل‌های برنامه در `webapp-dist/` (بدون `.git`/`docs`/`tests`) قبل از sync اندروید |
| `scripts/bump-version.mjs` | بام نسخه در همه‌ی ۹ نقطه‌ی مربوطه (`npm run bump -- 24.25`) |
| `.github/workflows/build-releases.yml` | بیلد خودکار EXE (روی ویندوز) + APK (با Android SDK) و انتشار GitHub Release |

## چرخه‌ی آپدیت (دقیقاً همان چیزی که خواسته شد)

1. برنامه (هر ۱۵ دقیقه + دکمه‌ی «بررسی» در تنظیمات) فایل `update-manifest.json` را می‌گیرد.
2. اگر نسخه‌ی manifest بزرگ‌تر از نسخه‌ی نصب‌شده باشد → در همان کارت نوشته می‌شود
   «🆕 نسخه جدید منتشر شده است» و دکمه‌های ظاهر می‌شوند:
   - **⬇️ دانلود نسخه جدید** — لینک فایل جدید را در مرورگر باز می‌کند (کاربر دانلود و نصب می‌کند).
     این مسیر اصلی و همیشه‌کارکرد است.
   - **⚡ دانلود مستقیم (کم‌حجم)** — فقط ویندوز: با `electron-updater` و blockmap،
     **فقط بایت‌های تغییری‌شده** دانلود می‌شود (نه کل فایل)، بعد «✅ نصب با ریستارت».
3. اندروید: همان دکمه‌ی دانلود، APK را در مرورگر سیستم باز می‌کند؛ کاربر مثل هر APK دیگری نصب می‌کند.

**اینترنت ملی:** خودِ برنامه ۱۰۰٪ آفلاین/ملی کار می‌کند (فایل‌هایش محلی است — حتی بهتر از PWA
که یک بار لود خواسته بود). فقط *بررسیِ آپدیت* به github.io زده می‌شود؛ در حالت ملی که باز
نمی‌شود، برنامه خطا نمی‌دهد، فقط بنویسند «بررسی به اینترنت جهانی نیاز دارد» و لینک مستقیم
GitHub را نشان می‌دهد.

> **آینده — آپدیت از هاست ایرانی:** کافی است کپی از manifest و فایل‌های ریلیز روی هاست .ir
> بگذاری و آدرس `MANIFEST_URL` در `electron/main.js` و `js/shell-update.js` را به آن عوض کنی.
> (یا manifest را دوآدرسه کن و اول .ir را بپرسی.)

## ساخت نسخه‌ی جدید (فرآیند)

```bash
npm run bump -- 24.25     # نسخه را در همه‌جا بام می‌کند (9 نقطه) + lock
npx cap sync android      # نسخه‌ی بومی اندروید را تازه می‌کند
git add -A && git commit -m "v24.25" && git push
```

بعد از merge به `main`، workflow خودکار:
تست‌ها را می‌زند → EXE (x64) و APK را build می‌کند → release با تگ `v24.25` منتشر می‌کند.
کاربرهای قدیمی در برنامه‌شان «نسخه جدید منتشر شده» می‌بینند.

### فعال‌سازی workflow (یک‌بار، مالک رپو)

GitHub → Settings → Apps → اپلیکیشنی که این رپو با آن کار می‌کند (Arena) → دسترسی
**workflows** روشن شود. (همان نکته‌ای که در `ci/test.yml` هم هست.) تا آن زمان، بیلد
خودکار اجرا نمی‌شود.

## امضای رسمی اندروید (توصیه‌شده)

بدون امضای رسمی، CI یک APK **debug** می‌سازد که با هر key تازه‌ی runner امضا می‌شود؛
نتیجه: برای آپدیت باید اپ قدیمی **حذف** شود و داده‌های localStorage پاک می‌شوند.
برای امضای پایدار:

```bash
keytool -genkeypair -v \
  -keystore lifeplanner.keystore -alias lifeplanner \
  -keyalg RSA -keysize 2048 -validity 10000
# دو سوال اول را بله بده؛ رمزها را یادداشت کن
```

بعد دو secret در Settings → Secrets and variables → Actions بساز:

1. `LP_ANDROID_KEYSTORE_B64` — محتوای فایل keystore، base64:
   `base64 -w0 lifeplanner.keystore`
2. `LP_ANDROID_KEY_PROPS_B64` — base64 یک فایل با این محتوا (در CI keystore روی
   `android/app/release.keystore` و فایل properties روی `android/key.properties` نوشته می‌شود؛
   این دو مسیر باید با `android/app/build.gradle` یکی باشند):
   ```properties
   LP_STORE_FILE=release.keystore
   LP_STORE_PASSWORD=***
   LP_KEY_ALIAS=lifeplanner
   LP_KEY_PASSWORD=***
   ```

> ℹ️ **برای v24.25:** key همین حالا (۲۰۲۶-۱۲-۲۳) ساخته شده و مقدار base64 هر دو
> secret در گفت‌وگو داده شده — فقط کافیه در **Settings → Secrets and variables → Actions**
> اضافه شوند. (توکن اپ دسترسی secrets ندارد، پس این کار باید دستی انجام شود.)

`android/app/build.gradle` بلوک امضای `key.properties` را دارد؛ به‌محض موجود بودن secret‌ها
CI خودکار `assembleRelease` می‌زند و هر نسخه‌ی بعدی **روی** نسخه‌ی قبلی نصب می‌شود (بدون حذف،
بدون از دست رفتن داده).

> ⚠️ فایل keystore و رمزها را در هیچ‌جای رپو commit نکن.

## ساخت دستی (اختیاری، برای توسعه‌دهنده)

- **ویندوز:** `npm ci && npm run electron:dev` (اجرای زنده) یا `npm run electron:build:win`
  (خروجی در `release-dist/`).
- **اندروید:** `npm ci && npm run stage:web && npx cap sync android` و بعد از Android Studio
  یا `cd android && ./gradlew assembleDebug` (نیازمند Android SDK + JDK 17).
- **تست‌ها:** `npm test` — هیچ‌کدام از تست‌ها با پوسته‌ها دست نخورده‌اند.

## محدودیت‌های شناخته‌شده (صاف‌گویی)

- **اعلان‌های یادآوری در اندروید:** مرورگرهای وب اندروید (WebView) اعلان‌های Web
  (reminders رویدادها) را معمولاً به‌عنوان اعلان سیستمی نشان نمی‌دهند؛ در ویندوز/Electron
  و PWA دسکتاپ درست کار می‌کنند. مابقی قابلیت‌ها (تقویم، پومودورو، XP و…) دست‌نخورده‌اند.
- **حجم EXE:** حدود ۱۰۰–۱۲۰MB (Chromium داخل خودش است — دلیلِ رندرِ ۱۰۰٪ یکسان). آپدیت‌های
  بعدی به‌دلیل blockmap معمولاً فقط چند MB هستند.
- **حجم APK:** حدود ۲۰–۲۵MB (21MB آن صداهاست که از قبل فشرده‌اند).
