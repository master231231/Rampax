# META AI COMMAND CENTER — גרסת ווב

אפליקציית ווב (Next.js) לניהול עד 50 נכסי Meta דרך ממשקים רשמיים בלבד. רצה על **Vercel + Supabase**.
עברית RTL, מצב כהה. גרסת ה-Desktop המקורית נמצאת ב-`../meta-ai-command-center`.

> כל הפעילות מול Meta דרך ה-API הרשמי והרשאות שהמשתמש נתן. אין סיסמאות, אין אוטומציית דפדפן, אין זיופים. קמפיינים נוצרים מושהים; הוצאה כספית רק בגבולות שהוגדרו.

## ארכיטקטורה
- **Next.js (App Router)** על Vercel — הממשק + ה-API routes (הלוגיקה שרצה בצד שרת).
- **Supabase** — Postgres (31 טבלאות) + Auth (כניסת משתמשים לאתר).
- **Drizzle ORM** מול ה-Postgres pooler (פורט 6543).
- **App Secret של Meta** יושב רק במשתני הסביבה של Vercel, בצד שרת. טוקנים נשמרים מוצפנים (AES-256-GCM) ב-Supabase.
- **RLS** מופעל על כל הטבלאות ללא policies — הדפדפן לא נוגע בטבלאות ישירות; הכל עובר דרך ה-API של השרת.

## הגדרה (פעם אחת)
1. **Supabase:** צור פרויקט. מ-Project Settings → API העתק URL ו-anon key. מ-Database → Connection string העתק את ה-Transaction pooler (פורט 6543).
2. **אפליקציית Meta:** אפליקציה אחת. ב-Valid OAuth Redirect URIs הוסף `{APP_URL}/api/meta/callback`.
3. העתק `.env.example` ל-`.env.local` ומלא את כל הערכים (כולל `openssl rand -base64 32` ל-`TOKEN_ENCRYPTION_KEY`).
4. הרץ את המיגרציות ל-Supabase: `npm run db:push` (או הדבק את `drizzle/0000_*.sql` ואז `drizzle/zzz_rls.sql` ב-SQL Editor).

## פיתוח
```bash
npm install
npm run dev        # http://localhost:3000
npm run typecheck
npm run build
```

## פריסה ל-Vercel
חבר את הריפו ל-Vercel (Root Directory = `meta-ai-web`), הגדר את אותם משתני סביבה ב-Production, ו-`APP_URL` = כתובת הפרודקשן. Deploy.
- **אוטומציה:** `vercel.json` כבר מגדיר Vercel Cron שמריץ את `/api/cron/tick` כל דקה. כשמגדירים את משתנה הסביבה `CRON_SECRET`, Vercel שולח אוטומטית כותרת `Authorization: Bearer <CRON_SECRET>` וה-route מאמת אותה (בקשות ללא הכותרת נדחות).
- לאחר שינוי `APP_URL`, ודא שה-Redirect URI באפליקציית Meta תואם: `{APP_URL}/api/meta/callback`.

## סטטוס פיתוח
בנייה הושלמה: יסוד ✅ · כניסת משתמשים (Supabase Auth) ✅ · Meta OAuth בדפדפן ✅ · 18 המסכים ✅ · מנועי ליבה (מדיניות/אינטליגנציה/AI/קמפיינים/פרסום) ✅ · אוטומציה (Vercel Cron + תור ב-Supabase) ✅.
נותר רק להפעיל חי: ליצור פרויקט Supabase, להריץ מיגרציות, ליצור אפליקציית Meta, ולפרוס ל-Vercel עם משתני הסביבה.
