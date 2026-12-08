# תוכנית פיתוח – 24 שלבים

מקרא: ✅ הושלם ונבדק · 🟡 חלקי · ⏳ בפיתוח (מסומן בממשק כ"בפיתוח")

| # | שלב | סטטוס | הערות |
|---|---|---|---|
| 1 | בדיקת סביבה ושלד פרויקט | ✅ | Electron 45, Vite 8, React 19, TS 5.9, Tailwind 4 |
| 2 | אבטחת Electron (preload, IPC, CSP) | ✅ | בדיקת שולח + zod לכל ערוץ |
| 3 | מסד נתונים ומיגרציות (31 טבלאות) | ✅ | node:sqlite + Drizzle, בדיקות db |
| 4 | אחסון סודות מאובטח | ✅ | safeStorage, דחיית basic_text |
| 5 | יומן פעולות והתראות | ✅ | redact לטוקנים |
| 6 | הגדרות + אשף הגדרה ראשונית | ✅ | |
| 7 | Meta OAuth (PKCE, loopback, relay) | ✅ | נבדק עם fetch מדומה; לא נבדק מול אפליקציית Meta אמיתית |
| 8 | Graph client + סיווג שגיאות + rate limit | ✅ | |
| 9 | גילוי נכסים ובחירה (עד 50) | ✅ | |
| 10 | בדיקות בריאות ומוכנות (UNVERIFIABLE) | ✅ | |
| 11 | מנוע משימות מתמיד | ✅ | backoff, recovery, checkpoints, approvals |
| 12 | מנוע מדיניות (compliance) | ✅ | בדיקה מקדימה בלבד |
| 13 | שכבת AI + Anthropic | ✅ | פלט מובנה, refusal/max_tokens, fallback בסירוב |
| 14 | AI Marketing Director + השקת תוכנית | ✅ | הכל נוצר PAUSED |
| 15 | מעבדת מיתוג | 🟡 | זהות ותבניות – כן; הפקת קבצי לוגו/קאבר – בפיתוח |
| 16 | יצירת פוסטים, תוכנית 30 יום, תזמון ופרסום | ✅ | Instagram דורש URL ציבורי לתמונה |
| 17 | יצירת תמונות | ⏳ | נדרש ספק תמונות |
| 18 | יצירת סרטונים | ⏳ | נדרש ספק וידאו |
| 19 | מנהל קמפיינים, מבנה, A/B | ✅ | |
| 20 | Insights, דוחות, אזורים, CSV | ✅ | |
| 21 | אופטימיזציה + Guardrails + אוטומציה | ✅ | START/PAUSE/RESUME/STOP |
| 22 | WhatsApp Business | 🟡 | גילוי חשבונות ומודעות Click-to-WhatsApp; תיבת הודעות דורשת Webhook ציבורי |
| 23 | Auth Relay + Webhook verification | ✅ | בדיקות relay; העברת אירועי webhook לדסקטופ – לא ממומשת |
| 24 | אריזה ומתקין | 🟡 | AppImage ל-Linux נבנה כאן; מתקין Windows (NSIS) נבנה עם `npm run dist:win` על Windows |

## הצעדים הבאים
1. בדיקת קצה-לקצה מול אפליקציית Meta אמיתית במצב Development (משתמש בדיקה + חשבון מודעות בדיקה).
2. אימות שמות שדות v27 מול התיעוד החי (ראו ARCHITECTURE.md).
3. מנוע תמונות דרך ספק חיצוני + אחסון ציבורי לתמונות Instagram.
4. העברת אירועי Webhook מה-Relay לדסקטופ (תור מוצפן או SSE) עבור WhatsApp ותגובות.
5. חתימת קוד למתקינים (Windows Authenticode, macOS notarization).
