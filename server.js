const express = require('express');
const path = require('path');
require('dotenv').config();

const KEY = process.env.ANTHROPIC_API_KEY;
const MODEL = process.env.MODEL || 'claude-sonnet-5-5';
const PORT = process.env.PORT || 3000;
const DEBUG = process.env.DEBUG === '1';
const configuredLimit = Number(process.env.HOURLY_LIMIT);
const LIMIT = Number.isFinite(configuredLimit) && configuredLimit >= 0 ? configuredLimit : 15;

const TR = [['ברכות','Berakhot',64],['שבת','Shabbat',157],['עירובין','Eruvin',105],['פסחים','Pesachim',121],['יומא','Yoma',88],['סוכה','Sukkah',56],['ביצה','Beitzah',40],['ראש השנה','Rosh Hashanah',35],['תענית','Taanit',31],['מגילה','Megillah',32],['מועד קטן','Moed Katan',29],['חגיגה','Chagigah',27],['יבמות','Yevamot',122],['כתובות','Ketubot',112],['נדרים','Nedarim',91],['נזיר','Nazir',66],['סוטה','Sotah',49],['גיטין','Gittin',90],['קידושין','Kiddushin',82],['בבא קמא','Bava Kamma',119],['בבא מציעא','Bava Metzia',119],['בבא בתרא','Bava Batra',176],['סנהדרין','Sanhedrin',113],['מכות','Makkot',24],['שבועות','Shevuot',49],['עבודה זרה','Avodah Zarah',76],['הוריות','Horayot',14],['זבחים','Zevachim',120],['מנחות','Menachot',110],['חולין','Chullin',142],['בכורות','Bekhorot',61],['ערכין','Arakhin',34],['תמורה','Temurah',34],['כריתות','Keritot',28],['מעילה','Meilah',22],['נדה','Niddah',73]];

const LOG = [];
function log(id, lvl, stage, msg, data) {
  const e = { t: new Date().toISOString(), id, lvl, stage, msg, data };
  LOG.push(e);
  if (LOG.length > 80) LOG.shift();
  console[lvl === 'error' ? 'error' : 'log'](`[${e.t}] ${id} ${lvl} ${stage}: ${msg}`, data ? JSON.stringify(data).slice(0, 400) : '');
}

class AppErr extends Error {
  constructor(code, stage, message, hint, details, status = 500) {
    super(message);
    Object.assign(this, { code, stage, hint, details, status });
  }
}

process.on('unhandledRejection', e => log('proc', 'error', 'process', 'unhandledRejection: ' + (e && e.message)));
process.on('uncaughtException', e => log('proc', 'error', 'process', 'uncaughtException: ' + e.message, e.stack));

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '6mb' }));
app.disable('x-powered-by');
app.use((q, s, n) => {
  q.id = Math.random().toString(36).slice(2, 8);
  log(q.id, 'info', 'http', q.method + ' ' + q.path);
  n();
});
const W = f => (q, s, n) => f(q, s).catch(n);

function parse(x) {
  const m = TR.find(t => t[1] === x.m);
  const d = Number(x.d);
  if (!m) throw new AppErr('BAD_INPUT', 'validate', 'מסכת לא מוכרת: ' + x.m, 'בחר מסכת מהרשימה', null, 400);
  if (!(d >= 2 && d <= m[2])) throw new AppErr('BAD_INPUT', 'validate', `דף ${x.d} לא קיים במסכת ${m[0]}`, `הטווח הוא 2 עד ${m[2]}`, null, 400);
  if (x.a !== 'a' && x.a !== 'b') throw new AppErr('BAD_INPUT', 'validate', 'עמוד לא תקין: ' + x.a, 'בחר א או ב', null, 400);
  return { he: m[0], ref: `${m[1]}.${d}${x.a}` };
}

const SC = new Map();
async function sefaria(ref, id) {
  if (SC.has(ref)) return SC.get(ref);
  const url = `https://www.sefaria.org/api/v3/texts/${ref.replace(/ /g, '_')}?version=${process.env.SEFARIA_VERSION || 'hebrew'}&return_format=text_only`;
  let r;
  const t0 = Date.now();
  try {
    r = await fetch(url, { signal: AbortSignal.timeout(15000) });
  } catch (e) {
    throw new AppErr('SEFARIA_UNREACHABLE', 'sefaria', 'לא הצלחתי להגיע לספריא: ' + e.message, 'בדוק שלשרת יש גישה לאינטרנט, או נסה שוב בעוד רגע', { url }, 502);
  }
  const body = await r.text();
  log(id, 'info', 'sefaria', `HTTP ${r.status} ${Date.now() - t0}ms`, { url });
  if (!r.ok) {
    const nf = r.status === 404 || r.status === 400;
    throw new AppErr('SEFARIA_HTTP_' + r.status, 'sefaria', nf ? 'ספריא לא מצאה את הדף ' + ref : 'ספריא החזירה שגיאה ' + r.status,
      nf ? 'ייתכן שאין עמוד כזה (בדף האחרון של מסכת לפעמים יש רק עמוד א)' : 'נסה שוב בעוד רגע', { url, body: body.slice(0, 300) }, 502);
  }
  let j;
  try {
    j = JSON.parse(body);
  } catch (e) {
    throw new AppErr('SEFARIA_BAD_JSON', 'parse', 'התשובה מספריא אינה JSON', 'ייתכן שספריא בתחזוקה', body.slice(0, 200), 502);
  }
  const v = (j.versions || [])[0];
  if (!v || v.text == null) throw new AppErr('SEFARIA_BAD_SHAPE', 'parse', 'מבנה התשובה מספריא שונה מהצפוי', 'שלח את שדה הפרטים', { keys: Object.keys(j), warnings: j.warnings, error: j.error }, 502);
  const segments = [].concat(v.text).flat(Infinity).map(s => String(s).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim()).filter(Boolean);
  if (!segments.length) throw new AppErr('SEFARIA_EMPTY', 'parse', 'הדף חזר ריק מספריא', 'ייתכן שהנוסח הזה לא זמין בגרסה העברית', { versionTitle: v.versionTitle }, 502);
  const out = { ref, versionTitle: v.versionTitle, hasNikud: /[\u05B0-\u05BC]/.test(segments.join('')), segments };
  SC.set(ref, out);
  return out;
}

const SYS = `אתה מורה לגמרא שמסביר לתלמיד שיש לו מבחן. תקבל את נוסח הדף בקטעים ממוספרים. החזר JSON בלבד, בלי גדרות קוד ובלי טקסט נוסף, במבנה:
{"summary":"משפט אחד על הסוגיא","segments":[{"i":0,"role":"question|answer|proof|machloket|halacha|explain","key":"הנקודה המרכזית במשפט אחד","explain":"2-3 משפטים בעברית מדוברת, 2-3 מושגים חשובים עטופים ב-** משני הצדדים","who":["שמות חכמים כפי שהם כתובים בקטע"],"sign":"סימן זכירה קצר או ריק","terms":[{"term":"מילה קשה כפי שהיא כתובה בקטע","meaning":"פירוש"}]}],"remember":["3-5 נקודות"],"quiz":[{"q":"שאלה","a":"תשובה קצרה"}],"answers":"תשובות לשאלות התלמיד, או ריק"}
role: question=קושיה או שאלה, answer=תירוץ, proof=ראיה (פסוק, משנה, ברייתא), machloket=מחלוקת, halacha=מסקנה להלכה, explain=כל השאר.
חוקים: כל קטע מקבל איבר אחד לפי המספר שלו. אל תצטט ואל תשנה את נוסח הקטעים. שמות ומילים חייבים להופיע בקטע בדיוק. 3 עד 4 שאלות ב-quiz. אם יש יותר מ-40 קטעים, הסבר רק את החשובים והשאר role=explain עם explain ריק. אל תמציא מקורות. אם אינך בטוח, כתוב זאת.`;

const HINT = { 401: 'המפתח שגוי. בדוק ANTHROPIC_API_KEY', 403: 'למפתח אין הרשאה', 404: 'שם המודל שגוי: ' + MODEL, 429: 'יותר מדי בקשות או שנגמר הקרדיט בחשבון', 529: 'Claude עמוס כרגע, נסה שוב' };
async function claude(content, id) {
  let r;
  const t0 = Date.now();
  try {
    r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: MODEL, max_tokens: 8000, system: SYS, messages: [{ role: 'user', content }] }),
      signal: AbortSignal.timeout(170000)
    });
  } catch (e) {
    throw new AppErr(e.name === 'TimeoutError' ? 'CLAUDE_TIMEOUT' : 'CLAUDE_UNREACHABLE', 'claude', 'לא התקבלה תשובה מ-Claude: ' + e.message, 'נסה שוב. אם זה חוזר, בדוק גישה לאינטרנט מהשרת', null, 504);
  }
  const j = await r.json().catch(() => null);
  log(id, r.ok ? 'info' : 'error', 'claude', `HTTP ${r.status} ${Date.now() - t0}ms`, j && (j.usage || j.error));
  if (!r.ok) {
    const m = j && j.error && j.error.message;
    throw new AppErr('CLAUDE_HTTP_' + r.status, 'claude', 'Claude החזיר שגיאה ' + r.status + (m ? ': ' + m : ''), HINT[r.status] || 'ראה פרטים', j && j.error, 502);
  }
  const txt = (j.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  let d;
  try {
    d = JSON.parse(txt.replace(/```json|```/g, '').match(/\{[\s\S]*\}/)[0]);
  } catch (e) {
    const cut = j.stop_reason === 'max_tokens';
    throw new AppErr('CLAUDE_BAD_JSON', 'claude-json', 'התשובה מ-Claude אינה JSON תקין' + (cut ? ' (נחתכה באמצע)' : ''), cut ? 'הדף ארוך מדי, נסה שוב' : 'נסה שוב', { stop: j.stop_reason, head: txt.slice(0, 200), tail: txt.slice(-120) }, 502);
  }
  if (!Array.isArray(d.segments)) throw new AppErr('CLAUDE_BAD_SHAPE', 'claude-json', 'ל-JSON חסר שדה segments', 'נסה שוב', { keys: Object.keys(d) }, 502);
  return d;
}

const HITS = new Map();
const EX = new Map();
function limit(ip) {
  const n = Date.now();
  const a = (HITS.get(ip) || []).filter(t => n - t < 36e5);
  if (LIMIT > 0 && a.length >= LIMIT) throw new AppErr('RATE_LIMIT', 'limit', `הגעת למגבלה של ${LIMIT} הסברים בשעה`, 'נסה שוב מאוחר יותר', null, 429);
  if (LIMIT > 0) {
    a.push(n);
    HITS.set(ip, a);
  }
}

app.get('/api/tractates', (q, s) => s.json(TR.map(([he, en, max]) => ({ he, en, max }))));
app.get('/api/daf', W(async (q, s) => {
  const p = parse(q.query);
  s.json({ ok: true, ...await sefaria(p.ref, q.id) });
}));
app.post('/api/explain', W(async (q, s) => {
  const p = parse(q.body);
  const qs = String(q.body.questions || '').slice(0, 3000);
  const img = q.body.image;
  if (img && !/^data:image\/(jpeg|png|webp);base64,/.test(img)) throw new AppErr('BAD_INPUT', 'validate', 'פורמט התמונה לא נתמך', 'השתמש ב-JPG, PNG או WEBP', null, 400);
  if (!KEY) throw new AppErr('NO_API_KEY', 'config', 'חסר ANTHROPIC_API_KEY בשרת', 'הוסף את המשתנה בהגדרות האירוח והפעל מחדש', null, 500);
  const daf = await sefaria(p.ref, q.id);
  if (!qs && !img && EX.has(p.ref)) {
    log(q.id, 'info', 'cache', 'hit ' + p.ref);
    return s.json({ ok: true, cached: true, daf, explain: EX.get(p.ref) });
  }
  limit(q.ip);
  const content = [];
  if (img) content.push({ type: 'image', source: { type: 'base64', media_type: img.slice(5, img.indexOf(';')), data: img.split(',')[1] } });
  content.push({ type: 'text', text: `מסכת ${p.he}, ${p.ref}\nקטעי הדף:\n` + daf.segments.map((t, i) => `[${i}] ${t}`).join('\n') + (qs ? `\n\nשאלות התלמיד:\n${qs}` : '') + (img ? '\n\n(מצורפת תמונה עם שאלות)' : '') });
  const explain = await claude(content, q.id);
  if (!qs && !img) EX.set(p.ref, explain);
  s.json({ ok: true, cached: false, daf, explain });
}));
app.get('/api/health', W(async (q, s) => {
  let sf;
  const t = Date.now();
  try {
    const r = await fetch('https://www.sefaria.org/api/v3/texts/Berakhot.2a?version=hebrew&return_format=text_only', { signal: AbortSignal.timeout(10000) });
    sf = { ok: r.ok, status: r.status, ms: Date.now() - t };
  } catch (e) {
    sf = { ok: false, error: e.message };
  }
  s.json({ ok: true, node: process.version, model: MODEL, hasKey: !!KEY, keyLooksOk: /^sk-ant-/.test(KEY || ''), debug: DEBUG, limitPerHour: LIMIT, uptimeSec: Math.round(process.uptime()), sefaria: sf });
}));
app.get('/api/debug', (q, s) => DEBUG ? s.json(LOG) : s.status(403).json({ ok: false, error: { code: 'DEBUG_OFF', stage: 'config', message: 'היומן כבוי', hint: 'הגדר DEBUG=1 במשתני הסביבה והפעל מחדש' } }));
app.use(express.static(path.join(__dirname)));
app.get('/', (q, s) => s.sendFile(path.join(__dirname, 'index.html')));

app.use((e, q, s, n) => {
  const a = e instanceof AppErr ? e
    : e.type === 'entity.too.large' ? new AppErr('BODY_TOO_LARGE', 'validate', 'התמונה גדולה מדי', 'צרף תמונה קטנה יותר', null, 413)
    : new AppErr('INTERNAL', 'server', e.message || 'שגיאה לא צפויה', 'חפש ביומן השרת לפי מזהה הבקשה', e.stack && e.stack.split('\n').slice(0, 4).join(' | '));
  log(q.id, 'error', a.stage, a.code + ': ' + a.message, a.details);
  s.status(a.status).json({ ok: false, error: { code: a.code, stage: a.stage, message: a.message, hint: a.hint, details: a.details, requestId: q.id, at: new Date().toISOString() } });
});

app.listen(PORT, () => {
  log('boot', 'info', 'boot', `פועל על פורט ${PORT}, מודל ${MODEL}, debug=${DEBUG}`);
  if (!KEY) log('boot', 'error', 'config', 'אזהרה: ANTHROPIC_API_KEY לא מוגדר. ההסברים לא יעבדו');
});
