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

ניתן לשים משתנים בקובץ `.env` מקומי. אל תוסיפו `.env` ל-Git.

## Docker

```powershell
docker build -t gemara-explain .
docker run --rm -p 3000:3000 -e ANTHROPIC_API_KEY="$env:ANTHROPIC_API_KEY" gemara-explain
```

## בדיקות

```powershell
npm test
```