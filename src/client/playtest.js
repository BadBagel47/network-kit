// Playtest (F-091): Playtest-rutan, a movable panel on a game's pages for the
// owner's play tests, and Playtest Remote, the same panel on another device
// (a phone, a tablet or a computer) paired by a QR code, a short code or a link.
//
// The panel shows only in a browser that has opened a tester link from the
// admin page (`#nk-tester=…`); for everyone else startPlaytest does nothing.
// It lists the game's tests, shows a test's steps and questions, and sends the
// result with the answers, pictures and the page's context to the admin page,
// where the owner sees it under Rapporter and the developing agent reads it.
//
//   import { startPlaytest } from './vendor/network-kit/client/index.js';
//   startPlaytest({
//     admin: 'https://network-kit-admin.example.workers.dev',
//     items: ITEMS,                       // [{ id, title, where, steps, links, ask | questions }]
//     version: '2026-11-19',              // the game's version (commit or date)
//     context: () => ({ mode: game.mode }), // what the game wants in each report
//     canvas: () => document.querySelector('canvas'), // for screenshots (optional)
//   });
//
// The panel never takes the keyboard: it does not take focus by itself, and
// pointer, touch and key events inside it stop there, so the game does not
// steer or shoot while the tester types (as Critical's fullscreen button).
// Texts are Swedish: it is the owner's tool (owner 2026-11-19).

import { VERSION } from '../version.js';
import { ScriptRun, ScriptStopped } from './playtest-script.js';
// The QR code maker and the room client are loaded only when Playtest Remote
// is opened (F-096): a tester who never pairs a remote does not load them.
const loadShare = () => import('./share.js');
const loadRoom = () => import('./room.js');

const TOKEN_KEY = 'nk-playtest:tester';
const RUN_KEY = 'nk-playtest:run';
const QUEUE_KEY = 'nk-playtest:queue';
const PLACE_KEY = 'nk-playtest:place';
const PAIR_KEY = 'nk-playtest:pair';
const OPEN_KEY = 'nk-playtest:open'; // Open test (F-118): this tab's answer, sessionStorage
export const NAME_KEY = 'nk-playtest:name'; // Open test: the optional name (owner Q8), sessionStorage
const ATTEMPT_KEY = 'nk-playtest:attempts'; // F-121, B-158: how many times each script ran in this tab
const QUEUE_MAX = 5;
const AUTORUN_MS = 60_000; // a script waiting for its start address runs only within this (B-200)
const IMAGE_TARGET = 300 * 1024; // owner 2026-11-19: about 300 kB, made smaller, never thrown away
const RESULT_TEXT = { worked: 'Fungerade', partly: 'Delvis', failed: 'Fungerade inte', cancelled: 'Avbrutet', note: 'Anteckning' };
const STOPPED = ['pointerdown', 'pointerup', 'pointermove', 'mousedown', 'mouseup', 'click', 'dblclick', 'touchstart', 'touchend',
  'touchmove', 'keydown', 'keyup', 'keypress', 'wheel', 'contextmenu', 'input'];

// ------------------------------------------------------------------ helpers

const store = (win, kind = 'localStorage') => {
  try {
    return win[kind] ?? null;
  } catch {
    return null;
  }
};
const read = (s, key, fallback = null) => {
  try {
    const v = s?.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch {
    return fallback;
  }
};
const write = (s, key, value) => {
  try {
    if (value === null || value === undefined) s?.removeItem(key);
    else s?.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false; // full or private mode
  }
};

/** The tester token in the address (`#nk-tester=…`), if any. */
export function readTesterLink(hash) {
  const m = /(?:^#|&)nk-tester=(pt_[A-Za-z0-9_.-]+)/.exec(String(hash ?? ''));
  return m ? m[1] : null;
}

/** A test's questions: `questions`, or `ask` (one text or a list). */
export function questionsOf(item) {
  if (Array.isArray(item?.questions)) return item.questions.map(String);
  if (Array.isArray(item?.ask)) return item.ask.map(String);
  return item?.ask ? [String(item.ask)] : [];
}

/** The same address with `playtest=<id>` in its query, so the test is running after the page loads. */
export function withTest(href, id, base) {
  const url = new URL(href, base);
  url.searchParams.set('playtest', id);
  return url.toString();
}

/** Device and browser in plain words, from the user agent (enough for a report). */
export function describeDevice(nav = globalThis.navigator) {
  const ua = String(nav?.userAgent ?? '');
  const touch = (nav?.maxTouchPoints ?? 0) > 1;
  const device = /iPad/.test(ua) || (/Macintosh/.test(ua) && touch) ? 'iPad'
    : /iPhone/.test(ua) ? 'iPhone'
      : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet')
        : /Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Other';
  const browser = nav?.brave ? 'Brave'
    : /Edg\//.test(ua) ? 'Edge' : /Firefox\/|FxiOS/.test(ua) ? 'Firefox'
      : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Other';
  return { device, browser, userAgent: ua.slice(0, 300) };
}

/**
 * A picture of `source` (a canvas, an image or a Blob) as JPEG of at most
 * about 300 kB: made smaller step by step, never thrown away. Resolves to a Blob.
 */
export async function shrinkPicture(source, { doc = globalThis.document, target = IMAGE_TARGET } = {}) {
  let img = source;
  if (source instanceof Blob) {
    if (source.size <= target && source.type === 'image/jpeg') return source;
    img = await new Promise((resolve, reject) => {
      const el = doc.createElement('img');
      const url = URL.createObjectURL(source);
      el.onload = () => { URL.revokeObjectURL(url); resolve(el); };
      el.onerror = () => { URL.revokeObjectURL(url); reject(new Error('not a picture')); };
      el.src = url;
    });
  }
  const w0 = img.naturalWidth ?? img.width;
  const h0 = img.naturalHeight ?? img.height;
  let scale = Math.min(1, 1600 / Math.max(w0, h0, 1));
  let quality = 0.82;
  for (let i = 0; i < 12; i += 1) {
    const c = doc.createElement('canvas');
    c.width = Math.max(1, Math.round(w0 * scale));
    c.height = Math.max(1, Math.round(h0 * scale));
    const g = c.getContext('2d');
    g.fillStyle = '#000';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', quality));
    if (blob && (blob.size <= target || i === 11)) return blob;
    if (quality > 0.55) quality -= 0.12;
    else scale *= 0.8;
  }
  return null;
}

const STYLE = `
.nkp { position: fixed; z-index: 2147482000; width: min(360px, calc(100vw - 16px)); max-height: min(78vh, 640px);
  display: flex; flex-direction: column; background: #10142a; color: #eef1ff; border: 2px solid #7db4ff; border-radius: 12px;
  box-shadow: 0 10px 30px rgba(0,0,0,.5); font: 15px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
  -webkit-tap-highlight-color: transparent; -webkit-user-select: none; user-select: none; overflow: hidden; }
.nkp[hidden] { display: none; }
.nkp.folded { width: auto; max-height: none; border: 0; border-radius: 50%; background: transparent; box-shadow: none; overflow: visible; }
.nkp * { box-sizing: border-box; }
.nkp .bar { display: flex; align-items: center; gap: 6px; padding: 6px 8px 6px 12px; background: #1b2147; cursor: grab; touch-action: none; }
.nkp.folded .bar { padding: 0; background: transparent; }
.nkp button.fab { position: relative; width: 40px; height: 40px; min-height: 40px; padding: 0; border-radius: 50%; background: #1b2147;
  border: 2px solid #7db4ff; display: grid; place-items: center; box-shadow: 0 6px 18px rgba(0,0,0,.5); touch-action: none; cursor: grab; }
.nkp .fab svg { width: 22px; height: 22px; display: block; }
.nkp .fab .tag { position: absolute; top: -9px; left: 26px; background: #ffcc33; color: #1a1a1a; font: 700 10px/1.4 ui-monospace, Menlo, monospace;
  border-radius: 999px; padding: 0 5px; white-space: nowrap; pointer-events: none; }
.nkp .fab .linked { position: absolute; right: -3px; bottom: -3px; width: 12px; height: 12px; border-radius: 50%; background: #3fb950;
  border: 2px solid #10142a; pointer-events: none; }
.nkp .rec { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.nkp input[type="text"] { font: inherit; color: inherit; background: #0b1020; border: 1px solid #3a4386; border-radius: 8px; padding: 8px 10px; }
.nkp button.quiet { background: transparent; border-color: transparent; color: #a9b0d6; font-size: 13px; text-decoration: underline; }
.nkp .bar b { flex: 1; font-size: 14px; letter-spacing: .04em; white-space: nowrap; }
.nkp .dot { width: 10px; height: 10px; border-radius: 50%; background: #ffcc33; display: inline-block; margin-right: 4px; }
.nkp button { font: inherit; color: inherit; background: #262d5c; border: 1px solid #3a4386; border-radius: 8px;
  padding: 8px 12px; min-height: 40px; cursor: pointer; touch-action: manipulation; }
.nkp button.small { min-height: 32px; padding: 4px 10px; }
.nkp button.go { background: #7db4ff; color: #0b1020; border-color: #7db4ff; font-weight: 800; }
.nkp button[aria-pressed="true"] { background: #ffcc33; color: #1a1a1a; border-color: #ffcc33; font-weight: 800; }
.nkp .body { overflow: auto; padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 10px; -webkit-user-select: text; user-select: text; }
.nkp .body > * { flex-shrink: 0; } /* a long list scrolls; its buttons keep their height (B-173) */
.nkp .muted { color: #a9b0d6; font-size: 13px; }
.nkp .item { display: flex; flex-direction: column; align-items: stretch; text-align: left; gap: 2px; }
.nkp .item .id { font: 700 12px ui-monospace, Menlo, monospace; color: #7db4ff; }
.nkp .item.done { opacity: .6; }
.nkp ol { margin: 0; padding-left: 1.3em; }
.nkp li.now { color: #ffcc33; font-weight: 700; }
.nkp label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: #c9cff0; }
.nkp textarea { font: inherit; color: #eef1ff; background: #0b0e20; border: 1px solid #3a4386; border-radius: 8px; padding: 8px; min-height: 44px; resize: vertical; }
.nkp .row { display: flex; flex-wrap: wrap; gap: 6px; }
.nkp .row > button { flex: 1 1 auto; }
.nkp .thumbs { display: flex; gap: 6px; flex-wrap: wrap; }
.nkp .thumbs img { width: 72px; height: 54px; object-fit: cover; border-radius: 6px; border: 1px solid #3a4386; }
.nkp .qr svg { width: 180px; height: 180px; background: #fff; padding: 6px; border-radius: 8px; }
.nkp .code { font: 800 26px ui-monospace, Menlo, monospace; letter-spacing: .15em; }
.nkp .note { color: #7fd49a; }
.nkp .warn { color: #ffcc33; }
.nkp .script { display: flex; flex-direction: column; gap: 6px; padding: 8px; border: 1px solid #3a4386; border-radius: 8px; background: #0b1020; }
.nkp .script ul { margin: 0; padding: 0; list-style: none; font-size: 13px; }
.nkp .script .ok::before { content: "✓ "; color: #7fd49a; }
.nkp .script .bad::before { content: "✗ "; color: #ff7b72; }
.nkp .script .ask { font-weight: 700; color: #ffcc33; }
.nkp details.manual > summary { cursor: pointer; color: #a9b0d6; font-size: 13px; }
.nkp details.manual > * + * { margin-top: 10px; }
.nkp.strip { top: max(4px, env(safe-area-inset-top)) !important; left: 50% !important; transform: translateX(-50%); width: min(560px, calc(100vw - 8px));
  max-height: none !important; border-width: 1px; border-radius: 10px; background: rgba(16, 20, 42, .92); }
.nkp.strip .line { display: flex; align-items: center; gap: 8px; padding: 4px 6px 4px 10px; font-size: 13px; }
.nkp.strip .line .now { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nkp.strip .line .tally { font: 700 12px ui-monospace, Menlo, monospace; white-space: nowrap; }
.nkp.strip .line .ask { flex: 1; font-weight: 700; color: #ffcc33; }
.nkp.strip button { min-height: 32px; padding: 4px 10px; }
`;

function addStyle(doc) {
  const Sheet = doc.defaultView?.CSSStyleSheet;
  if (Sheet && 'adoptedStyleSheets' in doc) {
    try {
      const sheet = new Sheet();
      sheet.replaceSync(STYLE);
      doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
      return;
    } catch {
      // fall back to an element
    }
  }
  const style = doc.createElement('style');
  style.textContent = STYLE;
  doc.head.append(style);
}

// ------------------------------------------------------------------ sending

/** Sends reports to the admin page; keeps what could not be sent and tries again. */
export class ReportSender {
  constructor({ admin, token, storage = null, fetch: f = (...a) => fetch(...a) }) {
    this.admin = String(admin).replace(/\/$/, '');
    this.token = token;
    this.storage = storage;
    this.fetch = f;
  }

  async image(blob) {
    const res = await this.fetch(`${this.admin}/playtest/v1/image`, {
      method: 'POST', headers: { 'content-type': blob.type || 'image/jpeg', 'x-playtest-token': this.token }, body: blob,
    });
    if (!res.ok) throw Object.assign(new Error('image'), { status: res.status });
    return (await res.json()).id;
  }

  async post(report) {
    const res = await this.fetch(`${this.admin}/playtest/v1/report`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: this.token, report }),
    });
    if (!res.ok) throw Object.assign(new Error('report'), { status: res.status });
    return (await res.json()).id;
  }

  /** Pictures first (Blobs or data URLs), then the report. Resolves to { sent, queued }. */
  async send(report, pictures = []) {
    try {
      const images = [...(report.images ?? [])];
      for (const p of pictures) images.push(await this.image(typeof p === 'string' ? await (await this.fetch(p)).blob() : p));
      await this.post({ ...report, images });
      return { sent: true };
    } catch (e) {
      // Refused, too large, or the day is full (429, B-133): not kept to send later.
      if (e.status === 401 || e.status === 413 || e.status === 415 || e.status === 429) return { sent: false, error: e.status };
      // Kept to send later: pictures as data URLs, so they survive a reload.
      const kept = [];
      for (const p of pictures) kept.push(typeof p === 'string' ? p : await blobToDataUrl(p));
      const queue = read(this.storage, QUEUE_KEY, []).slice(-(QUEUE_MAX - 1));
      queue.push({ report, pictures: kept });
      if (!write(this.storage, QUEUE_KEY, queue)) write(this.storage, QUEUE_KEY, [...queue.slice(0, -1), { report, pictures: [] }]);
      return { sent: false, queued: true };
    }
  }

  /** Reports kept from earlier tries; resolves to how many are left. */
  async flush() {
    const queue = read(this.storage, QUEUE_KEY, []);
    const left = [];
    for (const q of queue) {
      try {
        const images = [];
        for (const p of q.pictures) images.push(await this.image(await (await this.fetch(p)).blob()));
        await this.post({ ...q.report, images: [...(q.report.images ?? []), ...images] });
      } catch (e) {
        if (e.status !== 401 && e.status !== 413 && e.status !== 415 && e.status !== 429) left.push(q);
      }
    }
    write(this.storage, QUEUE_KEY, left.length ? left : null);
    return left.length;
  }
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

// ------------------------------------------------------------------ the panel

/**
 * The page's address as reports and recordings keep it (D-134, review PRIV-2): no
 * fragment (invitation keys, game links and tester links travel there), and no values
 * for parameters that carry a secret (Open test's key, anything named key, token or
 * pass). Other values stay, since they set up the test (`?test&at=star`).
 */
export function pageAddress(loc) {
  try {
    const u = new URL(String(loc?.href ?? ''));
    const query = [...u.searchParams].map(([k, v]) => (/^(record|report)$|key|token|pass|secret/i.test(k) || !v ? k : `${k}=${v}`)).join('&');
    return `${u.origin}${u.pathname}${query ? `?${query}` : ''}`;
  } catch {
    return '';
  }
}

/** Open test (F-118): what the address asks for, `?record`, `?report` or both; null for neither. */
export function openMode(win = globalThis.window) {
  const q = new URLSearchParams(win?.location?.search ?? '');
  const record = q.has('record');
  const report = q.has('report');
  // The key of this switch-on rides in the address (B-123): ?record=<key>, ?report=<key>.
  const key = (q.get('record') || q.get('report') || '').slice(0, 40);
  return record || report ? { record, report, key } : null;
}

/**
 * Asks the admin page whether this game's Open test is on (the browser's
 * Origin says which game), once per page load: a test switched off is gone at
 * the next load (B-155). Resolves to { game, label, expires, open: true, token } or null.
 */
export function openSession({ win, admin, fetch: f, fresh = false }) {
  if (win.__nkOpen && !fresh) return win.__nkOpen;
  const key = openMode(win)?.key ?? '';
  if (!key) return Promise.resolve(null); // no key in the address: nothing to ask (B-123)
  const s = store(win, 'sessionStorage');
  const kept = read(s, OPEN_KEY);
  // A "no" is kept for ten minutes, so an address with ?record or ?report does not ask on every load (D-140).
  if (!fresh && kept?.no && kept.key === key && kept.until > Date.now()) return (win.__nkOpen = Promise.resolve(null));
  const go = f ?? ((...a) => win.fetch(...a));
  win.__nkOpen = (async () => {
    try {
      // Plain text needs no preflight.
      const res = await go(`${String(admin).replace(/\/$/, '')}/playtest/v1/open`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ key }) });
      if (!res.ok) {
        write(s, OPEN_KEY, { no: true, key, until: Date.now() + 10 * 60_000 });
        return null;
      }
      // Only a no is kept; a yes is asked again at the next load (B-155).
      write(s, OPEN_KEY, null);
      return { ...(await res.json()), key };
    } catch {
      return null;
    }
  })();
  return win.__nkOpen;
}

/**
 * Start Playtest on this page. Does nothing (returns null) unless this browser
 * has a working tester link. Options: admin (the admin page's address), items,
 * version, context(), canvas() or screenshot() (returns a canvas, an image or
 * a Blob), hidden (default: the address has ?still), remote (default true:
 * offer Playtest Remote), window, document, fetch.
 */
export async function startPlaytest(options = {}) {
  const win = options.window ?? globalThis.window;
  const doc = options.document ?? win?.document;
  if (!win || !doc || !options.admin) return null;
  const local = store(win);
  const fromLink = readTesterLink(win.location?.hash);
  // A link's token is tried first; the browser's working one comes back if it is refused (B-200).
  const previous = fromLink ? read(local, TOKEN_KEY) : null;
  if (fromLink) {
    write(local, TOKEN_KEY, fromLink);
    const hash = String(win.location.hash).replace(/(^#|&)nk-tester=[^&]*/, '$1').replace(/^#&/, '#').replace(/^#$/, '');
    try {
      win.history?.replaceState(win.history.state, '', `${win.location.pathname}${win.location.search}${hash}`);
    } catch {
      // keep the address as it is
    }
  }
  const token = read(local, TOKEN_KEY);
  const f = options.fetch ?? ((...a) => win.fetch(...a));
  const admin = String(options.admin).replace(/\/$/, '');
  // The address decides what shows, the tester link only who it is (owner Q15):
  // with a tester link, ?record alone shows no panel.
  const mode = openMode(win);
  if (token && mode && !mode.report) return null;
  if (!token) {
    // Open test (F-118): ?report shows the panel while the game's test is on.
    if (!openMode(win)?.report) return null;
    const open = await openSession({ win, admin, fetch: f });
    if (!open) return null;
    const panel = new PlaytestPanel({ ...options, win, doc, admin, token: open.token, tester: open, fetch: f, storage: local });
    panel.mount();
    return panel;
  }
  let tester = null;
  let using = token;
  for (const candidate of [token, previous && previous !== token ? previous : null]) {
    if (!candidate) continue;
    using = candidate;
    try {
      const res = await f(`${admin}/playtest/v1/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: candidate }) });
      if (res.status === 401) {
        write(local, TOKEN_KEY, candidate === token && previous && previous !== token ? previous : null); // refused: the browser's own link stays, if any
        using = null;
        continue;
      }
      tester = res.ok ? await res.json() : null;
    } catch {
      tester = null; // offline: show the panel anyway; reports wait
    }
    break;
  }
  if (!using) return null; // revoked or expired: the panel goes away
  const panel = new PlaytestPanel({ ...options, win, doc, admin, token: using, tester, fetch: f, storage: local });
  panel.mount();
  return panel;
}

/**
 * A second tap within four seconds confirms (owner Q11): the first changes the
 * button's text. Used instead of confirm(), which Safari offers to suppress.
 */
export function confirmTap(win, button, ask, ms = 4000) {
  if (button.dataset.confirming) {
    win.clearTimeout?.(Number(button.dataset.confirming));
    delete button.dataset.confirming;
    return true;
  }
  const before = button.textContent;
  button.textContent = ask;
  button.dataset.confirming = String(win.setTimeout?.(() => {
    delete button.dataset.confirming;
    button.textContent = before;
  }, ms) ?? 1);
  return false;
}

const SVG = 'http://www.w3.org/2000/svg';
/** The folded panel's flask (F-117), drawn so it looks the same on every device. */
function flaskIcon(doc) {
  const svg = doc.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: '#7db4ff', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  for (const d of ['M9 3h6M10 3v6L4.5 19a1.5 1.5 0 0 0 1.3 2h12.4a1.5 1.5 0 0 0 1.3-2L14 9V3', 'M7 15h10']) {
    const path = doc.createElementNS(SVG, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

export class PlaytestPanel {
  constructor(o) {
    this.o = o;
    this.win = o.win;
    this.doc = o.doc;
    this.items = Array.isArray(o.items) ? o.items.filter((i) => i && i.id) : [];
    this.tester = o.tester;
    this.reported = new Set(o.tester?.reported ?? []);
    this.storage = o.storage;
    this.session = store(this.win, 'sessionStorage') ?? o.storage;
    this.sender = new ReportSender({ admin: o.admin, token: o.token, storage: o.storage, fetch: o.fetch });
    this.errors = [];
    this.pictures = []; // Blobs waiting to be sent with the report
    this.view = 'list';
    this.remote = null; // the pairing room (Playtest Remote)
    this.frames = { count: 0, slowest: 0, last: 0, since: 0 };
    // Scripted tests (F-121) run only with a tester link, never in Open test (owner Q28).
    this.canScript = !o.tester?.open;
    this.script = null; // the running ScriptRun
    this.pending = null; // { kind: 'ask' | 'tap', resolve, reject, fn } while the script waits for the tester
    const query = new URLSearchParams(this.win.location?.search ?? '');
    this.hidden = o.hidden ?? query.has('still');
    // A test is running: from the address (?playtest=ID) or from before a reload.
    const wanted = query.get('playtest');
    const saved = read(this.session, RUN_KEY);
    if (wanted && this.item(wanted)) {
      this.run = saved?.id === wanted ? saved : { id: wanted, startedAt: Date.now(), step: 0, answers: {}, text: '', result: null };
    } else this.run = saved && this.item(saved.id) ? saved : null;
    if (this.run) this.view = 'test';
    // A start address (owner Q29): ?playtest=ID&kor runs the test's script at once, on this page.
    this.kor = Boolean(wanted && this.run?.id === wanted && query.has('kor'));
  }

  item(id) {
    return this.items.find((i) => i.id === id) ?? null;
  }

  save() {
    write(this.session, RUN_KEY, this.run);
  }

  // ---- what the page tells

  watchPage() {
    const add = (text) => {
      this.errors.push(String(text).slice(0, 500));
      if (this.errors.length > 20) this.errors.shift();
    };
    this.win.addEventListener?.('error', (e) => add(`${e.message ?? 'error'}${e.filename ? ` (${String(e.filename).split('/').pop()}:${e.lineno})` : ''}`));
    this.win.addEventListener?.('unhandledrejection', (e) => add(`Unhandled: ${e.reason?.message ?? e.reason}`));
    const con = this.win.console;
    if (con?.error && !con.error.nkPlaytest) {
      const original = con.error.bind(con);
      const wrapped = (...args) => {
        add(args.map((a) => (a instanceof Error ? a.message : typeof a === 'string' ? a : (() => { try { return JSON.stringify(a); } catch { return String(a); } })())).join(' '));
        return original(...args);
      };
      wrapped.nkPlaytest = true;
      con.error = wrapped;
    }
    // Frames per second and the slowest frame while a test runs.
    const raf = this.win.requestAnimationFrame?.bind(this.win);
    if (raf) {
      const tick = (t) => {
        if (this.run) {
          const f = this.frames;
          if (f.last) f.slowest = Math.max(f.slowest, t - f.last);
          if (!f.since) f.since = t;
          f.count += 1;
          f.last = t;
        }
        raf(tick);
      };
      raf(tick);
    }
  }

  context() {
    const w = this.win;
    const { device, browser, userAgent } = describeDevice(w.navigator);
    const f = this.frames;
    const seconds = f.last && f.since ? (f.last - f.since) / 1000 : 0;
    let game = null;
    try {
      game = this.o.context?.() ?? null;
    } catch (e) {
      game = { error: String(e?.message ?? e) };
    }
    return {
      url: pageAddress(w.location),
      version: String(this.o.version ?? ''),
      kit: VERSION,
      device,
      browser,
      userAgent,
      window: `${w.innerWidth}x${w.innerHeight}`,
      screen: `${w.screen?.width ?? 0}x${w.screen?.height ?? 0}`,
      dpr: w.devicePixelRatio ?? 1,
      fullscreen: Boolean(this.doc.fullscreenElement ?? this.doc.webkitFullscreenElement),
      language: w.navigator?.language ?? '',
      startedAt: this.run?.startedAt ?? null,
      durationMs: this.run ? Date.now() - this.run.startedAt : null,
      errors: [...this.errors],
      game: { ...(game && typeof game === 'object' ? game : { value: game }), ...(seconds > 1 ? { fps: Math.round(f.count / seconds), slowestFrameMs: Math.round(f.slowest) } : {}) },
    };
  }

  /** A screenshot of the game, as a Blob of about 300 kB, or null. */
  async screenshot() {
    let source = null;
    try {
      source = (await this.o.screenshot?.()) ?? this.o.canvas?.() ?? null;
      if (!source) {
        const canvases = [...this.doc.querySelectorAll('canvas')].filter((c) => !this.root?.contains(c));
        source = canvases.sort((a, b) => b.width * b.height - a.width * a.height)[0] ?? null;
      }
      if (!source) return null;
      // A WebGL canvas keeps its picture only until the frame is shown: draw right after one.
      await new Promise((r) => (this.win.requestAnimationFrame ? this.win.requestAnimationFrame(() => r()) : r()));
      return await shrinkPicture(source, { doc: this.doc });
    } catch {
      return null;
    }
  }

  // ---- the box

  mount() {
    this.watchPage();
    addStyle(this.doc);
    this.root = this.doc.createElement('section');
    this.root.className = 'nkp';
    this.root.setAttribute('aria-label', 'Playtest');
    this.root.hidden = this.hidden;
    // Nothing the tester does in the box reaches the game.
    for (const type of STOPPED) this.root.addEventListener(type, (e) => e.stopPropagation());
    this.root.addEventListener('pointerdown', () => {
      const active = this.doc.activeElement;
      if (active && !this.root.contains(active) && active !== this.doc.body) this.returnTo = active;
    }, true);
    // Under the document element, so it shows in fullscreen too.
    this.doc.documentElement.append(this.root);
    this.folded = Boolean(read(this.storage, PLACE_KEY)?.folded) && !this.run;
    this.render();
    this.place(read(this.storage, PLACE_KEY));
    this.sender.flush().catch(() => {});
    this.win.addEventListener?.('online', () => this.sender.flush().catch(() => {}));
    if (read(this.session, PAIR_KEY)) this.pair(true).catch(() => {});
    if (this.tester?.open) this.watchOpenEnd();
    // A start address with &kor (owner Q29) opens its test with *Kör skriptet* ready: one
    // tap starts it, so a link alone never runs a test (B-200, owner Q52).
    if (this.kor) {
      this.kor = false;
      this.forgetKor();
      this.view = 'test';
      if (this.folded) this.fold(false);
      else this.render();
    }
    // A script whose *Kör* went to its start address runs once that page has loaded (F-121),
    // within a minute; an older mark is dropped (B-200).
    const mark = this.run?.autoRun;
    if (mark && (typeof mark !== 'object' || Date.now() - mark.at > AUTORUN_MS)) {
      delete this.run.autoRun;
      this.save();
    } else if (mark && this.canScript && this.scripted(this.item(this.run.id))) {
      const from = mark.from;
      delete this.run.autoRun;
      this.save();
      const go = () => this.win.setTimeout?.(() => this.runScript(from), 600);
      if (this.doc.readyState === 'complete') go();
      else this.win.addEventListener?.('load', go, { once: true });
    }
  }

  /** Takes &kor out of the address, so a reload does not run the script again. */
  forgetKor() {
    try {
      const url = new URL(this.win.location.href);
      url.searchParams.delete('kor');
      this.win.history?.replaceState(this.win.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    } catch {
      // keep the address as it is
    }
  }

  /** Open test ends at its time (B-133): ask again then; extended goes on, ended takes the panel away. */
  watchOpenEnd() {
    const ms = Math.max(1000, (this.tester.expires ?? 0) - Date.now() + 2000);
    this.win.clearTimeout?.(this.openTimer);
    this.openTimer = this.win.setTimeout?.(async () => {
      const again = await openSession({ win: this.win, admin: this.o.admin, fetch: this.o.fetch, fresh: true });
      if (again) {
        this.tester = again;
        this.watchOpenEnd();
        this.render();
      } else if (this.run) {
        // Something is being written: keep it on the screen, so it can be copied.
        this.notice = 'Öppet test är avslutat, så rapporten kan inte skickas. Texten finns kvar här om du vill kopiera den.';
        this.render();
      } else {
        this.root.remove();
        this.giveBack();
      }
    }, Math.min(ms, 2 ** 31 - 1));
  }

  /** Where the box is: kept per browser; at first on the left, a third down, away from the corners. */
  place(p) {
    const w = this.win.innerWidth || 800;
    const h = this.win.innerHeight || 600;
    const box = this.root.getBoundingClientRect?.() ?? { width: 300, height: 60 };
    const x = Math.min(Math.max(4, p?.x ?? 8), Math.max(4, w - (box.width || 300) - 4));
    const y = Math.min(Math.max(4, p?.y ?? Math.round(h * 0.3)), Math.max(4, h - 48));
    this.root.style.left = `${x}px`;
    this.root.style.top = `${y}px`;
    // Never past the window's bottom: the box scrolls instead, so its last buttons stay in reach.
    this.root.style.maxHeight = `min(78vh, 640px, ${Math.max(120, h - y - 8)}px)`;
    this.at = { x, y };
  }

  remember() {
    write(this.storage, PLACE_KEY, { ...this.at, folded: this.folded });
  }

  giveBack() {
    // The game gets the keyboard back (Critical: the canvas has focus).
    const target = this.returnTo ?? this.doc.querySelector('canvas[tabindex]');
    try {
      target?.focus?.({ preventScroll: true });
    } catch {
      // nothing to give back to
    }
  }

  el(tag, attrs = {}, ...children) {
    const e = this.doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'on') for (const [type, fn] of Object.entries(v)) e.addEventListener(type, fn);
      else if (v !== null && v !== undefined && v !== false) e.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) e.append(c);
    return e;
  }

  render() {
    const root = this.root;
    root.replaceChildren();
    // While a script runs the box is a narrow strip at the top, so the game stays in view (B-158).
    const strip = this.script?.state === 'running';
    root.classList.toggle('strip', strip);
    root.classList.toggle('folded', this.folded && !strip);
    if (strip) return this.renderStrip(root);
    if (this.folded) {
      // A round button with a flask (F-117): a tap opens the box, a drag moves it.
      const label = `Visa Playtest${this.run ? ` (test ${this.run.id} pågår)` : ''}${this.remotes ? ', fjärrkontroll ansluten' : ''}`;
      const fab = this.el('button', { type: 'button', class: 'fab', 'aria-label': label, title: label, on: { click: () => { if (!this.dragged) this.fold(false); } } },
        flaskIcon(this.doc),
        this.run ? this.el('span', { class: 'tag' }, this.run.id) : null,
        this.remotes ? this.el('span', { class: 'linked' }) : null);
      const bar = this.el('div', { class: 'bar' }, fab);
      this.drag(bar, true);
      root.append(bar);
      return;
    }
    const bar = this.el('div', { class: 'bar' },
      this.run ? this.el('span', { class: 'dot', title: 'Ett test pågår' }) : null,
      this.el('b', {}, `Playtest${this.folded && this.run ? ` · ${this.run.id}` : ''}${this.folded && this.remotes ? ' · fjärr' : ''}`),
      this.folded || this.tester?.open ? null : this.el('button', { type: 'button', class: 'small', title: 'Fjärrkontroll på en annan enhet', on: { click: () => this.showPair() } }, 'Fjärr'),
      this.el('button', { type: 'button', class: 'small', 'aria-label': this.folded ? 'Visa' : 'Fäll ihop', on: { click: () => this.fold(!this.folded) } }, this.folded ? '▸' : '–'));
    this.drag(bar);
    root.append(bar);
    if (this.folded) return;
    const body = this.el('div', { class: 'body' });
    root.append(body);
    if (this.view === 'pair') this.renderPair(body);
    else if (this.view === 'test' && this.run) this.renderTest(body);
    else this.renderList(body);
  }

  fold(folded) {
    this.folded = folded;
    this.render();
    this.place(this.at);
    this.remember();
    if (folded) this.giveBack();
  }

  drag(bar, onButtons = false) {
    let start = null;
    bar.addEventListener('pointerdown', (e) => {
      if (!onButtons && e.target.closest('button')) return;
      start = { px: e.clientX, py: e.clientY, ...this.at };
      this.dragged = false;
      // Captured only once it is a drag: a capture from the start would send a tap's click to the bar, not the button.
      if (!onButtons) bar.setPointerCapture?.(e.pointerId);
    });
    bar.addEventListener('pointermove', (e) => {
      if (!start) return;
      // A few pixels are still a tap (F-117: the folded button opens on a tap).
      if (!this.dragged && Math.abs(e.clientX - start.px) + Math.abs(e.clientY - start.py) > 6) {
        this.dragged = true;
        if (onButtons) bar.setPointerCapture?.(e.pointerId);
      }
      if (this.dragged) this.place({ x: start.x + e.clientX - start.px, y: start.y + e.clientY - start.py });
    });
    const end = () => {
      if (!start) return;
      start = null;
      this.remember();
    };
    bar.addEventListener('pointerup', end);
    bar.addEventListener('pointercancel', end);
  }

  renderList(body) {
    const until = this.tester?.open ? ` · till ${new Date(this.tester.expires).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '';
    const who = this.tester ? `${this.tester.label || 'Testare'} · ${this.tester.game}${until}` : 'Inte kontakt med adminsidan än; rapporter sparas och skickas senare.';
    body.append(this.el('p', { class: 'muted' }, who));
    if (this.tester?.open) {
      // Owner Q8: an optional name goes with the reports and recordings.
      const name = this.el('input', { type: 'text', maxlength: '40', autocomplete: 'nickname', placeholder: 'Ditt namn (frivilligt)', 'aria-label': 'Ditt namn (frivilligt)', value: read(this.session, NAME_KEY) ?? '' });
      name.addEventListener('input', () => write(this.session, NAME_KEY, name.value.trim() || null));
      body.append(name);
    }
    this.renderRecording(body);
    if (this.notice) body.append(this.el('p', { class: 'note', role: 'status' }, this.notice));
    if (this.lastScript && this.scripted(this.item(this.lastScript.id))) {
      body.append(this.el('button', { type: 'button', class: 'go', on: { click: () => this.again(this.lastScript.id) } }, `Kör ${this.lastScript.id} igen`));
    }
    if (!this.items.length) body.append(this.el('p', { class: 'muted' }, 'Spelet har inga tester i listan just nu.'));
    for (const item of this.items) {
      const done = this.reported.has(item.id);
      body.append(this.el('button', { type: 'button', class: `item${done ? ' done' : ''}`, on: { click: () => this.open(item.id) } },
        this.el('span', { class: 'id' }, `${item.id}${done ? ' · rapporterad' : ''}${this.scripted(item) ? ' · skript' : ''}${item.where ? ` · ${item.where}` : ''}`),
        this.el('span', {}, item.title ?? item.id)));
    }
    body.append(this.el('button', { type: 'button', on: { click: () => this.note() } }, 'Skriv en anteckning utan test'));
    if (this.tester?.open) return; // Open test: closing the tab is enough
    // Confirmed in the page, not with confirm(): Safari offers to suppress a page's dialogs (owner Q11).
    const stop = this.el('button', { type: 'button', class: 'quiet', on: { click: () => this.forget(stop) } }, 'Sluta testa på den här enheten');
    body.append(stop);
  }

  /** *Spela in* / *Sluta spela in* (F-120), when the game runs Playtest Recorder. */
  renderRecording(body) {
    if (!this.watchingRecorder) {
      this.watchingRecorder = true;
      this.win.addEventListener?.('nk-playtest-recorder', () => { if (!this.folded && this.view === 'list') this.render(); });
    }
    const rec = this.win.__nkRecorder;
    if (!rec || rec.closed) return;
    const row = this.el('div', { class: 'rec' },
      this.el('span', { class: 'muted' }, rec.recording ? '● Spelar in' : 'Spelar inte in'),
      rec.recording
        ? this.el('button', { type: 'button', class: 'small', on: { click: () => rec.stop() } }, 'Sluta spela in')
        : this.el('button', { type: 'button', class: 'small go', title: 'Tar med de senaste två minuterna', on: { click: () => rec.start() } }, 'Spela in'));
    body.append(row);
  }

  /**
   * Makes this browser forget the tester link (F-117, owner Q3): the box, Playtest
   * Remote and the Recorder stop here; other devices and the link itself are
   * untouched, and opening the link again starts over.
   */
  async forget(button) {
    if (button && !confirmTap(this.win, button, 'Tryck igen för att sluta testa här')) return;
    await this.sender.flush().catch(() => {}); // what waits to be sent goes first
    try {
      this.remote?.leave();
    } catch {
      // already gone
    }
    write(this.storage, TOKEN_KEY, null);
    write(this.session, RUN_KEY, null);
    write(this.session, PAIR_KEY, null);
    this.win.dispatchEvent?.(new this.win.CustomEvent('nk-playtest-forget'));
    this.root.remove();
    this.giveBack();
  }

  open(id) {
    if (!this.run || this.run.id !== id) {
      this.run = { id, startedAt: Date.now(), step: 0, answers: {}, text: '', result: null };
      this.frames = { count: 0, slowest: 0, last: 0, since: 0 };
      this.pictures = [];
      this.save();
    }
    this.view = 'test';
    this.notice = null;
    this.lastScript = null;
    this.render();
  }

  note() {
    this.items = this.items.some((i) => i.id === 'note') ? this.items : [...this.items, { id: 'note', title: 'Anteckning', steps: [], questions: ['Vad vill du berätta?'] }];
    this.open('note');
  }

  renderTest(body) {
    const item = this.item(this.run.id) ?? { id: this.run.id, title: this.run.id };
    body.append(this.el('div', {},
      this.el('div', { class: 'muted' }, `${item.id}${item.where ? ` · ${item.where}` : ''}`),
      this.el('strong', {}, item.title ?? item.id)));
    // A test with a script: the script does the steps; doing it by hand is folded away (owner Q34).
    let manual = body;
    if (this.scripted(item)) {
      this.renderScript(body);
      manual = this.el('details', { class: 'manual', ...(this.manualOpen ? { open: true } : {}), on: { toggle: (e) => { this.manualOpen = e.target.open; } } },
        this.el('summary', {}, 'Gör testet för hand'));
      body.append(manual);
    }
    if (Array.isArray(item.steps) && item.steps.length) {
      manual.append(this.el('ol', {}, item.steps.map((s, i) => this.el('li', { class: i === this.run.step ? 'now' : null }, String(s)))));
      if (this.run.step < item.steps.length - 1) {
        manual.append(this.el('button', { type: 'button', on: { click: () => { this.run.step += 1; this.save(); this.render(); this.remoteState(); } } }, 'Nästa steg'));
      }
    }
    const links = Array.isArray(item.links) ? item.links : [];
    if (links.length) {
      manual.append(this.el('div', { class: 'row' }, links.map(([text, href]) => this.el('button', {
        type: 'button', class: 'go', on: { click: () => this.go(href) },
      }, String(text)))));
    }
    questionsOf(item).forEach((q, i) => {
      const area = this.el('textarea', { rows: 2, on: { input: (e) => { this.run.answers[i] = e.target.value; this.save(); } } });
      area.value = this.run.answers[i] ?? '';
      manual.append(this.el('label', {}, q, area));
    });
    const extra = this.el('textarea', { rows: 2, on: { input: (e) => { this.run.text = e.target.value; this.save(); } } });
    extra.value = this.run.text ?? '';
    manual.append(this.el('label', {}, 'Övrigt (valfritt)', extra));
    manual.append(this.el('div', { class: 'row', role: 'group', 'aria-label': 'Resultat' }, ['worked', 'partly', 'failed'].map((r) => this.el('button', {
      type: 'button', 'aria-pressed': String(this.run.result === r), on: { click: () => { this.run.result = r; this.save(); this.render(); } },
    }, RESULT_TEXT[r]))));
    const thumbs = this.el('div', { class: 'thumbs' });
    for (const p of this.pictures) {
      const url = URL.createObjectURL(p);
      thumbs.append(this.el('img', { src: url, alt: 'Bild som skickas med' }));
    }
    const file = this.el('input', { type: 'file', accept: 'image/*', hidden: true, on: { change: (e) => this.addFile(e.target.files?.[0]) } });
    manual.append(this.el('div', { class: 'row' },
      this.el('button', { type: 'button', on: { click: () => this.takeShot() } }, 'Ta skärmbild'),
      this.el('button', { type: 'button', on: { click: () => file.click() } }, 'Lägg till bild')), file, thumbs);
    if (this.notice) manual.append(this.el('p', { class: 'warn', role: 'status' }, this.notice));
    manual.append(this.el('div', { class: 'row' },
      this.el('button', { type: 'button', class: 'go', on: { click: () => this.send() } }, 'Skicka'),
      this.el('button', { type: 'button', on: { click: () => this.restart() } }, 'Börja om'),
      this.el('button', { type: 'button', on: { click: () => this.cancel() } }, 'Avbryt')));
    body.append(this.el('button', { type: 'button', class: 'small', on: { click: () => { this.view = 'list'; this.notice = null; this.render(); } } }, 'Till listan (testet fortsätter)'));
  }

  go(href) {
    // The test keeps running after the page loads with its start address.
    this.save();
    this.win.location.assign(withTest(href, this.run.id, this.win.location.href));
  }

  async takeShot() {
    // The box is hidden while the picture is taken.
    this.root.hidden = true;
    const blob = await this.screenshot();
    this.root.hidden = this.hidden;
    if (blob) this.addPicture(blob);
    else {
      this.notice = 'Sidan har ingen bild att ta. Använd Lägg till bild.';
      this.render();
    }
    return blob;
  }

  async addFile(file) {
    if (!file) return;
    const blob = await shrinkPicture(file, { doc: this.doc }).catch(() => null);
    if (blob) this.addPicture(blob);
  }

  addPicture(blob) {
    if (this.pictures.length >= 4) this.pictures.shift();
    this.pictures.push(blob);
    this.notice = null;
    this.render();
  }

  restart() {
    const item = this.item(this.run.id);
    this.run = { id: this.run.id, startedAt: Date.now(), step: 0, answers: {}, text: '', result: null };
    this.frames = { count: 0, slowest: 0, last: 0, since: 0 };
    this.pictures = [];
    this.errors = [];
    this.save();
    const first = Array.isArray(item?.links) && item.links[0]?.[1];
    if (first) this.go(first);
    else this.render();
    this.remoteState();
  }

  async cancel() {
    if (!this.run) return;
    // A running script stops and reports itself as cancelled.
    if (this.script?.state === 'running') return void this.script.stop();
    await this.finish('cancelled');
  }

  async send() {
    if (!this.run.result) {
      this.notice = 'Välj Fungerade, Delvis eller Fungerade inte först.';
      this.render();
      return;
    }
    await this.finish(this.run.result);
  }

  /** Sends the running test with `result` and ends it. `extra` comes from Playtest Remote. */
  async finish(result, extra = {}) {
    const item = this.item(this.run.id) ?? { id: this.run.id };
    const questions = questionsOf(item);
    const answers = extra.answers ?? questions.map((q, i) => ({ q, a: this.run.answers[i] ?? '' }));
    const report = {
      testId: item.id === 'note' ? '' : item.id,
      title: item.title ?? '',
      result,
      answers,
      text: extra.text ?? this.run.text ?? '',
      via: extra.via ?? 'panel',
      images: extra.images ?? [],
      ...(extra.script ? { script: extra.script } : {}),
      context: this.context(),
      ...(this.tester?.open && read(this.session, NAME_KEY) ? { name: read(this.session, NAME_KEY) } : {}),
    };
    const outcome = await this.sender.send(report, this.pictures);
    if (outcome.sent && result !== 'cancelled' && report.testId) this.reported.add(report.testId);
    if (!outcome.sent && !outcome.queued) {
      // Refused: the text stays in the panel, so nothing written is lost (B-133).
      this.notice = outcome.error === 429 ? 'Fullt för i dag: Playtest tar inte emot fler rapporter i dag. Texten finns kvar här.'
        : outcome.error === 413 ? 'Rapporten är för stor. Korta texten eller ta bort en bild.'
          : this.tester?.open ? 'Öppet test är avslutat, så rapporten kunde inte skickas. Texten finns kvar här om du vill kopiera den.'
            : 'Rapporten kunde inte skickas. Testarlänken kan ha gått ut. Texten finns kvar här.';
      this.render();
      return outcome;
    }
    this.run = null;
    this.pictures = [];
    this.save();
    this.view = 'list';
    this.notice = outcome.sent ? (result === 'cancelled' ? 'Avbrutet och rapporterat.' : 'Skickat. Tack!')
      : 'Ingen kontakt just nu. Rapporten är sparad och skickas när det går.';
    this.render();
    this.giveBack();
    this.remoteState();
    return outcome;
  }

  // ---- scripted tests (F-121)

  /** True when the test has a script and this browser may run it (a tester link, owner Q28). */
  scripted(item) {
    return Boolean(this.canScript && item && typeof item.run === 'function');
  }

  /** The strip while a script runs: its step, its checks, Stoppa; its question with Ja / Nej (B-158). */
  renderStrip(root) {
    const run = this.script;
    const passed = run.checks.filter((c) => c.ok).length;
    const failed = run.checks.length - passed;
    root.append(this.el('div', { class: 'line', role: 'status', 'aria-label': 'Skriptet körs' },
      this.el('span', { class: 'dot' }),
      this.el('span', { class: 'now' }, `${run.item.id} · ${run.current || 'Skriptet körs'}`),
      run.checks.length ? this.el('span', { class: 'tally', title: 'Kontroller' }, `✓${passed}${failed ? ` ✗${failed}` : ''}`) : null,
      this.el('button', { type: 'button', on: { click: () => run.stop() } }, 'Stoppa')));
    if (this.pending?.kind === 'ask') {
      root.append(this.el('div', { class: 'line', role: 'group', 'aria-label': 'Svar' },
        this.el('span', { class: 'ask' }, this.pending.text),
        this.el('button', { type: 'button', class: 'go', on: { click: () => this.answer(true) } }, 'Ja'),
        this.el('button', { type: 'button', on: { click: () => this.answer(false) } }, 'Nej')));
    } else if (this.pending?.kind === 'tap') {
      // The browser needs a real tap for sound or fullscreen: the script's own step runs inside it.
      root.append(this.el('div', { class: 'line' }, this.el('button', { type: 'button', class: 'go', on: { click: () => this.tapped() } }, this.pending.text)));
    }
  }

  /** Kör igen (B-158): the same test's script once more; each run is reported on its own. */
  again(id, from = 'panel') {
    if (!this.scripted(this.item(id))) return;
    if (this.run?.id !== id) this.open(id);
    this.startScript(from);
  }

  renderScript(body) {
    const run = this.script;
    const box = this.el('div', { class: 'script', 'aria-label': 'Skript' });
    body.append(box);
    if (!run || run.state !== 'running') {
      box.append(this.el('button', { type: 'button', class: 'go', on: { click: () => this.startScript('panel') } }, 'Kör skriptet'),
        this.el('p', { class: 'muted' }, 'Skriptet gör stegen själv. Du tittar på spelet och svarar när det frågar. Resultatet skickas av sig självt.'));
      return;
    }
    box.append(this.el('div', {}, this.el('b', {}, 'Skriptet körs'), run.current ? ` · ${run.current}` : ''));
    if (run.checks.length) box.append(this.el('ul', {}, run.checks.slice(-6).map((c) => this.el('li', { class: c.ok ? 'ok' : 'bad' }, c.text))));
    if (this.pending?.kind === 'ask') {
      box.append(this.el('p', { class: 'ask', role: 'status' }, this.pending.text),
        this.el('div', { class: 'row', role: 'group', 'aria-label': 'Svar' },
          this.el('button', { type: 'button', class: 'go', on: { click: () => this.answer(true) } }, 'Ja'),
          this.el('button', { type: 'button', on: { click: () => this.answer(false) } }, 'Nej')));
    } else if (this.pending?.kind === 'tap') {
      // The browser needs a real tap for sound or fullscreen: the script's own step runs inside it.
      box.append(this.el('button', { type: 'button', class: 'go', on: { click: () => this.tapped() } }, this.pending.text));
    }
    box.append(this.el('button', { type: 'button', class: 'small', on: { click: () => run.stop() } }, 'Stoppa skriptet'));
  }

  /** *Kör* (from this panel or Playtest Remote): to the test's start address first when it has one. */
  startScript(from = 'panel') {
    const item = this.item(this.run?.id);
    if (!this.scripted(item) || this.script?.state === 'running') return;
    const first = Array.isArray(item.links) && item.links[0]?.[1];
    if (first) {
      this.run.autoRun = { from, at: Date.now() };
      this.go(first);
      return;
    }
    this.runScript(from);
  }

  async runScript(from = 'panel') {
    const item = this.item(this.run?.id);
    if (!this.scripted(item) || this.script?.state === 'running') return;
    this.view = 'test';
    this.notice = null;
    this.lastScript = null;
    const tries = read(this.session, ATTEMPT_KEY) ?? {};
    const attempt = (Number(tries[item.id]) || 0) + 1;
    write(this.session, ATTEMPT_KEY, { ...tries, [item.id]: attempt });
    this.frames = { count: 0, slowest: 0, last: 0, since: 0 };
    this.errors = [];
    const run = new ScriptRun({
      item, win: this.win, doc: this.doc, outside: this.root,
      ui: {
        update: () => {
          this.render();
          this.remoteState();
        },
        ask: (text, r) => this.wait('ask', text, r),
        tap: (text, fn, r) => this.wait('tap', text, r, fn),
        shot: () => this.scriptShot(),
      },
    });
    run.attempt = attempt;
    this.script = run;
    this.render();
    this.remoteState();
    await run.go();
    this.pending = null;
    if (!this.pictures.length && run.state !== 'stopped') await this.scriptShot();
    const outcome = await this.finish(run.result, {
      answers: run.asks.map((a) => ({ q: a.q, a: a.a === null ? '' : a.a ? 'Ja' : 'Nej' })),
      text: `${attempt > 1 ? `Försök ${attempt}: ` : ''}${run.summary()}`,
      via: from === 'remote' ? 'remote' : 'panel',
      script: { ...run.toReport(from), attempt },
    });
    this.script = null;
    if (this.folded) this.folded = false; // the outcome and Kör igen show in the box
    if (outcome?.sent || outcome?.queued) {
      this.notice = `${outcome.sent ? 'Skickat' : 'Sparat, skickas när det går'}${attempt > 1 ? ` (försök ${attempt})` : ''}: ${run.summary()}`;
      this.lastScript = { id: item.id };
    }
    this.render();
    this.remote?.send({ t: 'script', done: true, id: item.id, attempt, result: run.result, summary: run.summary(), ok: Boolean(outcome?.sent), queued: Boolean(outcome?.queued) });
    this.remoteState();
  }

  /** The script waits for the tester: Ja / Nej (here or on the remote), or a tap on this device. */
  wait(kind, text, run, fn = null) {
    return new Promise((resolve, reject) => {
      const stop = () => {
        this.pending = null;
        reject(new ScriptStopped());
      };
      run.signal.addEventListener('abort', stop, { once: true });
      this.pending = {
        kind, text, fn,
        resolve: (v) => {
          run.signal.removeEventListener('abort', stop);
          this.pending = null;
          resolve(v);
        },
        reject: (e) => {
          run.signal.removeEventListener('abort', stop);
          this.pending = null;
          reject(e);
        },
      };
      this.render();
      this.remoteState();
    });
  }

  answer(yes) {
    if (this.pending?.kind === 'ask') this.pending.resolve(Boolean(yes));
  }

  tapped() {
    const p = this.pending;
    if (p?.kind !== 'tap') return;
    try {
      p.fn?.(); // inside the tap, so the browser allows sound and fullscreen
      p.resolve();
    } catch (e) {
      p.reject(e);
    }
  }

  /** A screenshot for the running script, without the box in it. */
  async scriptShot() {
    this.root.hidden = true;
    const blob = await this.screenshot();
    this.root.hidden = this.hidden;
    if (blob) {
      if (this.pictures.length >= 4) this.pictures.shift();
      this.pictures.push(blob);
    }
    return blob;
  }

  // ---- Playtest Remote: the same panel on another device

  showPair() {
    this.view = this.view === 'pair' ? (this.run ? 'test' : 'list') : 'pair';
    this.render();
    if (this.view === 'pair' && !this.remote) this.pair().catch(() => { this.pairError = 'Kunde inte öppna fjärrkontrollen.'; this.render(); });
  }

  renderPair(body) {
    if (this.pairError) body.append(this.el('p', { class: 'warn' }, this.pairError));
    if (!this.remote?.code) {
      body.append(this.el('p', { class: 'muted' }, 'Öppnar en fjärrkontroll …'));
      return;
    }
    const link = this.remoteLink();
    const qr = this.el('div', { class: 'qr' });
    if (this.qrSvg) qr.innerHTML = this.qrSvg(link, { title: 'QR-kod till fjärrkontrollen' }); // plain SVG made from the link
    const copy = this.el('button', { type: 'button', on: { click: async () => {
      try {
        await this.win.navigator.clipboard.writeText(link);
        copy.textContent = 'Kopierad';
      } catch {
        copy.textContent = link;
      }
    } } }, 'Kopiera länken');
    body.append(
      this.el('p', { class: 'muted' }, 'Skanna koden med mobilen eller paddan, eller skriv in koden på fjärrkontrollens sida på en dator.'),
      qr,
      this.el('div', { class: 'code' }, this.remote.code),
      this.el('p', { class: 'muted' }, `${this.o.admin}/remote/`),
      copy,
      this.el('p', { class: 'muted' }, this.remotes ? `${this.remotes} fjärrkontroll${this.remotes > 1 ? 'er' : ''} ansluten` : 'Ingen fjärrkontroll ansluten än.'),
      this.el('button', { type: 'button', class: 'small', on: { click: () => this.unpair() } }, 'Stäng fjärrkontrollen'),
    );
  }

  remoteLink() {
    return `${this.o.admin}/remote/#code=${this.remote.code}`;
  }

  /** Opens (or, after a reload, joins again) the pairing room; this page is its host. */
  async pair(again = false) {
    const saved = read(this.session, PAIR_KEY);
    const opts = { basePath: '/playtest/rooms', name: 'Spelet', window: this.win, document: this.doc, slot: 'playtest' };
    const [{ NetworkRoom }, { qrSvg }] = await Promise.all([loadRoom(), loadShare()]);
    this.qrSvg = qrSvg;
    let room;
    if (again && saved?.code && saved?.ownerKey) {
      room = await NetworkRoom.join(this.o.admin, { ...opts, code: saved.code, ownerKey: saved.ownerKey }).catch(() => null);
      if (!room) {
        write(this.session, PAIR_KEY, null);
        return;
      }
    } else {
      room = await NetworkRoom.create(this.o.admin, { ...opts, adminPass: this.o.token });
    }
    this.remote = room;
    // The remote may send its own pictures with a key that only does that, for a few hours (B-094).
    this.uploadKey = null;
    this.o.fetch(`${this.o.admin}/playtest/v1/upload-key`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: this.o.token }) })
      .then((res) => (res.ok ? res.json() : null))
      .then((made) => {
        this.uploadKey = made?.key ?? null;
        this.remoteState();
      })
      .catch(() => {});
    write(this.session, PAIR_KEY, { code: room.code, ownerKey: room.ownerKey ?? saved?.ownerKey });
    const count = () => {
      const before = this.remotes ?? 0;
      this.remotes = room.players.filter((p) => p.role === 'remote' && p.status === 'online').length;
      if (this.remotes !== before && this.view === 'pair') this.render();
      if (this.remotes > before) {
        this.remoteState(); // a remote came: it gets the list
        if (!before && !this.folded) this.fold(true); // the game screen keeps only a small tab
      }
    };
    room.on('room', count);
    room.on('welcome', count);
    room.on('message', ({ data }) => this.fromRemote(data).catch(() => {}));
    room.on('closed', () => { this.remote = null; write(this.session, PAIR_KEY, null); this.render(); });
    this.render();
    this.remoteState();
  }

  unpair() {
    try {
      this.remote?.command?.('close');
      this.remote?.disconnect?.();
    } catch {
      // already gone
    }
    this.remote = null;
    write(this.session, PAIR_KEY, null);
    this.view = this.run ? 'test' : 'list';
    this.render();
  }

  /** What the remotes need to show: the list, what is running, who the tester is. */
  remoteState() {
    if (!this.remote) return;
    this.remote.send({
      t: 'state',
      game: this.tester?.game ?? null,
      tester: this.tester?.label ?? null,
      upload: this.uploadKey ?? null, // a short-lived key for the remote's own pictures (B-094); never the tester link
      admin: this.o.admin,
      items: this.items.filter((i) => i.id !== 'note').map((i) => ({
        id: i.id, title: i.title ?? i.id, where: i.where ?? '', steps: (i.steps ?? []).map(String),
        links: (i.links ?? []).map(([t]) => String(t)), questions: questionsOf(i), script: this.scripted(i),
      })),
      reported: [...this.reported],
      run: this.run ? { id: this.run.id, startedAt: this.run.startedAt, step: this.run.step, script: this.script?.toRemote() ?? null } : null,
      page: { title: this.doc.title, device: describeDevice(this.win.navigator).device },
    });
  }

  async fromRemote(data) {
    if (!data || typeof data !== 'object') return;
    if (data.t === 'hello') this.remoteState();
    else if (data.t === 'start' && this.item(data.id)) {
      this.open(data.id);
      const link = this.item(data.id).links?.[Number(data.link) || 0]?.[1];
      this.remoteState();
      if (link && data.go !== false) this.go(link);
    } else if (data.t === 'step' && this.run) {
      this.run.step = Math.max(0, Number(data.step) || 0);
      this.save();
      this.render();
      this.remoteState();
    } else if (data.t === 'restart' && this.run) this.restart();
    // Playtest Remote starts the script here, answers it and stops it (owner Q27).
    else if (data.t === 'run' && this.item(data.id)) this.again(data.id, 'remote');
    else if (data.t === 'answer') this.answer(Boolean(data.yes));
    else if (data.t === 'stop') this.script?.stop();
    else if (data.t === 'shot') {
      const blob = await this.takeShot();
      if (!blob) this.remote?.send({ t: 'shot', ok: false });
      else {
        // The picture stays here and goes with the report; the remote gets a small copy to see.
        const thumb = await shrinkPicture(blob, { doc: this.doc, target: 12 * 1024 }).then(blobToDataUrl).catch(() => null);
        this.remote?.send({ t: 'shot', ok: true, thumb, count: this.pictures.length });
      }
    } else if (data.t === 'send' && this.run && data.report) {
      const r = data.report;
      const result = ['worked', 'partly', 'failed', 'cancelled'].includes(r.result) ? r.result : 'note';
      const outcome = await this.finish(result, {
        answers: Array.isArray(r.answers) ? r.answers : undefined,
        text: typeof r.text === 'string' ? r.text : '',
        images: Array.isArray(r.images) ? r.images : [],
        via: 'remote',
      });
      this.remote?.send({ t: 'sent', ok: Boolean(outcome.sent), queued: Boolean(outcome.queued) });
    }
  }
}
