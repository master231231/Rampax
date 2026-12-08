# ארכיטקטורה – META AI COMMAND CENTER

אפליקציית Desktop (Electron) שמנהלת עד 50 נכסי Meta (דפים, חשבונות מודעות, Instagram עסקי ו-WhatsApp Business) עבור כמה משתמשים מורשים. כל העבודה מול Meta עוברת דרך ממשקים רשמיים והרשאות שהמשתמש נתן.

## תרשים רכיבים

```
┌──────────────────────── Electron ────────────────────────┐
│ Renderer (React 19 + Vite + Tailwind v4, עברית RTL)       │
│   window.api.invoke(channel, ...args)  ← preload בלבד     │
│        │  ערוץ IPC יחיד "api", רשימת ערוצים סגורה          │
│ Main process (Node 24)                                    │
│   ipc/handlers.ts  ← zod לכל ערוץ + בדיקת URL של השולח     │
│   context.ts       ← חיווט שירותים + בקר אוטומציה          │
│   services/*  meta/*  tasks/*  intelligence/*  ai/*       │
│   db (node:sqlite + Drizzle, מיגרציות)                    │
│   security/cipher (safeStorage של מערכת ההפעלה)           │
└──────────────┬───────────────────────────┬────────────────┘
               │ HTTPS                     │ HTTPS
     graph.facebook.com (v27.0)      api.anthropic.com
               │
     server/auth-relay (לא חובה) – מחזיק App Secret, מחליף קוד לטוקן ארוך
```

## עקרונות אבטחה
| נושא | יישום |
|---|---|
| בידוד Renderer | `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. preload חושף רק `invoke`/`on` לרשימת ערוצים סגורה (`API_CHANNELS`). |
| אימות IPC | כל ערוץ מוגדר עם zod tuple ב-`src/main/ipc/handlers.ts`; הקריאה נדחית אם השולח אינו `app://renderer/` או שרת הפיתוח. |
| CSP | פרוטוקול `app://` מגיש את הממשק עם CSP קשיח; ניווט חיצוני נחסם, `window.open` נחסם, בקשות הרשאה נדחות. |
| קישורים חיצוניים | `app.openExternal` מותר רק לדומיינים של Meta ו-Anthropic. |
| סודות | טוקנים ומפתחות API מוצפנים ב-`safeStorage`. אם מערכת ההפעלה מציעה רק backend `basic_text` – השמירה נדחית (לא שומרים בטקסט גלוי). |
| App Secret | לא נמצא באפליקציה. ברירת מחדל: PKCE (טוקן קצר-מועד). אופציה: Auth Relay ששומר את הסוד בצד שרת. |
| התחברות | Facebook Login רשמי בדפדפן של המשתמש, Authorization Code + PKCE S256, בדיקת `state` בזמן קבוע, callback ל-`127.0.0.1` בלבד. אין סיסמאות, אין עוגיות, אין אוטומציית דפדפן. |
| יומן | כל פעולה (משתמש/אוטומציה) נרשמת ב-`audit_logs`; טוקנים ומפתחות מוסתרים (`redact`). |
| גיבוי | גיבוי SQLite עקבי (`node:sqlite backup`), שחזור רק לקבצים בתבנית `backup-*.db`. |

## שכבות
- **db/** – 31 טבלאות (`schema.ts`), מיגרציות ב-`drizzle/` (נוצרות ע"י drizzle-kit), `migrate.ts` רושם מיגרציות שהוחלו.
- **meta/** – `graph-client` (סיווג שגיאות לפי קוד: token/permission/rate_limit/transient/policy/invalid, קריאת כותרות usage, דפדוף רק על host של Graph), `oauth`, `permissions`, `discovery` (me/accounts, businesses, adaccounts, WABA), `publishing` (feed/photos, תזמון מקורי 10 דק'–29 יום, קריאה חוזרת של הפוסט לפני PUBLISHED, מפתח idempotency), `ads` (הכל נוצר PAUSED, `special_ad_categories` תמיד נשלח), `health`, `capabilities` (API / ידני / מוגבל).
- **tasks/** – TaskManager מתמיד: dedupe, backoff אקספוננציאלי עם jitter, התאוששות מקריסה, checkpoints, מגבלת מקביליות גלובלית ולכל נכס, `WAITING_FOR_USER`/`WAITING_FOR_META`, אישורים, משימות חוזרות, ושער שעוצר רק משימות שמקורן באוטומציה.
- **compliance/** – בדיקה מקדימה של טקסטים (עברית/אנגלית/ספרדית): מאפיינים אישיים, מוצרים אסורים, קטגוריות מוסדרות, קטגוריות מודעה מיוחדות, הבטחות מוגזמות, לפני/אחרי, זכויות יוצרים, פילוח רגיש. זו בדיקה מקדימה – ההחלטה הסופית של Meta.
- **intelligence/** – מבנה קמפיין (~50 אירועי אופטימיזציה לקבוצה בשבוע), השוואת קריאייטיבים (z-test לשני פרופורציות עם מינימום נתונים), אופטימייזר שמגן על שלב הלמידה.
- **autopilot/guardrails** – הכרעה לכל פעולה כספית לפי MANUAL / ASSISTED / AUTOPILOT ותקרות תקציב.
- **ai/** – שכבת ספקים (`TextAI`). מימוש Anthropic עם פלט מובנה (zod), בדיקת `refusal`/`max_tokens`, ו-fallback בצד השרת במקרה סירוב (`fallbacks: 'default'`). ה-AI לא ממציא פרטי עסק: הוא מקבל רק את העובדות שהמשתמש הזין.

## זרימות עיקריות
1. **חיבור חשבון** – PKCE + state → דפדפן המשתמש → callback מקומי → החלפת קוד (PKCE או Relay) → `me/permissions` → גילוי נכסים → המשתמש בוחר → שמירה (עד 50).
2. **AI Director** – רעיון → תוכנית מובנית מה-AI → התאמת מבנה לפי כללי האלגוריתם → בדיקת מדיניות לכל קריאייטיב → טיוטה → "השקה" יוצרת משימה מחולקת לשלבים עם checkpoints (geo → campaign → ad sets → creatives → ads) הכל PAUSED → הפעלה רק אם ה-guardrails מאשרים.
3. **אוטומציה** – START מוסיף משימות חוזרות (תוקף טוקנים, בריאות, insights, אופטימיזציה, גיבוי). PAUSE/STOP חלים רק על משימות האוטומציה.

## נתוני הדגמה
`demoData` מחשב נתונים בזיכרון, מחזיר `isDemo: true` והממשק מציג באנר אזהרה. נתוני הדגמה לעולם לא נשמרים במסד.

## מה לא אומת מול התיעוד החי של Meta
גישה ל-developers.facebook.com נחסמה בסביבת הפיתוח. המימוש מבוסס על חיפוש בתיעוד ועל ידע קיים, ויש לאמת לפני ייצור:
- שמות שדות מדויקים של Marketing API v27 (`is_adset_budget_sharing_enabled`, שם פעולת ההודעות `onsite_conversion.messaging_conversation_started_7d`).
- התנהגות PKCE בהחלפת קוד ללא App Secret באפליקציית Business.
- רשימת ההרשאות הנדרשות ל-App Review ולאפליקציות במצב Live.
- הרשאות `pages_manage_metadata` לעדכון פרטי דף.
מקורות: [Graph API v27](https://developers.facebook.com/blog/post/2026/11/04/introducing-graph-api-v27-and-marketing-api-v27/), [OIDC/PKCE](https://developers.facebook.com/documentation/facebook-login/guides/advanced/oidc-token), [Manual flow](https://developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow), [Marketing API versioning](https://developers.facebook.com/documentation/ads-commerce/marketing-api/overview/versioning).
