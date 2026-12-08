# META AI COMMAND CENTER

מחלקת שיווק, קריאייטיב ופרסום אוטונומית לנכסי Meta – אפליקציית Desktop בעברית (RTL), מצב כהה כברירת מחדל.

> כל הפעילות מול Meta מתבצעת דרך ממשקים רשמיים והרשאות שנתת. אין פרופילים מזויפים, אין לייקים מזויפים, אין שמירת סיסמאות ואין עקיפת החלטות או אימותים של Meta. קמפיינים נוצרים מושהים, והוצאה כספית מתבצעת רק בגבולות שהגדרת.

## דרישות
- Node.js 22.13 ומעלה (לפיתוח), npm
- אפליקציית Meta משלך ב-developers.facebook.com עם Facebook Login
- (לא חובה) מפתח Anthropic API לתכונות ה-AI

## התקנה והרצה
```bash
npm install
node node_modules/electron/install.js   # אם הורדת Electron לא הושלמה
npm run dev          # פיתוח: Vite + Electron
npm test             # 66 בדיקות
npm run typecheck
npm run build && npm start
npm run dist         # מתקין למערכת הנוכחית (Linux: AppImage)
npm run dist:win     # מתקין Windows (NSIS, עברית) – להריץ על Windows
```

## הגדרת Meta
1. צור אפליקציה (Business) והוסף Facebook Login.
2. ב-Valid OAuth Redirect URIs הוסף: `http://localhost:53682/oauth/callback`.
3. הזן את ה-App ID באשף ההגדרה. ה-App Secret **לא** מוזן באפליקציה.
4. ברירת המחדל היא PKCE: טוקן קצר-מועד (נדרש חיבור מחדש). לטוקן ארוך-מועד – הפעל את Auth Relay.

## Auth Relay (לא חובה)
שרת קטן שמחזיק את ה-App Secret ומחליף קוד לטוקן ארוך-מועד. לא שומר טוקנים.
```bash
META_APP_ID=... META_APP_SECRET=... RELAY_CLIENT_KEY=<32+ תווים> PUBLIC_URL=https://relay.example.com npm run relay
```
יש להריץ מאחורי HTTPS. באפליקציה: הגדרות ← Meta App ← "שרת אימות", והזנת הכתובת ומפתח הלקוח.
**בלי שרת:** אין קבלת Webhooks (הודעות WhatsApp נכנסות, תגובות) – המערכת מציגה זאת במפורש.

## מבנה
ראו [ARCHITECTURE.md](ARCHITECTURE.md) ו-[DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md).
