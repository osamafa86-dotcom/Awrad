# أوراد — النسخة التجريبية على خادم المالك (`deploy/vps/`)

لوحة الشيخ وويب الطالب وواجهة متوافقة مع Supabase، مستضافةٌ ذاتيًّا على خادم المالك خلف Caddy الرئيس.
القاعدة: **المستودع يملك وصف بنيته، ومستودع البنية (mahfazapay) يملك مفاتيح تنفيذها** — هنا الوصف، والتنفيذ
في `deploy/ops/task.sh` هناك.

النسخة التجريبية هي `SITE=awrad` على `*.emdatra.org`، والأسماء أدناه أسماؤها؛ بيئةٌ ثانية (الإنتاج) تعمل من الملفات نفسها
بقيمٍ أخرى — انظر [«بيئة ثانية على الخادم نفسه»](#بيئة-ثانية-على-الخادم-نفسه).

| الاسم | ما يخدمه |
|---|---|
| `awrad.emdatra.org` | **الموقع الواحد**: `/app/…` ويب الطالب — تصدير Expo ساكن في `/srv/sites/www/awrad-app/current` يخدمه Caddy؛ وكل ما عداه لوحة الشيخ — حاوية Next.js (`awrad-admin:3000`) |
| `awrad-app.emdatra.org` | العنوان القديم لويب الطالب (`APP_HOST`، اختياري — في التجريبية وحدها): 301 إلى `https://awrad.emdatra.org/app<المسار>`، عدا `/sw.js` الذي يقدّم العامل الممسح ([«الموقع الواحد»](#الموقع-الواحد-app-والعنوان-القديم)) |
| `awrad-api.emdatra.org` | `/auth/v1` ← GoTrue · `/rest/v1` ← PostgREST · `/functions/v1` ← Edge Runtime · `/auth-templates/` قوالب البريد (لم يعد الدخول يرسل بريدًا)؛ غير ذلك 404 |
| `awrad-mail.emdatra.org` | صندوق Mailpit خلف `basic_auth` — باقٍ على التجريبية ولا يُستعمل للدخول (لا يُرسَل بريد) |

## الملفات

| الملف | |
|---|---|
| `docker-compose.yml` | مشروع `$SITE` (من `-p` وحده؛ لا `name:` في الملف): `db`، `migrate` (مرّة)، `auth`، `rest`، `functions`، `mail`، `admin`، `web-build` (مرّة)، `import` (مرّة، ملف التعريف `tools`: استيراد الجداول القديمة). **لا منفذ منشور**. اسم الخدمة لا يقبل متغيّرًا، فالخدمات التي تنضمّ إلى `deploy_default` المشتركة تحمل اسمًا مجرّدًا ويصلها Caddy باسمها الصريح `${SITE}-auth`، `${SITE}-rest`، `${SITE}-functions`، `${SITE}-mail`، `${SITE}-admin` (و`${SITE}-db` على شبكة المشروع) — RUNBOOK §2؛ لا يُنادى الاسم المجرّد أبدًا |
| `env.example` | متغيّرات `/opt/sites/$SITE/.env` موثّقةً، بلا قيمة سرّية |
| `check-env.sh` | فحصٌ بلا Docker (يشغّله CI): يملأ compose بملفّي بيئة (التجريبية ونموذج إنتاج) ويقيس الأسماء البديلة والمسارات والروابط، ويفشل باسم المتغيّر إن غاب اسم نطاق. `--render <compose> <env>` يطبع الملف مملوءًا |
| `Dockerfile.admin` | ثلاث مراحل: `workspace` (المستودع وتبعيّاته — فيه يجري تصدير Expo)، `build` (`next build` بـ `output: 'standalone'`)، `admin` (الخادم وحده، مستخدم `node`) |
| `migrate.sh` | `supabase/migrations/*.sql` بالترتيب ثمّ `supabase/seed.sql` مرّة، كـ `postgres`، مع التتبّع في `ops.schema_migrations`، ثمّ `NOTIFY pgrst` |
| `web-build.sh` | `expo export -p web` (بالمسار الفرعي `/app` من `apps/mobile/app.json` وحده، ويرفض تصديرًا لا يحمّل `/app/_expo/static` أو يسمّي `/_expo` على الجذر) ثمّ نسخٌ إلى `releases/<id>` وتبديل الرابط `current` ذرّيًّا؛ يُبقي الجديد والذي كان حيًّا قبله |
| `functions-main/index.ts` | موجّه Edge Runtime: اسم الدالة من أوّل مقطع، والتحقّق من JWT قبل إنشاء العامل (إلا `send-reminders` في `NO_VERIFY_JWT`: تتحقّق بنفسها من `CRON_SECRET`)، وقائمة متغيّرات العامل المسموحة |
| `db-init/roles.sql`, `db-init/jwt.sql`, `db-init/auth-grants.sql`, `db-init/extensions.sql` | تُنفَّذ مرّةً عند تهيئة الحجم: كلمات مرور الأدوار، وإعدادات JWT، وصلاحيات `postgres` على `auth.users` (TRIGGER وREFERENCES وDELETE) وعلى `auth.sessions` (SELECT وDELETE لـ `revoke_user_sessions` في 0025) التي تحتاجها الترحيلات — و`auth.sessions` ينشئه GoTrue عند أوّل تشغيل، فهو غائب عند التهيئة، وفحص الصلاحيات في مهمّة النشر يعيد تطبيق الملف بعد ذلك — و`pg_cron` و`pg_net` لمهمّة التذكيرات |
| `auth-templates/magic-link.html` | قالب بريد الدخول القديم (برمز البريد) — **لم يعد مستعملًا** (الدخول باسم مستخدم وكلمة مرور)؛ يبقى حتى تُزال Mailpit وبقيّة إعداد البريد. كان يُنسخ إلى `/srv/sites/www/$SITE-api/auth-templates/` (يُطلب من `https://$API_HOST/auth-templates/`) |
| `awrad.caddy.tmpl` | ثلاث كتل (اللوحة مع `/app`، الواجهة، البريد) وكتلة العنوان القديم بين سطرَي العلامة `# @legacy-app-host begin`/`end`؛ تملؤها المهمّة بحسب وضع Cloudflare، و`__SITE__` (7 مرّات) بالبيئة: الخوادم الخلفية `$SITE-admin` … والجذران `/srv/www/$SITE-app/current` و`/srv/www/$SITE-api` — Caddy الرئيس يركّب `/srv/sites/www` على `/srv/www`، فـ `WEB_ROOT` يبقى تحت `/srv/sites/www` |
| `legacy-sw.js` | العامل الممسح للعنوان القديم: يحذف كل مخازن الأصل القديم، ويتولّى نوافذه (`clients.claim()`: ومنها ما لم يكن العامل القديم يتحكّم فيه)، ويلغي تسجيل نفسه، ويعيد تحميلها (فتلقى الـ 301). القالب يحمله حرفًا بحرف في `respond <<JS`، و`check-env.sh` يقارن البايتات، واختبار e2e للعنوان القديم يقدّم هذا الملف نفسه |
| `seed-demo.sh` | الحسابات التجريبية `admin` و`supervisor` و`student1` و`student2` بعناوين `…@users.awrad.local` **بلا كلمات مرور** (تضع جولة الخادم بصمات bcrypt بعدها)، وسجلّاتها (عبر `save_log` وحده) ومجلسٌ بحضور — مرّة |
| `backup.sh` | نسخة القاعدة (`pg_dump -Fc` داخل الحاوية إلى ملف ثمّ نسخه والتحقّق منه بـ sha256) مع أعداد صفوف كل جدول وأسطر `alter database … set app.*`، في `/opt/sites/$SITE/backups` (700/600)، وحذف ما تجاوز `RETENTION_DAYS` (14). أعداد فقط في المخرجات |
| `restore-rehearsal.sh` | تمرين استعادة: آخر نسخة في قاعدة مؤقّتة داخل حاوية القاعدة، ثمّ مقارنة أعداد الصفوف بما سُجّل وقت النسخ، ثمّ حذف المؤقّتة. الخروج 0 = كل جدول كما سُجّل |

## الأسرار — أين هي

على الخادم وحده، تولّدها المهمّة مرّة ولا تطبعها (لكل بيئة مجلّدها `/opt/sites/$SITE`؛ القيم أدناه للتجريبية):

- `/opt/sites/awrad/.env` (600): `POSTGRES_PASSWORD`، `JWT_SECRET`، `ANON_KEY`، `SERVICE_ROLE_KEY`، `MAIL_USER`، `MAIL_PASSWORD`، و`CRON_SECRET` (التذكيرات؛ انظر أدناه)، و`SMTP_PASS` في الإنتاج (انظر «البريد في الإنتاج»).
- `/opt/sites/$SITE/backups/` (700): النسخ وملفات `*.settings.sql` (فيها `app.cron_secret` وإعدادات JWT؛ 600).
- `/opt/sites/$SITE/import/` (700): ملفات الاستيراد (أسماء طلاب؛ 600) — خارج المستودعين.
- `/opt/sites/awrad/secrets/mail-basicauth.txt` (600): مستخدم صندوق البريد وكلمة مروره — `sudo cat` عبر SSH.
- `/opt/sites/awrad/secrets/mail-ui.htpasswd` (644، بصمة bcrypt وحدها): Mailpit نفسه يطلب الكلمة (`MP_UI_AUTH_FILE`)، فلا تقرأ حاويةٌ أخرى على `deploy_default` الرموز.

`ANON_KEY` عامّ بطبيعته (يُبنى في اللوحة والويب). `SERVICE_ROLE_KEY` لا يغادر الخادم: يصل دالة `manage-user` بيئةً (موجّه الدوال يمرّر للعامل قائمةً محدّدة لا بيئته كلّها)، وسكربت البذرة يقرؤه python من ملف `.env` نفسه فلا يظهر في وسائط أي عملية.

## إعادة النشر

ادفع إلى الفرع ثمّ أعِد مهمّة mahfazapay (أو على الخادم):

```sh
SITE=awrad                                 # أو بيئة الإنتاج
cd "/opt/sites/$SITE/repo"
dc() { docker compose -p "$SITE" --env-file "/opt/sites/$SITE/.env" -f deploy/vps/docker-compose.yml "$@"; }
dc --profile build build                   # فشلُ البناء لا يمسّ ما يعمل
dc up -d db && dc --profile tools run --rm migrate
dc up -d --remove-orphans auth rest functions mail admin
WEB_BUILD_MEM=2048m WEB_BUILD_HEAP=1536 dc --profile build run --rm web-build   # المهمّة تحسبهما من الذاكرة المتاحة
```

`dc` بلا `-p "$SITE"` خطأٌ من المستدعي: الملف لا يسمّي مشروعًا، فيأخذ compose اسم المجلّد (`vps`) — مشروعٌ آخر بأحجامٍ فارغة.

الأسرار لا تُولَّد ثانية، والحسابات لا تُمسّ (علامة `secrets/demo-seeded.done`)، وكلمات المرور لا تتغيّر.

## بيئة ثانية على الخادم نفسه

الإنتاج يعمل بجوار التجريبية على الخادم نفسه: **مشروع compose ثانٍ من الملفات نفسها**، بأحجامه وأسراره وجذر ويبه وأسمائه
العامّة. لا يشترك مع التجريبية إلا في Caddy وشبكة `deploy_default`. كل ما يميّز البيئة متغيّرٌ في `/opt/sites/$SITE/.env`
(قائمته الموثّقة في [`env.example`](env.example)):

| المتغيّر | التجريبية (اليوم) | الإنتاج (مثال؛ النطاق يسمّيه المالك) | إن غاب |
|---|---|---|---|
| `SITE` | `awrad` | `awrad-prod` | يفشل `docker compose config` باسمه (لا قيمة افتراضية: إنتاجٌ بلا `SITE` كان سيأخذ أسماء التجريبية البديلة) |
| `ADMIN_HOST` | `awrad.emdatra.org` | `awrad.example.org` | يفشل `docker compose config` باسمه |
| `APP_HOST` | `awrad-app.emdatra.org` (العنوان القديم) | فارغ — بيئة جديدة لا عنوان قديم لها | لا كتلة قديمة في Caddy، وGoTrue يسمح بـ `https://$ADMIN_HOST` وحده |
| `API_HOST` | `awrad-api.emdatra.org` | `api.awrad.example.org` | يفشل باسمه |
| `MAIL_HOST` | `awrad-mail.emdatra.org` | `mail.awrad.example.org` | يفشل باسمه |
| `AWRAD_SECRETS` | `/opt/sites/awrad/secrets` | `/opt/sites/awrad-prod/secrets` | `/opt/sites/$SITE/secrets` |
| `WEB_ROOT` | `/srv/sites/www/awrad-app` | `/srv/sites/www/awrad-prod-app` | `/srv/sites/www/$SITE-app` |

ومنها يُشتقّ كل شيء: الأسماء البديلة `${SITE}-auth|rest|functions|mail|admin` على `deploy_default` و`${SITE}-db` على شبكة
المشروع، والصورتان `${SITE}-admin:latest` و`${SITE}-workspace:latest` (اللوحة تحمل `https://$API_HOST` مبنيًّا فيها، فلا
تشترك البيئتان في صورة)، والأحجام `${SITE}_pgdata` و`${SITE}_dbconfig` (compose يسبقها باسم المشروع؛ لا `external` ولا
`name:` ثابت)، وروابط GoTrue (`SITE_URL`، `API_EXTERNAL_URL`، `URI_ALLOW_LIST`، قالب البريد، مرسِله `noreply@$ADMIN_HOST`)،
و`NEXT_PUBLIC_SUPABASE_URL` للوحة، و`EXPO_PUBLIC_*` لويب الطالب (`EXPO_PUBLIC_ADMIN_URL` = `https://$ADMIN_HOST`)، و`NEXT_PUBLIC_STUDENT_APP_URL` للوحة (الرابط الواحد في رسالة بيانات الدخول = `https://$ADMIN_HOST`)، وحسابات البذرة `admin@users.awrad.local` ….

**قاعدة `-p "$SITE"`:** اسم المشروع يأتي من سطر الأوامر وحده (`docker compose -p "$SITE" --env-file /opt/sites/$SITE/.env -f …`).
نسيانه خطأ المستدعي — compose يأخذ اسم المجلّد `vps` فيبدأ مشروعًا فارغًا. و`SITE` في `.env` يساوي `-p` دائمًا.

**المجلّدات لكل بيئة:** `/opt/sites/$SITE/` (`.env`، `repo/`، `secrets/`، `.lock`)، `/srv/sites/www/$SITE-app` (ويب الطالب)،
`/srv/sites/www/$SITE-api` (قوالب البريد)، `/srv/sites/caddy/$SITE.caddy`.

**قبل الدفع:** `bash deploy/vps/check-env.sh` (يشغّله CI أيضًا)، ولملفّ بيئةٍ بعينه
`bash deploy/vps/check-env.sh --render deploy/vps/docker-compose.yml <ملف>`.

### ما يغيّره المتحكّم في `task.sh` لبيئة ثانية

بنود الجولة الأربعة عشر (هوية كل بيئة أعلى الملف، ومفاتيح `.env` غير السرّية، وتأكيد `SITE` وشكله، وعدّ المفاتيح، و`mask()`
بالاسم، وأسماء الخدمات المجرّدة، والعناوين `$SITE-*`، وفحص التصادم، والصور والأحجام، والمُصيِّر بـ `__SITE__`، ووضع كلاودفلير،
والبذرة) **طُبِّقت في mahfazapay `a33b200`**، وأثبتها تشغيل 13:01 UTC على التجريبية (`__SITE__` ×7 → `awrad`، والأسماء البديلة
العشرة كما هي، والأحجام لم تتغيّر). ما بقي لبيئة الإنتاج وحدها، في رأس `task.sh`:

- `SITE` و`ZONE` والأسماء الأربعة بقيم الإنتاج، و`TLS_MODE` (أو القياس على `$ADMIN_HOST`).
- `NOINDEX=0`: تُحذف أسطر `X-Robots-Tag "noindex` من الكتل الثلاث (بوّابة الملفّ الحيّ تتوقّع 0 لا 3؛ كتلة العنوان القديم بلا noindex).
- `APP_HOST=""`: لا عنوان قديم في الإنتاج — المُصيِّر يُسقط كتلته (انظر أدناه).

### الموقع الواحد: `/app` والعنوان القديم

**كتلة `$ADMIN_HOST`** (المواصفة §7.1، §7.7) — كما يخدمها خادم الاختبار `apps/mobile/e2e/student-web.mjs`:

- `/app` وحده ← 308 إلى `/app/` مع الاستعلام (`{?query}`): صفحةٌ عليه خارج نطاق العامل `/app/`.
- `/app/*` ← تصدير الطالب بعد حذف البادئة: `/app/log/(daily|weekly)/<x>` صفحته المصدَّرة `log/[period]/[date].html` (QA-15)،
  ثمّ `try_files {path} {path}.html {path}/index.html /index.html` — والأخير يجعل كل مسارٍ مجهول تحت `/app` صفحةَ التطبيق.
- HTML الطالب `Cache-Control: no-cache, no-transform`، و`/app/sw.js` `no-cache`؛ وترويسات الأمان وnoindex على مستوى الموقع كلّه.
  لا `Service-Worker-Allowed` (نطاق العامل مجلّده). و`/manifest.webmanifest` و`/icons/*` للوحة (Next)، لا لـ `/app`.
- **حساسية الحالة:** `path` و`handle_path` في Caddy لا تفرّقان بين `/app` و`/APP`، فيُطابَق `/app` بـ `path_regexp` (يفرّق)، كما يفعل
  مُطابِق `proxy.ts` في Next: `/APP/today` ليس ويب الطالب، فيصل Next ويحرسه كأي مسارٍ للوحة. (`/%61pp/…` المرمَّز يُفكّ قبل
  المطابقة فيخدم الطالب — الصفحة نفسها، لا ضرر.)
- ما عدا ذلك ← `reverse_proxy $SITE-admin:3000` كما كان.

**كتلة `$APP_HOST`** (اختيارية): 301 إلى `https://$ADMIN_HOST/app{uri}` (المسار والاستعلام)، عدا `/sw.js` ← 200
`text/javascript` و`no-cache` بجسم `legacy-sw.js`. لماذا لا 301 هنا أيضًا: هاتفٌ ثبّت التطبيق القديم يجلب `/sw.js` ليحدّث عامله،
وجلب سكربت العامل يفشل إن حُوِّل، فيبقى العامل القديم. العامل الممسح يحذف المخازن ويتولّى النوافذ ويلغي تسجيله ويعيد تحميلها، فتلقى الـ 301.

**ما يغيّره المتحكّم في `render_caddy` (mahfazapay `deploy/ops/task.sh`)** — جُرِّب على نسخةٍ منه مع هذا القالب (Caddy v2.11.9:
`adapt` و`validate` بالحالتين):

1. `APP` يقبل الفراغ: `hosts = [one_line(n, v, empty_ok=(n == "APP")) for n, v in …]` و`legacy = bool(hosts[1])`.
2. القيم: `"__APP__": (pfx + hosts[1], 1 if legacy else 0)`، و**`"__ADMIN_HOST__": (hosts[0], 1 if legacy else 0)`** — اسم اللوحة
   **بلا** `PFX` (القالب يكتب `https://` في التحويل، و`__ADMIN__` يحمل `http://` في وضع Flexible)، و`"__TLS__": (tls, 4 if legacy else 3)`؛
   و`__SITE__` ×7 و`__ADMIN__`/`__API__`/`__MAIL__`/`__MAIL_BASICAUTH__` ×1 كما هي.
3. بعد قراءة القالب وقبل `NOINDEX`: سطرٌ واحد بالضبط يبدأ بـ `# @legacy-app-host begin` قبل سطرٍ واحد يبدأ بـ `# @legacy-app-host end`
   (وإلا خروج)؛ مع `APP_HOST` يُحذف السطران وحدهما، وبدونه يُحذف كل ما بينهما معهما. القاعدة نفسها في `check-env.sh` (`legacy()`).
4. `for host in [h for h in hosts if h]:` في فحص «كل اسمٍ يفتح كتلة».
5. أعداد البوّابتين (التصيير الجافّ في §٣ والملفّ الحيّ في §٧): الكتل 4 مع `APP_HOST` و3 بدونه؛ `reverse_proxy $SITE-*` 5؛
   noindex **3** (لا 4) أو 0 مع `NOINDEX=0`.
6. قياسات §٨: ما كان على `$APP_HOST/…` لويب الطالب يصير `$ADMIN_HOST/app/…` (`/app/` و`/app/today` و`/app/log/daily/<d>` 200 HTML
   `no-cache, no-transform`، والأصل `/app/_expo/static/…` بلا `no-transform`، و`/app/sw.js` 200 `no-cache` مختومًا، و`/app` ← 308 `/app/`،
   و`/APP/today` ← حارس اللوحة 307 إلى `/login`)؛ والعنوان القديم: `/` و`/log/daily/<d>` ← 301 إلى `https://$ADMIN_HOST/app/…`،
   و`/sw.js` ← 200 `text/javascript` `no-cache` وجسمه يطابق `legacy-sw.js`. حلقة الـ manifest على `$ADMIN_HOST` وحده.
7. **القالب وتصدير `/app` يُنشَران معًا أو لا يُنشَر أيٌّ منهما** (مراجعة الجولة الأولى I1). القالب يخدم تصديرًا مبنيًّا لـ `/app`،
   والقالب القديم تصديرًا على الجذر؛ وweb-build في §٤ يكتفي بتحذيرٍ إن فشل أو لم يُشغَّل (المتاح دون 2500 MiB)، و`restore()` في §٧
   لا تعيد إلا ملف Caddy. بلا حارس: تصديرٌ قديم مع القالب الجديد يجعل `/app/` تطلب `/_expo/static/…` فيجيبها Next، فيفرغ ويب الطالب
   والعنوان القديم يحوّل الجميع إليه (انقطاعٌ تامّ)؛ وتصديرٌ جديد مع رفض `validate` أو فشل `reload` يُبقي الإعداد القديم يخدم بناء
   `/app` على جذر العنوان القديم فتسقط أصوله إلى `index.html`، و`/app` على اللوحة 404 من Next. فيضيف المتحكّم:
   ```bash
   # §٤، قبل web-build: الإصدار الحاليّ (هدفٌ نسبيّ releases/<id> كما يكتبه web-build.sh، وفارغ في أوّل نشر)
   prev=$(readlink "$WWW_APP/current")
   # ثمّ ما هو أحدث منه (إصدارٌ تركته جولةٌ أعادها web_back)، ولا شيء إن لم يكن current على صورة releases/<أربعة عشر رقمًا>
   if [[ $prev =~ ^releases/[0-9]{14}$ ]] && [ -d "$WWW_APP/$prev" ]; then
     find "$WWW_APP/releases" -mindepth 1 -maxdepth 1 -type d ! -name '*.tmp' -printf '%f\n' \
       | awk -v p="${prev#releases/}" 'length($0) == 14 && $0 !~ /[^0-9]/ && ($0 "") > (p "")' \
       | while read -r r; do asroot "$WWW_APP/releases/$r" rm -rf "$WWW_APP/releases/$r"; done
   fi
   web_back() {  # current/ إلى ما قبل بناء هذه الجولة، بالتبديل الذرّي نفسه في web-build.sh
     [ -n "$prev" ] && [ -d "$WWW_APP/$prev" ] && [ "$(readlink "$WWW_APP/current")" != "$prev" ] || return 0
     asroot "$WWW_APP/x" ln -sfn "$prev" "$WWW_APP/.current.new" \
       && asroot "$WWW_APP/x" mv -T "$WWW_APP/.current.new" "$WWW_APP/current" && echo "  ↩ ويب الطالب أُعيد إلى $prev"
   }
   # §٤، بعد web-build مباشرةً: أيّ fail قبل نجاح reload في §٧ (منطقة كلاودفلير في §٥ مثلًا) يعيد التصدير السابق
   trap web_back EXIT
   # §٧، قبل render_caddy: لا يُمسّ Caddy إلا فوق تصديرٍ لـ /app
   grep -q 'src="/app/_expo/static/js/web/entry-' "$WWW_APP/current/index.html" \
     || fail "ويب الطالب ليس تصديرًا لـ /app (web-build لم ينجح) — لم يُمسّ Caddy"
   # §٧، آخر restore(): بعد إعادة ملف Caddy السابق (أو حذف الجديد)
   web_back
   ```
   `trap restore EXIT` في §٧ يحلّ محلّ `trap web_back EXIT` و`restore` تستدعيها، و`trap - EXIT TERM INT HUP` بعد نجاح reload
   يُبطلهما معًا. **web-build يُبقي الإصدار الجديد والإصدار الذي كان حيًّا قبله** (`readlink current` قبل التبديل) ويحذف ما سواهما،
   لا «الأحدثَين بالاسم»: بعد جولةٍ أعادها web_back يكون الأحدثان الإصدارَ المتروك والجديد، فكان `prev` يُحذف ولا تجد الجولة التالية
   ما تعود إليه. فـ`prev` على القرص بعد البناء دائمًا، وحذفُ الجولة لما هو أحدث منه قبل البناء (أعلاه) لا يمسّه ولا يمسّ الجديد
   الذي لم يُبنَ بعد: الحمايتان متوافقتان، والثانية احتياطٌ لـ web-build.sh أقدم. ويرفض web-build قبل النسخ والتبديل تصديرًا ليس لـ
   `/app` (فحصا CI نفساهما: الفهرس يحمّل `/app/_expo/static`، ولا مسار `/_expo` على الجذر)، فلا يشير `current` بعده إلى تصديرٍ
   على الجذر؛ ويبقى حارس §٧ لجولةٍ لم يُشغَّل فيها web-build. `check-env.sh` يشغّل كتلة الإصدارات في web-build.sh على مجلّدٍ
   مؤقّت (بناءٌ، فتراجعٌ، فبناء). **نافذةٌ مقبولة:** بين تبديل `current` في
   §٤ وreload في §٧ (دقائق) يخدم الإعداد القديم التصدير الجديد، فويب الطالب على العنوان القديم مكسورٌ فيها؛ على التجريبية وحدها
   ومرّةً واحدة، في جولة التحويل — بعدها التصدير والقالب كلاهما لـ `/app`. `check-env.sh` يتحقّق أنّ هذا القسم يحمل الحارسين.

قالبٌ جديد مع مُصيِّرٍ قديم يتوقّف في التصيير الجافّ (§٣) بـ `unfilled placeholders ['__ADMIN_HOST__']` قبل أي بناء أو تغيير.
- البذرة التجريبية في الإنتاج: قرار المالك (الافتراضي: لا).
- مفاتيح البريد `SMTP_*` في `.env`، و`SMTP_PASS` في قائمة `mask()` (انظر «البريد في الإنتاج»).

## الدخول وحدود المحاولات

الدخول **باسم مستخدم وكلمة مرور** لكل المستخدمين ([التصميم](../../docs/superpowers/specs/2026-11-30-username-password-sign-in-design.md)):
GoTrue يتحقّق بالعنوان الداخلي `<username>@users.awrad.local` (لا يستقبل بريدًا). `GOTRUE_PASSWORD_MIN_LENGTH` = 8، ويفرض التطبيق
10 للكادر. لا بريد يُرسَل في الدخول ولا في إنشاء الحسابات (يبقى Mailpit ولا يُستعمل). ثلاث حمايات من التخمين:

- **حدّ لكل عنوان IP** (القرار FIN-3): `GOTRUE_RATE_LIMIT_HEADER: X-Real-Client-IP` في `docker-compose.yml`، و`awrad.caddy.tmpl` يرسل
  إلى `$SITE-auth` الرأس `header_up X-Real-Client-IP {client_ip}` — `header_up` يستبدل أي قيمة أرسلها العميل، فلا تُزوَّر. حدود
  GoTrue على `/token` (الدخول وتجديد الجلسة) تسري حينئذٍ لكل عنوان؛ تجاوزها 429 والتطبيقان يعرضان «محاولات كثيرة…».
  `check-env.sh` يقيس الاسم نفسه في الملفين.
- **قفل الحساب**: 10 كلمات خاطئة متتالية ← 15 دقيقة، بخطّاف GoTrue `password_verification_attempt` (الترحيل 0025):
  `GOTRUE_HOOK_PASSWORD_VERIFICATION_ATTEMPT_ENABLED: "true"` و`…_URI: pg-functions://postgres/public/password_verification_attempt`.
  المقفل يرى رسالة الكلمة الخاطئة نفسها، والمشرف يرى سطر القفل في صفحة الطالب، و«إعادة تعيين كلمة المرور» تفكّه. خطّافٌ
  معطَّل يعني بلا قفل (ويبقى الحدّ لكل IP وقوة الكلمات المولَّدة)؛ وخطّافٌ معطوب يمنع الدخول عن الجميع: انظر
  [`docs/runbook.md`](../../docs/runbook.md) §10.
- **كلمات مولَّدة** 40 بتًّا للطالب و60 للكادر، لا يختارها المستخدم عند الإنشاء.
- **مسارات البريد في GoTrue مغلقة عند Caddy** (المراجعة النهائية I2): لا عميل يطلب رمزًا بالبريد، وبقاؤها مفتوحة يفرّق اسم
  مستخدم موجودًا من غيره (`/otp` يرسل رمزًا لهذا ويرفض ذاك)، و`/verify` دخولٌ لا يراه قفل الحساب. فكتلة الواجهة في
  `awrad.caddy.tmpl` تجيب 404 على `/otp` و`/magiclink` و`/verify` و`/resend` و`/recover` و`/signup` (بعد حذف البادئة
  `/auth/v1`) قبل `reverse_proxy`، ويمرّ `/token` و`/user` و`/logout` و`/admin/*` و`/settings` و`/health`. `check-env.sh`
  يقيس القائمة وموضع `respond`. **قياس جولة النشر:** `POST /auth/v1/otp` ← 404 بجسم فارغ (من Caddy؛ 404 GoTrue جسمه JSON)،
  ودخول حساب اختبار بـ `/auth/v1/token?grant_type=password` ← 200 ومعه `access_token`.
- **صلاحية `auth.sessions`**: إنهاء جلسات مستخدم عند إعادة التعيين (`revoke_user_sessions`) يحتاج SELECT وDELETE لـ `postgres`
  على `auth.sessions` (`db-init/auth-grants.sql`)؛ الجدول ينشئه GoTrue بعد التهيئة، فتعيد مهمّة النشر تطبيق الملف حين يُظهر
  فحصها نقص صلاحية.

**جولة mahfazapay لاحقة:** `{client_ip}` اليوم عنوان حافّة Cloudflare لا الزائر، فالحدّ يقع على عناوين Cloudflare (أخشن،
لكنه خيرٌ من لا شيء). الجولة تضيف في الـ Caddyfile الرئيس
`servers { trusted_proxies static <نطاقات Cloudflare> ; client_ip_headers CF-Connecting-IP }`، وتقيس قبل وبعد: عدد كبير من
طلبات `/token` الخاطئة من عنوان واحد ← 429، وعنوان آخر في الوقت نفسه ← يمرّ. (بند في [`docs/backlog.md`](../../docs/backlog.md).) انتبه:
طلبات اللوحة من الخادم (تجديد جلسات الطاقم) تخرج عبر Cloudflare وتعود، فتقع كلّها على عنوان الخادم.

## أول مدير وكلمات الحسابات التجريبية

لا يملك أحدٌ كلمة مرور قبل أن يُنشئه `manage-user` من اللوحة (كلمة تُعرض مرة واحدة). على بيئةٍ جديدة لا مدير فيها، ولا يُنشئ
`seed-demo.sh` كلمات: **جولة `task.sh`** تكتب بصمة bcrypt في `auth.users.encrypted_password` للحساب، وتضبط عنوانه الداخلي
`<username>@users.awrad.local` (وفي `auth.identities.identity_data.email` حيث يوجد الجدول). يولّد المتحكّم الكلمة في جلسته ولا
يضع في الجولة إلا البصمة، ويسلّم الكلمة للمالك في المحادثة؛ لا كلمة تمرّ في ملف أو سجلّ. الخطوات الحرفية، وهي نفسها
استعادة المدير الوحيد إن نسي كلمته، في [`docs/runbook.md`](../../docs/runbook.md) §10. ويوصى بمديرَين على الأقل بعد أول دخول.

## لا تحليلات من طرف ثالث (Cloudflare Web Analytics)

سياسة الخصوصية تعد بألّا أداة تحليلات أو تتبّع من طرف ثالث، لكن الإعداد التلقائي لـ Cloudflare Web Analytics يحقن
`static.cloudflareinsights.com/beacon.min.js` في كل صفحة HTML تمرّ بالوكيل (QA-01). طبقتان:

1. **الحاسمة (المالك، في لوحة Cloudflare):** Web Analytics ← موقع النطاق ← Manage site ← **Disable** للإعداد التلقائي،
   أو قاعدة تستثني اسمَي اللوحة وويب الطالب إن أرادت أسماء أخرى في النطاق التحليلات.
2. **في القالب:** HTML اللوحة وويب الطالب يحمل `Cache-Control: no-transform` (مطابقةً على `Content-Type: text/html`،
   فالملفات الساكنة تبقى بتخزينها): تُلحَق بقيمة Next في اللوحة، وتُضبط في الويب الساكن الذي لا قيمة له. Cloudflare لا يحقن
   شيئًا في ردٍّ يحمل `no-transform`. `check-env.sh` يقيسها.

التحقّق بعد النشر: `curl -sI https://<ADMIN_HOST>/app/today` و`https://<ADMIN_HOST>/login` يُظهران `no-transform` في
`cache-control`، وجسم الصفحة بلا `cloudflareinsights`.

## البريد

**لا يحتاج الدخول ولا إنشاء الحسابات إلى بريد** (قرار المالك 2026-11-30)، فلا مزوّد SMTP للإنتاج مطلوب. مفاتيح `SMTP_*` و`RATE_LIMIT_EMAIL_SENT`
في compose باقية (الافتراضي Mailpit)؛ إن اعتُمد بريدٌ لميزة أخرى مستقبلًا فهو قرار منفصل. إزالة Mailpit والقالب القديم جولةٌ لاحقة.

## استيراد الجداول القديمة على الخادم

لا SSH للفريق ولا منفذ للقاعدة، والمفتاح لا يغادر الخادم (القرار FIN-5): خدمة `import` في ملف التعريف `tools` تشغّل
`scripts/import-legacy` داخل شبكة المشروع (`$SITE-db`)، والملفات في `/opt/sites/$SITE/import/` (CSV و`mapping.json`
و`report.json`)، والمخرجات أعداد فقط (`--counts-only` جزء من نقطة الدخول). الخطوات الحرفية لجولة `task.sh` (معاينة ثمّ تنفيذ)
في [`docs/runbook.md`](../../docs/runbook.md) §«استيراد الجداول القديمة».

## النسخ الاحتياطي

`backup.sh` و`restore-rehearsal.sh` (القرار FIN-6) جاهزان ومجرَّبان محليًّا على PostgreSQL 16؛ **تثبيت المؤقّت الليلي وأوّل
تمرين استعادة على الخادم جولة mahfazapay** — بوّابة قبل أن يحمل الإنتاج بيانات حقيقية. الأوامر وخطّة الاستعادة الكاملة في
[`docs/runbook.md`](../../docs/runbook.md) §3.

## التذكيرات كل ساعة (Task 4.1) — مُفعَّلة

**الحال على النسخة التجريبية منذ 2026-11-27** (جولة mahfazapay `e32bbf3`، مقيسة في سجلّها):
`pg_cron` و`pg_net` مفعّلان على الحجم القائم، و`CRON_SECRET` في `/opt/sites/awrad/.env` وتمرّره الخدمة
`functions` (`awrad-functions`) للعامل، و`app.functions_url = http://awrad-functions:9000` و`app.cron_secret` على قاعدة
`postgres`، ومهمّة `send-reminders` مجدولة `0 * * * *` (`ensure_reminder_schedule()` ← `t`). الدالة تردّ 401 بلا
السرّ و200 به. الفحص والأعطال في [`docs/runbook.md`](../../docs/runbook.md) §7.

الترحيل `0013_reminders.sql` يستدعي `ensure_reminder_schedule()`، وهي لا تجدول شيئًا حتى يوجد `pg_cron` و`pg_net` ويُضبط
الإعدادان (notice فقط). الخطوات أدناه هي ما نُفِّذ، مرّةً وبالترتيب؛ تُعاد كما هي على حجم جديد (بعد `down -v` أو استعادة):

1. ولّد `CRON_SECRET` (مثل `openssl rand -hex 32`) وأضفه إلى `/opt/sites/awrad/.env` دون طباعته، ثم
   `dc up -d functions` (الخدمة تمرّره للعامل؛ بدونه تجيب `send-reminders` بـ 401 دائمًا).
2. الحجم القائم لا يعيد تشغيل `db-init`، فشغّل محتوى `db-init/extensions.sql` مرّة كـ `supabase_admin`
   (`dc exec -T db psql -U supabase_admin -d postgres -f -` أو السطرين مباشرة):
   `create extension if not exists pg_cron; create extension if not exists pg_net;`
   الصورة تحمّل `pg_cron` مسبقًا (`shared_preload_libraries`) و`cron.database_name = 'postgres'`؛ إن اختلف أحدهما في
   إصدار الصورة فأوقف هنا وأبلغ. (الحجم الجديد يُنشئهما من `db-init/extensions.sql` وحده.)
3. كـ `supabase_admin` أيضًا. السرّ يُقرأ من `.env` إلى متغيّر psql (`-v`) فلا يُكتب في نصّ SQL ولا في سجلّ الأوامر، و`:'secret'`
   يقتبسه psql. العنوان المضبوط على الخادم هو الداخلي `http://$SITE-functions:9000` (`db` و`functions` على شبكة
   المشروع نفسها، والموجّه يتوقّع `/send-reminders` مباشرة، فلا يمرّ الطلب بـ Caddy ولا يحتاج خروجًا إلى الإنترنت):
   ```sh
   CRON_SECRET=$(sudo grep -m1 '^CRON_SECRET=' "/opt/sites/$SITE/.env" | cut -d= -f2-)
   dc exec -T db psql -X -v ON_ERROR_STOP=1 -U supabase_admin -d postgres -v secret="$CRON_SECRET" \
     -v url="http://$SITE-functions:9000" <<'SQL'
   alter database postgres set app.functions_url = :'url';
   alter database postgres set app.cron_secret = :'secret';
   SQL
   unset CRON_SECRET
   ```
   ثم **في جلسة جديدة** (الإعدادات تسري على الجلسات الجديدة): `select ensure_reminder_schedule();` ← `t`.
   (بديل عبر Caddy: `https://$API_HOST/functions/v1`.)
4. القياس (أعداد فقط، لا أسرار ولا رموز):
   `select count(*) from cron.job where jobname = 'send-reminders';` ← 1، وبعد أوّل ساعة كاملة
   `select status, count(*) from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'send-reminders') group by status;`
   و`select status_code, count(*) from net._http_response group by status_code;` (200 = الدالة أجابت؛ 401 = السرّان مختلفان).

إعادة تشغيل `ensure_reminder_schedule()` آمنة (تحذف المهمّة بالاسم نفسه وتعيد إنشاءها)؛ الإيقاف:
`select cron.unschedule('send-reminders');`.

## الدخول

1. افتح `https://awrad.emdatra.org` — للجميع: الطالب يصل بعد الدخول إلى «اليوم» في `/app`، والكادر إلى اللوحة — واكتب اسم المستخدم وكلمة المرور، مثل `admin`.
2. الحسابات التجريبية: `admin` (الشيخ)، `supervisor` (المشرف)، `student1` و`student2`. كلماتها يضعها المتحكّم بجولة (انظر
   «أول مدير وكلمات الحسابات التجريبية») ويسلّمها للمالك في المحادثة. بعد الدخول يغيّرها صاحبها من «حسابي» (اللوحة) أو «الإعدادات» (الطالب).

## التراجع الكامل

لبيئةٍ واحدة (`SITE`)، لا تمسّ الأخرى:

```sh
docker compose -p "$SITE" --env-file "/opt/sites/$SITE/.env" -f "/opt/sites/$SITE/repo/deploy/vps/docker-compose.yml" down -v   # يحذف قاعدتها
sudo rm "/srv/sites/caddy/$SITE.caddy" && docker exec deploy-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
sudo rm -rf "/srv/sites/www/$SITE-app" "/srv/sites/www/$SITE-api" "/opt/sites/$SITE"   # وسجلّات DNS الأربعة من Cloudflare
```
