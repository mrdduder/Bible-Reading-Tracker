// Sends the "Verse of the Day" and "Read your Bible" reminders to the phone whose code is in the VOTD secret.
import { appendFileSync } from 'node:fs';
import webpush from 'web-push';
const raw = (process.env.VOTD || '').trim(), sent = process.env.SENT_DAY || '', now = process.env.SEND_NOW === 'true';
if (!raw) { console.log('No VOTD secret yet. Nothing to send.'); process.exit(0); }
let c; try { c = JSON.parse(Buffer.from(raw, 'base64').toString('utf8')); if (!c.sub?.endpoint || !c.priv) throw 0; } catch { console.error('The VOTD secret is not a valid code. Copy it again from the app.'); process.exit(1); }
const host = new URL(c.sub.endpoint).hostname;
if (!/(^|\.)(push\.apple\.com|googleapis\.com|mozilla\.com|windows\.com)$/.test(host)) { console.error('Unknown push service.'); process.exit(1); }
const local = (d = new Date()) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: c.tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(d).map(x => [x.type, x.value])); return { day: `${p.year}-${p.month}-${p.day}`, y: +p.year, m: +p.month, d: +p.day, sec: +p.hour * 3600 + +p.minute * 60 + +p.second }; };
const secs = x => /^\d{4}$/.test(x || '') ? (+x.slice(0, 2) * 60 + +x.slice(2)) * 60 : -1;
const t = local(), done = new Set(sent.split(/\s+/)), times = c.times || { v: c.time };
// Runs start hourly and not always on time: one that starts up to 80 minutes early waits; one that starts late still sends for 3 hours.
const due = ['v', 'r'].map(k => ({ k, at: secs(times[k]) })).filter(x => x.at >= 0 && (now || (!done.has(x.k + t.day) && x.at - t.sec <= 80 * 60 && x.at - t.sec >= -3 * 3600))).sort((a, b) => a.at - b.at);
if (!due.length) { console.log('Nothing to send right now.'); process.exit(0); }
const NAMES = 'GEN Genesis|EXO Exodus|LEV Leviticus|NUM Numbers|DEU Deuteronomy|JOS Joshua|JDG Judges|RUT Ruth|1SA 1 Samuel|2SA 2 Samuel|1KI 1 Kings|2KI 2 Kings|1CH 1 Chronicles|2CH 2 Chronicles|EZR Ezra|NEH Nehemiah|EST Esther|JOB Job|PSA Psalm|PRO Proverbs|ECC Ecclesiastes|SNG Song of Solomon|ISA Isaiah|JER Jeremiah|LAM Lamentations|EZK Ezekiel|DAN Daniel|HOS Hosea|JOL Joel|AMO Amos|OBA Obadiah|JON Jonah|MIC Micah|NAM Nahum|HAB Habakkuk|ZEP Zephaniah|HAG Haggai|ZEC Zechariah|MAL Malachi|MAT Matthew|MRK Mark|LUK Luke|JHN John|ACT Acts|ROM Romans|1CO 1 Corinthians|2CO 2 Corinthians|GAL Galatians|EPH Ephesians|PHP Philippians|COL Colossians|1TH 1 Thessalonians|2TH 2 Thessalonians|1TI 1 Timothy|2TI 2 Timothy|TIT Titus|PHM Philemon|HEB Hebrews|JAS James|1PE 1 Peter|2PE 2 Peter|1JN 1 John|2JN 2 John|3JN 3 John|JUD Jude|REV Revelation';
const names = Object.fromEntries(NAMES.split('|').map(x => [x.slice(0, 3), x.slice(4)]));
const day = Math.round((Date.UTC(t.y, t.m - 1, t.d) - Date.UTC(t.y, 0, 0)) / 864e5);
async function reference() {
  try {
    const r = await fetch(`${process.env.YV_URL || 'https://api.youversion.com'}/v1/verse-of-the-days/${day}`, { headers: { 'X-YVP-App-Key': c.yv, Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json(), m = /^([1-3A-Z]{3})\.(\d+)\.(\d+)(?:-(?:[1-3A-Z]{3}\.\d+\.)?(\d+))?/.exec((j.data || j).passage_id || '');
    if (m && names[m[1]]) return `${names[m[1]]} ${m[2]}:${m[3]}${m[4] && m[4] !== m[3] ? '-' + m[4] : ''}`;
  } catch (e) { console.log('Could not get the reference:', e.message); }
  return '';
}
const APP = 'https://mrdduder.github.io/Bible-Reading-Tracker/';
for (const x of due) {
  const wait = x.at - local().sec;
  if (!now && wait > 0) { console.log(`Waiting ${Math.round(wait / 60)} min.`); await new Promise(r => setTimeout(r, wait * 1000)); }
  // The verse itself opens in the app: the text license does not allow NLT text inside a notification.
  const ref = x.k === 'v' ? await reference() : '';
  const notification = x.k === 'v' ? { title: 'Verse of the Day', body: ref ? `${ref}. Tap to read it.` : 'Tap to read today’s verse.', navigate: APP + '?votd=1', tag: 'votd' } : { title: 'Read your Bible', body: 'Tap to pick up where you left off.', navigate: APP + '?read=1', tag: 'read' };
  try {
    await webpush.sendNotification(c.sub, JSON.stringify({ web_push: 8030, notification: { ...notification, lang: 'en-US' } }), { vapidDetails: { subject: APP, publicKey: c.pub, privateKey: c.priv }, TTL: 6 * 3600, urgency: 'high', contentEncoding: 'aes128gcm' });
    console.log('Sent', x.k); done.add(x.k + t.day);
    if (process.env.GITHUB_OUTPUT && !now) appendFileSync(process.env.GITHUB_OUTPUT, `day=${[...done].filter(d => d.endsWith(t.day)).join(' ')}\n`);
  } catch (e) {
    if (e.statusCode === 404 || e.statusCode === 410) { console.log('::warning::The phone stopped accepting this code. Reminders were turned off, or need setting up again in the app.'); process.exit(0); }
    console.error(`Could not send (${e.statusCode || e.message}).`); process.exit(1);
  }
}
