/* The Books of the Bible: private helper.
   Keeps the owner's keys, serves the app to invited people without them ever seeing a key, saves chapters so the free
   monthly allowance goes further (never older than 14 days here), and sends the reminders. Free plan only. */
const APP = 'https://mrdduder.github.io/Bible-Reading-Tracker/', DAY = 864e5, KEEP = 14 * DAY, PER_DAY = 1500, PEOPLE = 50;
const FILES = new Set(['sw.js', 'manifest.webmanifest', 'open-bible-180.png', 'open-bible-192.png', 'open-bible-512.png']);
const te = new TextEncoder(), td = new TextDecoder();
const up = (e, k) => ({ app: e.APP_URL || APP, nlt: e.NLT_URL || 'https://rest.api.bible/v1/bibles', bb: e.BB_URL || 'https://4.dbt.io/api', yv: e.YV_URL || 'https://api.youversion.com/v1', esv: e.ESV_URL || 'https://api.esv.org/v3' })[k];
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb = s => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const rnd = n => b64u(crypto.getRandomValues(new Uint8Array(n)));
const hash = async s => b64u(await crypto.subtle.digest('SHA-256', te.encode(s)));
const json = (o, status = 200, h = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...h } });
const oops = (status, error) => json({ error }, status);

let ready = false;
async function db(e) {
  if (!ready) {
    await e.DB.batch(['s(k TEXT PRIMARY KEY, v TEXT)', 'people(code TEXT PRIMARY KEY, name TEXT, made INTEGER, seen INTEGER, day TEXT, n INTEGER, owner INTEGER)', 'chapters(id TEXT PRIMARY KEY, at INTEGER, body TEXT)', 'push(code TEXT PRIMARY KEY, sub TEXT, tz TEXT, home TEXT, v TEXT, r TEXT, lv TEXT, lr TEXT)'].map(t => e.DB.prepare('CREATE TABLE IF NOT EXISTS ' + t)));
    ready = true;
  }
  return e.DB;
}
const get = async (e, k) => { const r = await (await db(e)).prepare('SELECT v FROM s WHERE k=?').bind(k).first(); return r ? JSON.parse(r.v) : null; };
const put = async (e, k, v) => (await db(e)).prepare('INSERT INTO s(k,v) VALUES(?1,?2) ON CONFLICT(k) DO UPDATE SET v=?2').bind(k, JSON.stringify(v)).run();
const month = () => 'n' + new Date().toISOString().slice(0, 7), today = () => new Date().toISOString().slice(0, 10);

/* every request that really goes to API.Bible is counted: per month for the owner to see, per person per day so a lost link can't use it all up */
async function count(e, p) {
  const d = today();
  if (p.day === d && p.n >= PER_DAY) return false;
  await (await db(e)).batch([
    e.DB.prepare('UPDATE people SET n=CASE WHEN day=?1 THEN n+1 ELSE 1 END, day=?1 WHERE code=?2').bind(d, p.code),
    e.DB.prepare("INSERT INTO s(k,v) VALUES(?1,'1') ON CONFLICT(k) DO UPDATE SET v=CAST(CAST(v AS INTEGER)+1 AS TEXT)").bind(month())]);
  return true;
}
const go = (u, headers = {}) => fetch(u, { headers: { accept: 'application/json', ...headers }, signal: AbortSignal.timeout(20000), redirect: 'follow' });
const pass = async r => new Response(r.ok ? r.body : '{}', { status: r.status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

async function nlt(e, p, path, q) {
  const k = await get(e, 'keys'); if (!k || !k.nlt) return oops(503, 'setup');
  const cut = path.indexOf('/'), id = decodeURIComponent(path.slice(0, cut)); path = path.slice(cut + 1);
  if (id !== k.nlt.bible && !(k.vers || []).some(v => v.id === id && !v.src)) return oops(404, 'version');
  const base = up(e, 'nlt') + '/' + encodeURIComponent(id), h = { 'api-key': k.nlt.key };
  let m = /^chapters\/([1-3A-Z]{3}\.\d{1,3})$/.exec(path);
  if (m) {
    const was = await (await db(e)).prepare('SELECT at,body FROM chapters WHERE id=?').bind(id + '/' + m[1]).first();
    if (was && Date.now() - was.at < KEEP) return new Response(was.body, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
    if (!await count(e, p)) return oops(429, 'day');
    const r = await go(base + '/chapters/' + m[1] + '?content-type=json&include-notes=true&include-titles=true&include-chapter-numbers=false&include-verse-numbers=true&include-verse-spans=false', h);
    if (!r.ok) return pass(r);
    const j = await r.json(), at = Date.now(), body = JSON.stringify({ data: { id: m[1], content: j.data.content, copyright: j.data.copyright }, meta: { fumsToken: (j.meta || {}).fumsToken }, at });
    try { await e.DB.prepare('INSERT INTO chapters(id,at,body) VALUES(?1,?2,?3) ON CONFLICT(id) DO UPDATE SET at=?2, body=?3').bind(id + '/' + m[1], at, body).run(); } catch {}
    return new Response(body, { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  }
  if (path === 'search') {
    const s = new URLSearchParams({ query: (q.get('query') || '').slice(0, 200), limit: '20', offset: String(Math.max(0, Math.min(5000, +q.get('offset') || 0))), sort: 'relevance', fuzziness: q.get('fuzziness') === 'AUTO' ? 'AUTO' : '0' });
    if (!s.get('query')) return oops(400, 'query'); if (!await count(e, p)) return oops(429, 'day');
    return pass(await go(base + '/search?' + s, h));
  }
  return oops(404, 'path');
}
const bbSets = b => [...b.sets, ...Object.values(b.all || {}).flatMap(x => x.sets)], bbDl = b => [...(b.dl || []), ...Object.values(b.all || {}).flatMap(x => x.dl || [])], ab3 = ab => 'ENG' + ab.slice(0, 3);
const bbUrl = (e, key, path) => up(e, 'bb') + path + '?' + new URLSearchParams({ v: '4', key });
async function bible(e, path) {
  const k = await get(e, 'keys'); if (!k || !k.bb) return oops(404, 'audio');
  const m = /^(bibles\/filesets|timestamps)\/([A-Z0-9]{6,24}(?:-[a-z0-9]+)?)\/([1-3A-Z]{3})\/(\d{1,3})$/.exec(path);
  if (!m || !bbSets(k.bb).some(s => s.id === m[2] || s.id.replace(/SA$/, 'DA') === m[2])) return oops(404, 'path');
  return pass(await go(bbUrl(e, k.bb.key, '/' + path)));
}
/* offline copies: only through Bible Brain's own download address, which refuses anything not marked for it */
async function file(e, path) {
  const k = await get(e, 'keys'), m = /^([A-Z0-9]{6,24}(?:-[a-z0-9]+)?)\/([1-3A-Z]{3})\/(\d{1,3})$/.exec(path);
  if (!m || !k || !k.bb || !bbDl(k.bb).includes(m[1])) return oops(404, 'path');
  const r = await go(bbUrl(e, k.bb.key, '/download/' + path)); if (!r.ok) return pass(r);
  const d = ((await r.json()).data || []).find(x => x && /^https?:\/\//.test(x.path || '')); if (!d) return oops(404, 'audio');
  const a = await fetch(d.path); if (!a.ok || !a.body) return oops(502, 'audio');
  const h = { 'content-type': 'audio/mpeg', 'cache-control': 'no-store' }; if (a.headers.get('content-length')) h['content-length'] = a.headers.get('content-length');
  return new Response(a.body, { headers: h });
}
async function you(e, path, q) {
  const k = await get(e, 'keys'); if (!k || !k.yv) return oops(404, 'verse');
  if (!/^(verse-of-the-days(\/\d{1,3})?|images(\/[\w-]{1,80})?|audio-bibles(\/[^/]{1,300}\/books\/[1-3A-Z]{3}\/chapters\/\d{1,3})?)$/.test(path)) return oops(404, 'path');
  const s = new URLSearchParams(); if (q.has('language_ranges[]')) s.set('language_ranges[]', 'en'); if (/^[\w.+-]{3,60}$/.test(q.get('passage_id') || '')) s.set('passage_id', q.get('passage_id')); if (/^\d{1,6}$/.test(q.get('bible_id') || '')) s.set('bible_id', q.get('bible_id'));
  return pass(await go(up(e, 'yv') + '/' + path + (s.size ? '?' + s : ''), { 'X-YVP-App-Key': k.yv }));
}
/* the ESV comes from Crossway, which allows almost nothing to be kept, so it is only passed along */
async function esv(e, path, q) {
  const k = await get(e, 'keys'); if (!k || !k.esv) return oops(404, 'version');
  if (!/^passage\/(text|search)\/$/.test(path) || (q.get('q') || '').length > 200 || +q.get('page-size') > 50) return oops(404, 'path');
  return pass(await go(up(e, 'esv') + '/' + path + '?' + q, { Authorization: 'Token ' + k.esv }));
}
/* asks Bible Brain which NLT recordings the key has, and which of those may be kept offline */
async function lookAll(e, key, vers) { const o = await look(e, key, 'NLT'), all = {}; for (const v of (vers || []).slice(0, 6)) try { const x = await look(e, key, v.ab, 3); if (x.sets.length) all[v.ab] = x; } catch {} return { ...o, all }; }
async function look(e, key, ab, max = 8) {
  const r = await go(bbUrl(e, key, '/bibles/' + ab3(ab))); if (r.status === 404) return { sets: [], mark: '', dl: [] }; if (!r.ok) throw Object.assign(new Error('bb'), { status: r.status });
  const d = (await r.json()).data || {}, sets = Object.values(d.filesets || {}).flat().filter(s => s && s.id && /^audio(_drama)?(_stream)?$/.test(s.type || '') && !/opus/i.test(s.id + (s.codec || ''))).map(s => ({ id: s.id, type: s.type, size: String(s.size || '') }));
  const dl = []; for (const s of sets.filter(x => !/stream/.test(x.type)).slice(0, max)) try { const b = s.size.startsWith('NT') || /N\d/.test(s.id.slice(6)) ? 'MAT' : 'GEN', x = await go(bbUrl(e, key, '/download/' + s.id + '/' + b + '/1')); if (x.ok && ((await x.json()).data || []).some(y => y && y.path)) dl.push(s.id); } catch {}
  return { sets, mark: String(d.mark || '').slice(0, 600), dl };
}

/* ---------- people ---------- */
async function person(e, code) {
  const p = await (await db(e)).prepare('SELECT * FROM people WHERE code=?').bind(code).first(); if (!p) return null;
  if (Date.now() - (p.seen || 0) > 36e5) await e.DB.prepare('UPDATE people SET seen=? WHERE code=?').bind(Date.now(), code).run();
  return p;
}
async function host(e) { const k = await get(e, 'keys') || {}, v = await get(e, 'vapid'); return { nlt: k.nlt ? { bible: k.nlt.bible, name: k.nlt.name } : null, vers: k.vers || [], bb: k.bb && bbSets(k.bb).length ? { sets: k.bb.sets, mark: k.bb.mark, dl: bbDl(k.bb), all: k.bb.all || {} } : null, yv: !!k.yv, push: v && v.pub }; }
const gone = () => new Response('<!doctype html><meta name=viewport content="width=device-width"><title>Bible</title><body style="font:17px/1.5 system-ui;margin:20vh 28px;text-align:center;color-scheme:light dark"><p><b>This invite isn’t active.</b><p>Ask the person who shared it for a new one.', { status: 404, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
async function app(e, name) {
  if (name === 'index.html') name = ''; // the offline copy asks for it by name
  if (name && !FILES.has(name) && !/^study\/[wcda]\/[A-Z0-9]{2,6}(\.\d{1,3})?\.json$/.test(name)) return new Response('Not found', { status: 404 });
  const r = await fetch(up(e, 'app') + (name || 'index.html'), { cf: { cacheTtl: 60, cacheEverything: true } }); if (!r.ok) return new Response('The app can’t be reached. Try again in a minute.', { status: 502 });
  const h = { 'cache-control': 'no-cache', 'content-type': r.headers.get('content-type') || 'application/octet-stream', 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin', 'x-robots-tag': 'noindex' };
  if (name) return new Response(r.body, { headers: h });
  const t = await r.text(), o = JSON.stringify(await host(e)).replace(/</g, '\\u003c');
  return new Response(t.replace('<!--APP-->', () => '<script>window.BIBLE_HOST=' + o + '</script><!--APP-->'), { headers: h });
}
const PUSH = /(^|\.)(push\.apple\.com|googleapis\.com|mozilla\.com|windows\.com)$/, hm = x => /^([01]\d|2[0-3])[0-5]\d$/.test(x || '') ? x : '';
async function pushSet(e, p, q, origin) {
  const d = await db(e);
  if (q.method === 'DELETE') { await d.prepare('DELETE FROM push WHERE code=?').bind(p.code).run(); return json({ ok: true }); }
  let j; try { j = await q.json(); const s = j.sub, u = new URL(s.endpoint); if (!(PUSH.test(u.hostname) || e.TEST_PUSH) || unb(s.keys.p256dh).length !== 65 || unb(s.keys.auth).length !== 16) throw 0; new Intl.DateTimeFormat('en-US', { timeZone: j.tz }); } catch { return oops(400, 'sub'); }
  const home = String(j.home || '').startsWith(up(e, 'app')) ? up(e, 'app') : origin + '/p/' + p.code + '/', sub = JSON.stringify({ endpoint: j.sub.endpoint, keys: { p256dh: j.sub.keys.p256dh, auth: j.sub.keys.auth } });
  await d.prepare('INSERT INTO push(code,sub,tz,home,v,r) VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(code) DO UPDATE SET sub=?2,tz=?3,home=?4,v=?5,r=?6').bind(p.code, sub, j.tz, home, hm(j.v), hm(j.r)).run();
  if (j.test) { const s = await send(e, { sub, home }, note(j.v ? 'v' : 'r', home, j.v ? await reference(e, local(j.tz)) : '')); if (s >= 300) return oops(502, 'push ' + s); }
  return json({ ok: true });
}

/* ---------- owner ---------- */
async function admin(e, q, path) {
  const d = await db(e); let j = {}; if (q.method === 'POST') try { j = await q.json(); } catch { return oops(400, 'body'); }
  if (path === 'claim' && q.method === 'POST') {
    if (await get(e, 'owner') && !(e.RESET && j.reset === e.RESET)) return oops(409, 'owned');
    const token = rnd(32), again = await d.prepare('SELECT code FROM people WHERE owner=1').first(), code = again ? again.code : rnd(18);
    const w = e.RESET && j.reset === e.RESET ? await put(e, 'owner', await hash(token)) : await d.prepare("INSERT OR IGNORE INTO s(k,v) VALUES('owner',?)").bind(JSON.stringify(await hash(token))).run();
    if (!w.meta.changes) return oops(409, 'owned'); // two at the same moment: the first one keeps it
    if (!again) await d.prepare('INSERT INTO people(code,name,made,owner) VALUES(?,?,?,1)').bind(code, 'You', Date.now()).run();
    if (!await get(e, 'vapid')) { const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']); await put(e, 'vapid', { pub: b64u(await crypto.subtle.exportKey('raw', k.publicKey)), jwk: await crypto.subtle.exportKey('jwk', k.privateKey) }); }
    return json({ token, code, ...(await status(e)) });
  }
  const t = (q.headers.get('authorization') || '').replace(/^Bearer /, ''), o = await get(e, 'owner');
  if (!t || !o || await hash(t) !== o) return oops(401, 'owner');
  if (path === '' && q.method === 'GET') return json(await status(e));
  if (path === 'keys' && q.method === 'POST') {
    const k = await get(e, 'keys') || {}, s = x => typeof x === 'string' && x.length > 0 && x.length < 400;
    if (j.nlt === null) k.nlt = null; else if (j.nlt && s(j.nlt.key) && s(j.nlt.bible)) { k.nlt = { key: j.nlt.key, bible: j.nlt.bible, name: String(j.nlt.name || '').slice(0, 80) }; }
    if (Array.isArray(j.vers)) k.vers = j.vers.filter(v => v && s(v.id) && /^[A-Z0-9]{2,12}$/.test(v.ab || '')).slice(0, 30).map(v => ({ id: v.id, ab: v.ab, name: String(v.name || v.ab).slice(0, 80), ...(v.src === 'esv' ? { src: 'esv' } : {}) }));
    if (j.esv === null) k.esv = ''; else if (s(j.esv)) k.esv = j.esv;
    if (j.yv === null) k.yv = ''; else if (s(j.yv)) k.yv = j.yv;
    if (j.bb === null) k.bb = null; else if (s(j.bb)) try { k.bb = { key: j.bb, ...(await lookAll(e, j.bb, k.vers)) }; } catch (x) { if (!x.status) return oops(502, 'bb'); if (x.status === 401 || x.status === 403) return oops(400, 'bb'); return oops(502, 'bb'); }
    else if (Array.isArray(j.vers) && k.bb) try { k.bb = { key: k.bb.key, ...(await lookAll(e, k.bb.key, k.vers)) }; } catch {}
    await put(e, 'keys', k); return json(await status(e));
  }
  if (path === 'people' && q.method === 'POST') {
    const n = await d.prepare('SELECT COUNT(*) c FROM people').first(); if (n.c >= PEOPLE) return oops(400, 'full');
    const code = rnd(18), name = String(j.name || '').trim().slice(0, 40) || 'Someone'; await d.prepare('INSERT INTO people(code,name,made) VALUES(?,?,?)').bind(code, name, Date.now()).run(); return json({ code, ...(await status(e)) });
  }
  const m = /^people\/([\w-]{20,30})$/.exec(path);
  if (m && q.method === 'DELETE') { await d.batch([d.prepare('DELETE FROM people WHERE code=? AND owner IS NULL').bind(m[1]), d.prepare('DELETE FROM push WHERE code=? AND code NOT IN (SELECT code FROM people)').bind(m[1])]); return json(await status(e)); }
  return oops(404, 'path');
}
async function status(e) {
  const h = await host(e), n = await get(e, month()), l = await (await db(e)).prepare('SELECT code,name,seen FROM people WHERE owner IS NULL ORDER BY made').all();
  return { host: h, used: +n || 0, people: l.results };
}

/* ---------- reminders (Web Push, RFC 8291) ---------- */
const NAMES = 'GEN Genesis|EXO Exodus|LEV Leviticus|NUM Numbers|DEU Deuteronomy|JOS Joshua|JDG Judges|RUT Ruth|1SA 1 Samuel|2SA 2 Samuel|1KI 1 Kings|2KI 2 Kings|1CH 1 Chronicles|2CH 2 Chronicles|EZR Ezra|NEH Nehemiah|EST Esther|JOB Job|PSA Psalm|PRO Proverbs|ECC Ecclesiastes|SNG Song of Songs|ISA Isaiah|JER Jeremiah|LAM Lamentations|EZK Ezekiel|DAN Daniel|HOS Hosea|JOL Joel|AMO Amos|OBA Obadiah|JON Jonah|MIC Micah|NAM Nahum|HAB Habakkuk|ZEP Zephaniah|HAG Haggai|ZEC Zechariah|MAL Malachi|MAT Matthew|MRK Mark|LUK Luke|JHN John|ACT Acts|ROM Romans|1CO 1 Corinthians|2CO 2 Corinthians|GAL Galatians|EPH Ephesians|PHP Philippians|COL Colossians|1TH 1 Thessalonians|2TH 2 Thessalonians|1TI 1 Timothy|2TI 2 Timothy|TIT Titus|PHM Philemon|HEB Hebrews|JAS James|1PE 1 Peter|2PE 2 Peter|1JN 1 John|2JN 2 John|3JN 3 John|JUD Jude|REV Revelation';
const names = Object.fromEntries(NAMES.split('|').map(x => [x.slice(0, 3), x.slice(4)]));
function local(tz, d = new Date()) { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(d).map(x => [x.type, x.value])); return { day: `${p.year}-${p.month}-${p.day}`, no: Math.round((Date.UTC(+p.year, +p.month - 1, +p.day) - Date.UTC(+p.year, 0, 0)) / DAY), min: +p.hour * 60 + +p.minute }; }
async function reference(e, t) {
  const c = await get(e, 'votd'); if (c && c.day === t.day) return c.ref;
  try {
    const k = await get(e, 'keys'); if (!k || !k.yv) return '';
    const r = await go(up(e, 'yv') + '/verse-of-the-days/' + t.no, { 'X-YVP-App-Key': k.yv }); if (!r.ok) return '';
    const j = await r.json(), m = /^([1-3A-Z]{3})\.(\d+)\.(\d+)(?:-(?:[1-3A-Z]{3}\.\d+\.)?(\d+))?/.exec((j.data || j).passage_id || ''); if (!m || !names[m[1]]) return '';
    const ref = `${names[m[1]]} ${m[2]}:${m[3]}${m[4] && m[4] !== m[3] ? '-' + m[4] : ''}`; await put(e, 'votd', { day: t.day, ref }); return ref;
  } catch { return ''; }
}
/* the verse itself opens in the app: the text license does not allow NLT text inside a notification */
const note = (k, home, ref) => k === 'v' ? { title: 'Verse of the Day', body: ref ? `${ref}. Tap to read it.` : 'Tap to read today’s verse.', navigate: home + '?votd=1', tag: 'votd', lang: 'en-US' } : { title: 'Read your Bible', body: 'Tap to pick up where you left off.', navigate: home + '?read=1', tag: 'read', lang: 'en-US' };
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const hkdf = async (salt, ikm, info, n) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
async function send(e, row, n) {
  const s = JSON.parse(row.sub), v = await get(e, 'vapid'), peer = unb(s.keys.p256dh);
  const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']), me = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', peer, { name: 'ECDH', namedCurve: 'P-256' }, false, []) }, kp.privateKey, 256));
  const ikm = await hkdf(unb(s.keys.auth), shared, cat(te.encode('WebPush: info\0'), peer, me), 32), salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']), iv = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, cat(te.encode(JSON.stringify({ web_push: 8030, notification: n })), new Uint8Array([2]))));
  const jwt = b64u(te.encode('{"typ":"JWT","alg":"ES256"}')) + '.' + b64u(te.encode(JSON.stringify({ aud: new URL(s.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: up(e, 'app') })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await crypto.subtle.importKey('jwk', v.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']), te.encode(jwt));
  const r = await fetch(s.endpoint, { method: 'POST', headers: { Authorization: `vapid t=${jwt}.${b64u(sig)}, k=${v.pub}`, 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '21600', Urgency: 'high' }, body: cat(salt, new Uint8Array([0, 0, 16, 0, 65]), me, body), signal: AbortSignal.timeout(20000) });
  return r.status;
}
async function remind(e, now = new Date()) {
  const d = await db(e), l = (await d.prepare("SELECT * FROM push WHERE v<>'' OR r<>''").all()).results; let sent = 0;
  for (const p of l) {
    const t = local(p.tz, now);
    for (const k of ['v', 'r']) {
      const at = p[k] ? +p[k].slice(0, 2) * 60 + +p[k].slice(2) : -1; if (at < 0 || t.min < at || t.min - at > 120 || p['l' + k] === t.day || sent >= 12) continue;
      // written down first, so a hiccup can never send the same reminder over and over
      await d.prepare(`UPDATE push SET l${k}=? WHERE code=?`).bind(t.day, p.code).run(); sent++;
      try { const s = await send(e, p, note(k, p.home, k === 'v' ? await reference(e, t) : '')); if (s === 404 || s === 410) { await d.prepare('DELETE FROM push WHERE code=?').bind(p.code).run(); break; } if (s === 429 || s >= 500) await d.prepare(`UPDATE push SET l${k}='' WHERE code=?`).bind(p.code).run(); } catch { await d.prepare(`UPDATE push SET l${k}='' WHERE code=?`).bind(p.code).run(); }
    }
  }
  return sent;
}
/* once a day: old chapters are cleared, and Bible Brain is asked again what the key may do */
async function daily(e) {
  if (await get(e, 'swept') === today()) return; await put(e, 'swept', today());
  await e.DB.prepare('DELETE FROM chapters WHERE at<?').bind(Date.now() - 28 * DAY).run();
  const k = await get(e, 'keys'); if (k && k.bb) try { const f = await lookAll(e, k.bb.key, k.vers); if (bbSets(f).length) await put(e, 'keys', { ...k, bb: { key: k.bb.key, ...f } }); } catch {}
}

/* temporary: compares a block cut into chapters with the same chapters fetched one by one. Reports shapes only, never keys or text; each check runs once. */
const slim=n=>{if(typeof n.text==='string')return{text:n.text};const a=n.attrs||{},o={name:n.name};if(a.style||a.number)o.attrs={...(a.style?{style:a.style}:{}),...(a.number?{number:a.number}:{})};o.items=(n.items||[]).filter(x=>!(x.name==='note'&&/^x/.test((x.attrs||{}).style||''))).map(slim);return o};
/* a block of chapters, cut at the chapter marks. A heading that sits just before a mark belongs to the chapter after it. */
function cutUp(c){
  if(typeof c==='string')c=JSON.parse(c);const out={};let l=null,up=[];
  const lift=()=>{const u=[];while(l&&l.length){const s=((l[l.length-1].attrs||{}).style)||'';if(/^(mt|mte|is|ip|imt|cl|b)\d?$/.test(s))l.pop();else if(/^(s|ms|mr|sr|r|qa|d)\d?$/.test(s))u.unshift(l.pop());else break}return u};
  for(const n of c){if(n.name==='chapter'){const m=/^([1-3A-Z]{3}) (\d{1,3})$/.exec((n.attrs||{}).sid||'');if(!m)throw new Error('mark');up=l?lift():up;l=out[m[1]+'.'+m[2]]=up;up=[]}else if(l)l.push(slim(n));else up.push(slim(n))}
  return out;
}

async function probe(e, n) {
  const was = await get(e, 'probe' + n); if (was) return json(was);
  const k = await get(e, 'keys'); if (!k || !k.nlt) return oops(503, 'setup'); const B = up(e, 'nlt'), H = { 'api-key': k.nlt.key }; let o;
  if (n === 20) { const r = await go(B + '?language=eng', H), j = await r.json(); o = { status: r.status, l: (j.data || []).map(x => [x.id, x.abbreviationLocal || x.abbreviation, x.nameLocal || x.name, String(x.description || '').slice(0, 40)]) }; }
  else {
    const L = (await get(e, 'probe20') || { l: [] }).l, V = [[k.nlt.bible, 'NLT'], ...L.filter(x => /new american standard|new king james/i.test(x[2]))], v = V[Math.floor((n - 30) / 4)], P = [['GEN.50-EXO.3', 'EXO.1', 'EXO.2'], ['PSA.71-PSA.74', 'PSA.72', 'PSA.73'], ['LUK.22-LUK.24', 'LUK.23', 'LUK.24'], ['2JN.1-JUD.1', '3JN.1', 'JUD.1']][(n - 30) % 4]; if (!v) return oops(404, 'n');
    const q = c => '?content-type=json&include-notes=true&include-titles=true&include-chapter-numbers=' + c + '&include-verse-numbers=true&include-verse-spans=false';
    const [a, ...cs] = await Promise.all([go(B + '/' + v[0] + '/passages/' + P[0] + q(true), H), ...P.slice(1).map(c => go(B + '/' + v[0] + '/chapters/' + c + q(false), H))]);
    o = { v: v[1], name: v[2], p: P[0], st: [a.status, ...cs.map(x => x.status)] };
    if (a.ok) { const j = await a.json(), cut = cutUp(j.data.content); o.vc = j.data.verseCount; o.got = Object.keys(cut).join(); o.cmp = [];
      for (let i = 0; i < cs.length; i++) { if (!cs[i].ok) continue; const w = (await cs[i].json()).data.content, x = (typeof w === 'string' ? JSON.parse(w) : w).map(slim), y = cut[P[i + 1]] || [], st = z => (z.attrs || {}).style || z.name; let d = 0; while (d < x.length && d < y.length && JSON.stringify(x[d]) === JSON.stringify(y[d])) d++;
        o.cmp.push({ c: P[i + 1], same: JSON.stringify(x) === JSON.stringify(y), n: [x.length, y.length], at: d, x: x.slice(d, d + 4).map(st), y: y.slice(d, d + 4).map(st), xs: x.slice(0, 3).map(st), xe: x.slice(-3).map(st), ye: y.slice(-3).map(st) }); } }
  }
  await put(e, 'probe' + n, o); return json(o);
}

export default {
  async fetch(q, e) {
    const u = new URL(q.url), from = q.headers.get('origin'), okFrom = new URL(up(e, 'app')).origin, cors = from === okFrom ? { 'access-control-allow-origin': okFrom, 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'GET,POST,DELETE', 'access-control-max-age': '86400', vary: 'origin' } : {};
    const out = r => { const x = new Response(r.body, r); for (const k in cors) x.headers.set(k, cors[k]); return x; };
    if (q.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    try {
      let m = /^\/admin(?:\/(.*))?$/.exec(u.pathname); if (m) return out(await admin(e, q, m[1] || ''));
      m = /^\/probe\/(\d{1,2})$/.exec(u.pathname); if (m) return await probe(e, +m[1]);
      m = /^\/p\/([\w-]{20,30})(\/.*)?$/.exec(u.pathname);
      if (!m) return u.pathname === '/' ? new Response('Bible helper 1.9.1 is running. Copy this address into the app: Settings, Share this app.', { headers: { 'content-type': 'text/plain; charset=utf-8' } }) : new Response('Not found', { status: 404 });
      const p = await person(e, m[1]), path = m[2] || '';
      if (!path.startsWith('/api/')) { if (!p) return gone(); if (!path) return Response.redirect(u.origin + '/p/' + p.code + '/' + u.search, 302); return await app(e, path.slice(1)); }
      if (!p) return out(oops(410, 'invite'));
      const a = path.slice(5);
      if (a === 'push' && (q.method === 'POST' || q.method === 'DELETE')) return out(await pushSet(e, p, q, u.origin));
      if (q.method !== 'GET') return out(oops(405, 'method'));
      if (a === 'me') return out(json(await host(e)));
      if (a.startsWith('nlt/')) return out(await nlt(e, p, a.slice(4), u.searchParams));
      if (a.startsWith('bb/')) return out(await bible(e, a.slice(3)));
      if (a.startsWith('file/')) return out(await file(e, a.slice(5)));
      if (a.startsWith('esv/')) return out(await esv(e, a.slice(4), u.searchParams));
      if (a.startsWith('yv/')) return out(await you(e, a.slice(3), u.searchParams));
      return out(oops(404, 'path'));
    } catch (x) { console.error(x && x.stack); return out(oops(x && x.name === 'TimeoutError' ? 504 : 500, 'helper')); }
  },
  async scheduled(c, e, ctx) { ctx.waitUntil((async () => { await remind(e, new Date(c.scheduledTime)); await daily(e); })()); }
};
