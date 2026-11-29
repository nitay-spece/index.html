# מורה לגמרא

שרת Node.js/Express שמושך נוסח דף מספריא ומסביר אותו באמצעות Claude.

## הפעלה

```powershell
npm install
$env:ANTHROPIC_API_KEY="sk-ant-..."
npm start
```

פתחו את `http://localhost:3000`.

משתני סביבה אופציונליים:

- `MODEL` — שם מודל Anthropic
- `PORT` — פורט שרת (ברירת מחדל: `3000`)
- `HOURLY_LIMIT` — מספר הסברים לאחד IP בשעה (ברירת מחדל: `15`)
- `DEBUG=1` — מאפשר את `/api/debug`
- `SEFARIA_VERSION` — גרסת ספריא (ברירת מחדל: `hebrew`)

## בדיקות

```powershell
npm test
```