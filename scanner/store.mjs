// Untrick customer mode: stored sites, scans, the findings register and its history.
// Used by server.mjs (scheduled scans) and admin.mjs (Anton's command line).
// Nothing personal is stored here: sites, rules, results, dates and evidence paths only.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, accessSync, constants, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

export const TZ = 'Europe/Stockholm';

// What an automatic result means for the register, per rule.
// "problem" and "check" open a finding with this default severity; null means the result counts as a pass.
// Severities are proposals: change one with `admin.mjs set <site> <rule> severity <High|Medium|Low|Observation>`.
export const RULES = {
  'UT-01': { title: 'Withdrawal function easy to find', sv: 'Ångerfunktionen är lätt att hitta', problem: 'High', check: null },
  'UT-10': { title: 'Cookie banner: reject as easy as accept', sv: 'Kakbanner: lika lätt att neka som att godkänna', problem: 'High', check: 'Medium' },
  'UT-12': { title: 'Automatic WCAG 2.1 AA errors (serious or critical)', sv: 'Automatiska WCAG 2.1 AA-fel (allvarliga)', problem: 'Medium', check: 'Low' },
  'UT-13': { title: 'Accessibility statement published', sv: 'Tillgänglighetsredogörelse publicerad', problem: 'Medium', check: 'Low' },
  'UT-14': { title: 'Generic environmental claims', sv: 'Generella miljöpåståenden', problem: 'Medium', check: 'Observation' },
  'UT-17': { title: 'Organisation number shown', sv: 'Organisationsnummer visas', problem: 'Low', check: 'Low' },
  'UT-03': { title: 'Reduced price based on the lowest price in the last 30 days', sv: 'Rabatt räknad från lägsta priset senaste 30 dagarna', problem: 'High', check: 'Medium' },
  'UT-19': { title: 'Product safety details on product pages (GPSR)', sv: 'Produktsäkerhetsuppgifter på produktsidor (GPSR)', problem: 'Medium', check: 'Observation' },
  'UT-20': { title: 'Chatbot says it is an AI', sv: 'Chattboten talar om att den är en AI', problem: 'Medium', check: 'Observation' },
  'UT-21': { title: 'No tracking before cookie consent', sv: 'Ingen spårning innan samtycke', problem: 'High', check: 'Low' },
  'UT-22': { title: 'Terms up to date (no link to the closed ODR platform)', sv: 'Aktuella villkor (ingen länk till den nedlagda ODR-plattformen)', problem: 'Low', check: 'Low' }
};
export const OPEN = ['New', 'Open', 'Reopened'];
export const STATUSES = ['New', 'Open', 'Fixed', 'Reopened', 'Accepted risk'];
export const SEVERITIES = ['High', 'Medium', 'Low', 'Observation'];
export const SITE_STATUSES = ['Onboarding', 'Active', 'Paused', 'Ended'];
export const AUTO_WHERE = 'Front page';
export const PROSPECT_STATUSES = ['New', 'Contacted', 'Follow-up 1', 'Follow-up 2', 'Bounced', 'Replied', 'Meeting', 'Pilot', 'Customer', 'No thanks', 'Do not contact', 'Skip'];
export const LEAD_STATUSES = ['New', 'Verifying', 'Not eligible', 'Scanning', 'Results sent', 'Call booked', 'Customer', 'Declined', 'Test', 'Answered'];

export function dataDir() {
  const dir = process.env.DATA_DIR || '/data';
  try {
    accessSync(dir, constants.W_OK);
    return dir;
  } catch (e) {
    return null; // customer mode off: no writable data folder
  }
}

export const day = (iso) => (iso ? new Intl.DateTimeFormat('sv-SE', { timeZone: TZ }).format(new Date(iso)) : '');

// Minutes Stockholm is ahead of UTC at a given moment (60 in winter, 120 in summer).
function stockholmOffset(d) {
  const off = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, timeZoneName: 'longOffset' }).formatToParts(d)
    .find((p) => p.type === 'timeZoneName').value.match(/([+-])(\d\d):(\d\d)/);
  return off ? (off[1] === '-' ? -1 : 1) * (Number(off[2]) * 60 + Number(off[3])) : 0;
}

// An ISO time as Stockholm date and time, e.g. "2026-12-10 19:10".
export const when = (iso) => (iso ? new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso)) : '');

// The deadline a lead is working towards now: the results (24 hours from the request) while it is open,
// then the addendum (24 hours from the test order number) until it is marked sent. Null when nothing is due.
export function leadDeadline(l) {
  if (l.addendum_due && !l.addendum_sent) return { label: 'Addendum', at: l.addendum_due };
  if (l.kind === 'check' && l.due && ['New', 'Verifying', 'Scanning'].includes(l.status)) return { label: 'Results', at: l.due };
  return null;
}

// The score areas of the Untrick checklist (Score section). DFA items are readiness only and not scored.
export const AREAS = [
  ['Withdrawal', ['UT-01', 'UT-02']],
  ['Prices', ['UT-03', 'UT-05', 'UT-23', 'UT-24']],
  ['Checkout and pressure', ['UT-04', 'UT-06', 'UT-07', 'UT-08', 'UT-09', 'UT-18', 'UT-25']],
  ['Cookies and tracking', ['UT-10', 'UT-21']],
  ['Accessibility', ['UT-12', 'UT-13']],
  ['Green claims', ['UT-14', 'UT-15', 'UT-16']],
  ['Product information and AI', ['UT-19', 'UT-20']],
  ['Terms and company details', ['UT-11', 'UT-17', 'UT-22']]
];
export const RESULTS = ['Pass', 'Fail', 'Observation', 'Not checked', 'Not applicable', 'Readiness'];

// Where a free-check finding goes in the register when the shop becomes a customer. Rules the scheduled scans
// check in the same way go to the same place, so a later scan can confirm the fix (or the problem) by itself.
// The rest go under "Free check" and are closed by hand after a manual check.
export const FREE_CHECK_PLACES = { 'UT-10': AUTO_WHERE, 'UT-13': AUTO_WHERE, 'UT-21': AUTO_WHERE, 'UT-19': 'Product pages', 'UT-22': 'Terms pages' };

// What a study counts per shop, from the automatic front-page checks only (the same checks as the instant check).
// measure(check) -> true (counted), false (not counted) or null (could not be measured for this shop).
// "sv" is a draft sentence for "X av N ..." on the study page; it is reviewed before anything is published.
export const STUDY_MEASURES = [
  { rule: 'UT-01', what: 'No link to withdraw from a purchase on the front page', sv: 'visar ingen länk för att ångra ett köp på startsidan',
    measure: (c) => (c ? !c.detail || !c.detail.link : null) },
  { rule: 'UT-10', what: 'Cookie banner: accept on the first screen, no reject', sv: 'har en cookieruta där första skärmen har en knapp för att godkänna men ingen för att neka',
    measure: (c) => (c && c.result !== 'unknown' ? c.result === 'problem' : null) },
  { rule: 'UT-21', what: 'Tracking starts before any cookie choice', sv: 'startar spårning innan besökaren har gjort något val om cookies',
    measure: (c) => (c ? c.result === 'problem' : null) },
  { rule: 'UT-12', what: 'At least one serious or critical WCAG 2.1 AA error on the front page (automatic test)', sv: 'har minst ett allvarligt tillgänglighetsfel på startsidan enligt ett automatiskt test',
    measure: (c) => (c && c.result !== 'unknown' ? c.result === 'problem' : null) },
  { rule: 'UT-13', what: 'No link to accessibility information on the front page', sv: 'länkar inte till någon tillgänglighetsinformation från startsidan',
    measure: (c) => (c ? c.result === 'problem' : null) },
  { rule: 'UT-14', what: 'Generic environmental words on the front page', sv: 'använder allmänna miljöord som "hållbar" eller "miljövänlig" på startsidan',
    measure: (c) => (c ? c.result === 'check' : null) },
  { rule: 'UT-17', what: 'No organisation number on the front page', sv: 'visar inget organisationsnummer på startsidan',
    measure: (c) => (c ? c.result === 'check' : null) },
  { rule: 'UT-20', what: 'A chat widget on the front page', sv: 'har en chatt på startsidan', measure: (c) => !!c },
  { rule: 'UT-22', what: 'Link to the closed EU ODR platform on the front page', sv: 'länkar fortfarande till EU:s nedlagda plattform för tvistlösning (ODR)', measure: (c) => !!c }
];

// The shop's value for each measure, from a finished scan's checks.
export function studyValues(checks) {
  const list = Array.isArray(checks) ? checks : [];
  return Object.fromEntries(STUDY_MEASURES.map((m) => {
    const c = list.find((x) => x.rule === m.rule);
    return [m.rule, m.measure(c)];
  }));
}

// A table as text: tab-separated (copied from a spreadsheet) or a CSV file with commas or semicolons
// (Excel with Swedish settings uses semicolons). A cell with line breaks, separators or quotes comes in quotes.
export function parseDelimited(text, delimiter = null) {
  const s = String(text || '').replace(/^\uFEFF/, '');
  const d = delimiter || detectDelimiter(s);
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === d) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
export const parseTsv = (text) => parseDelimited(text, '\t');

// The separator of the first line that has one, counted outside quotes: tab, then semicolon or comma.
export function detectDelimiter(text) {
  for (const line of String(text || '').split(/\r?\n/).slice(0, 20)) {
    const outside = line.replace(/"[^"]*"/g, '');
    if (outside.includes('\t')) return '\t';
    const semi = (outside.match(/;/g) || []).length, comma = (outside.match(/,/g) || []).length;
    if (semi || comma) return semi > comma ? ';' : ',';
  }
  return '\t';
}

// The tracker's Findings rows, pasted or as a CSV file: Scan ID, Rule ID, Result, Severity, What we saw, Fix, Screenshot.
// The header row and blank rows are skipped. With rows from several scans, scanId says which one to keep.
export function parseFindings(text, scanId = '') {
  const found = new Map();
  const scans = new Set();
  let skipped = 0, defaulted = 0;
  for (const raw of parseDelimited(text)) {
    const cells = raw.map((c) => c.trim());
    const i = cells.findIndex((c) => /^(UT|DFA)-\d{2}$/i.test(c));
    if (i < 0) { if (cells.some(Boolean) && !cells.some((c) => /^rule( id)?$/i.test(c))) skipped++; continue; }
    const result = RESULTS.find((r) => r.toLowerCase() === (cells[i + 1] || '').toLowerCase());
    if (!result) { skipped++; continue; }
    const scan = i > 0 ? cells[i - 1] : '';
    if (scanId && scan && scan !== scanId) continue;
    if (scan) scans.add(scan);
    let severity = '';
    if (result === 'Fail') {
      severity = SEVERITIES.slice(0, 3).find((x) => x.toLowerCase() === (cells[i + 2] || '').toLowerCase()) || '';
      if (!severity) { severity = 'Medium'; defaulted++; }
    }
    const rule = cells[i].toUpperCase();
    found.set(rule, { rule, result, severity, saw: (cells[i + 3] || '').slice(0, 1500), fix: (cells[i + 4] || '').slice(0, 1000), evidence: (cells[i + 5] || '').slice(0, 300) });
  }
  if (!scanId && scans.size > 1) throw new Error(`The rows come from ${scans.size} scans (${[...scans].join(', ')}). Enter the scan ID to import one of them.`);
  // UT rules first, then the DFA readiness items, each in number order.
  const findings = [...found.values()].sort((a, b) => (a.rule.startsWith('DFA') - b.rule.startsWith('DFA')) || a.rule.localeCompare(b.rule, 'en', { numeric: true }));
  return { scanId: scanId || [...scans][0] || '', findings, skipped, defaulted };
}

// The score as the checklist says: Pass 1, Observation 0.5, Fail 0; Not checked and Not applicable left out;
// an area with a High finding scores at most 40; overall = the average of the areas with a counted check.
export function scoreFindings(findings) {
  const by = new Map((findings || []).map((f) => [f.rule, f]));
  const areas = AREAS.map(([name, rules]) => {
    const counted = rules.map((r) => by.get(r)).filter((f) => f && ['Pass', 'Fail', 'Observation'].includes(f.result));
    if (!counted.length) return { name, rules, counted: [], score: null };
    let score = Math.round(100 * counted.reduce((a, f) => a + (f.result === 'Pass' ? 1 : f.result === 'Observation' ? 0.5 : 0), 0) / counted.length);
    if (counted.some((f) => f.result === 'Fail' && f.severity === 'High')) score = Math.min(score, 40);
    return { name, rules, counted: counted.map((f) => f.rule), score };
  });
  const scored = areas.filter((a) => a.score !== null);
  const fails = (findings || []).filter((f) => f.result === 'Fail');
  const n = (result) => (findings || []).filter((f) => f.result === result).length;
  return {
    overall: scored.length ? Math.round(scored.reduce((a, x) => a + x.score, 0) / scored.length) : null,
    areas,
    counts: { High: fails.filter((f) => f.severity === 'High').length, Medium: fails.filter((f) => f.severity === 'Medium').length, Low: fails.filter((f) => f.severity === 'Low').length,
      Passed: n('Pass'), Observations: n('Observation'), 'Not checked': n('Not checked'), 'Not applicable': n('Not applicable') },
    failed: fails.map((f) => f.rule)
  };
}

// "2026-12-09T19:10" or "2026-12-09 19:10" in Stockholm time -> ISO string in UTC. Anything else -> null.
export function stockholmToIso(local) {
  const m = String(local || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::\d{2})?$/);
  if (!m) return null;
  const guess = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  return new Date(guess - stockholmOffset(new Date(guess)) * 60000).toISOString();
}
export const localHour = (d = new Date()) =>
  Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false }).format(d)) % 24;
export const siteIdFor = (host) => host.toLowerCase().replace(/^www\./, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Describe a check's result in one plain line for the register's "What we saw" column.
export function describe(check) {
  const d = check.detail || {};
  switch (check.rule) {
    case 'UT-01': return d.link ? `Link found: "${d.link}". Content not checked automatically.` : 'No withdrawal link on the front page. It may be elsewhere or behind a login: check by hand.';
    case 'UT-10': return d.noBanner ? 'No cookie banner, and none needed: no tracking or tracking cookies before a choice.' : d.accept && d.reject ? `Accept "${d.accept}" and reject "${d.reject}" both on the first screen.` : d.accept ? `Accept "${d.accept}" on the first screen, no reject button there.` : 'No cookie banner buttons found.';
    case 'UT-12': return d.serious == null ? 'Accessibility test did not run.' : `${d.serious} serious or critical WCAG errors on the front page` + (d.top && d.top.length ? ` (most: ${d.top.map((t) => `${t.id} ×${t.nodes}`).join(', ')}).` : '.');
    case 'UT-13': return d.link ? `Link found: "${d.link}".` : 'No link to an accessibility statement on the front page.';
    case 'UT-14': return d.words && d.words.length ? `Words seen: ${d.words.join(', ')}. Check that each claim is specific and proven.` : 'No generic environmental words seen.';
    case 'UT-17': return check.result === 'ok' ? 'Organisation number shown.' : 'No organisation number found on the front page.';
    case 'UT-19': return d.missing && d.missing.length ? `Of ${d.checked} product pages, ${d.missing.length} show neither manufacturer contact details nor a product safety section: ${d.missing.slice(0, 3).join(', ')}. Confirm by hand.` : `All ${d.checked} sampled product pages show manufacturer details or a product safety section.`;
    case 'UT-20': return `Chat widget found (${(d.vendors || []).join(', ')}). Check that it tells visitors they are talking to an AI.`;
    case 'UT-21': return check.result === 'ok' ? 'No tracking started before a cookie choice.' : check.result === 'check' ? 'Only Google measurement without cookies (Consent Mode) before a choice.' : `Started before any cookie choice: ${[...(d.trackers || []), ...(d.cookies || []).map((c) => 'cookie ' + c)].join(', ')}.`;
    case 'UT-22': return `Link to the EU ODR platform (closed 20 July 2025) on ${d.where || 'the site'}: "${d.link}". Remove it.`;
    default: return '';
  }
}

export function openStore(dir) {
  mkdirSync(path.join(dir, 'evidence'), { recursive: true });
  const db = new DatabaseSync(path.join(dir, 'untrick.sqlite'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS sites (
      id TEXT PRIMARY KEY, url TEXT NOT NULL, company TEXT NOT NULL DEFAULT '', plan TEXT NOT NULL DEFAULT 'Monitoring',
      status TEXT NOT NULL DEFAULT 'Onboarding', every_days INTEGER NOT NULL DEFAULT 7, created TEXT NOT NULL,
      last_scan TEXT, next_scan TEXT, scan_requested INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS scans (
      id TEXT PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id), started TEXT NOT NULL, finished TEXT,
      kind TEXT NOT NULL, status TEXT NOT NULL, reason TEXT, url TEXT, final_host TEXT, http_status INTEGER, score INTEGER,
      checks TEXT, evidence TEXT, evidence_sha256 TEXT
    );
    CREATE TABLE IF NOT EXISTS findings (
      site_id TEXT NOT NULL REFERENCES sites(id), rule TEXT NOT NULL, place TEXT NOT NULL, status TEXT NOT NULL, severity TEXT NOT NULL,
      latest TEXT NOT NULL DEFAULT '', first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, fixed_on TEXT, evidence TEXT, source TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '', PRIMARY KEY (site_id, rule, place)
    );
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, site_id TEXT NOT NULL, rule TEXT, place TEXT, at TEXT NOT NULL,
      from_status TEXT, to_status TEXT NOT NULL, scan_id TEXT, source TEXT NOT NULL, note TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS pages (
      site_id TEXT NOT NULL, url TEXT NOT NULL, kind TEXT NOT NULL, hash TEXT NOT NULL, text TEXT NOT NULL,
      first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, changed_at TEXT, PRIMARY KEY (site_id, url)
    );
    CREATE TABLE IF NOT EXISTS products (
      site_id TEXT NOT NULL, url TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', currency TEXT NOT NULL DEFAULT '',
      first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, PRIMARY KEY (site_id, url)
    );
    CREATE TABLE IF NOT EXISTS prices (
      site_id TEXT NOT NULL, url TEXT NOT NULL, day TEXT NOT NULL, price REAL NOT NULL, was REAL, evidence TEXT,
      PRIMARY KEY (site_id, url, day)
    );
    CREATE TABLE IF NOT EXISTS leads (
      id TEXT PRIMARY KEY, received TEXT NOT NULL, kind TEXT NOT NULL, website TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
      language TEXT NOT NULL DEFAULT '', checkout INTEGER NOT NULL DEFAULT 0, testorder INTEGER NOT NULL DEFAULT 0,
      topic TEXT NOT NULL DEFAULT '', message TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'New', due TEXT,
      results_link TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', site_id TEXT, updated TEXT
    );
    CREATE TABLE IF NOT EXISTS prospects (
      id TEXT PRIMARY KEY, added TEXT NOT NULL, host TEXT NOT NULL UNIQUE, website TEXT NOT NULL, company TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'New', score INTEGER, checks TEXT, scanned TEXT, scan_error TEXT,
      subject TEXT NOT NULL DEFAULT '', draft TEXT NOT NULL DEFAULT '', contacted TEXT, next_followup TEXT, updated TEXT
    );
    CREATE INDEX IF NOT EXISTS scans_site ON scans(site_id, started);
    CREATE INDEX IF NOT EXISTS events_site ON events(site_id, at);
    CREATE TABLE IF NOT EXISTS studies (id TEXT PRIMARY KEY, name TEXT NOT NULL, created TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS study_sites (
      study_id TEXT NOT NULL, host TEXT NOT NULL, url TEXT NOT NULL, company TEXT NOT NULL DEFAULT '', added TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Queued', scanned TEXT, reason TEXT, final_host TEXT, http_status INTEGER, score INTEGER,
      checks TEXT, evidence TEXT, evidence_sha256 TEXT, PRIMARY KEY (study_id, host)
    );
  `);
  const columns = {
    sites: ['campaign_until TEXT', 'last_prices TEXT', "markets TEXT NOT NULL DEFAULT 'SE'", "markets_source TEXT NOT NULL DEFAULT 'auto'"],
    leads: ['prospect_id TEXT', "test_order TEXT NOT NULL DEFAULT ''", 'test_order_at TEXT', 'addendum_due TEXT', 'addendum_sent TEXT',
      "scan_id TEXT NOT NULL DEFAULT ''", 'findings TEXT', 'results_sent TEXT'],
    prospects: ['lead_id TEXT']
  };
  for (const [table, cols] of Object.entries(columns)) {
    for (const col of cols) {
      try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${col}`); } catch (e) { /* already there */ }
    }
  }
  // Addresses that bounced, space-separated, so a bounced address is never used again for that shop
  try { db.exec("ALTER TABLE prospects ADD COLUMN bounced TEXT NOT NULL DEFAULT ''"); } catch (e) { /* already there */ }
  const q = (sql) => db.prepare(sql);

  function site(id) {
    return q('SELECT * FROM sites WHERE id = ?').get(id) || null;
  }

  // The register rule. outcome: 'fail' | 'pass' | 'unknown'. Unknown never changes a status.
  function apply({ siteId, rule, place, outcome, severity, latest, evidence, source, scanId, at }) {
    const row = q('SELECT * FROM findings WHERE site_id = ? AND rule = ? AND place = ?').get(siteId, rule, place);
    const event = (from, to, note = '') =>
      q('INSERT INTO events (site_id, rule, place, at, from_status, to_status, scan_id, source, note) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(siteId, rule, place, at, from, to, scanId || null, source, note);
    if (outcome === 'unknown') return row ? row.status : null;
    if (outcome === 'fail') {
      if (!row) {
        q(`INSERT INTO findings (site_id, rule, place, status, severity, latest, first_seen, last_seen, evidence, source)
           VALUES (?,?,?,?,?,?,?,?,?,?)`).run(siteId, rule, place, 'New', severity, latest, at, at, evidence || null, source);
        event(null, 'New');
        return 'New';
      }
      let next = row.status;
      if (row.status === 'New' || row.status === 'Reopened') next = 'Open';
      if (row.status === 'Fixed') next = 'Reopened';
      q('UPDATE findings SET status = ?, latest = ?, last_seen = ?, evidence = COALESCE(?, evidence), source = ?, fixed_on = CASE WHEN ? = \'Reopened\' THEN NULL ELSE fixed_on END WHERE site_id = ? AND rule = ? AND place = ?')
        .run(next, latest, at, evidence || null, source, next, siteId, rule, place);
      if (next !== row.status) event(row.status, next);
      return next;
    }
    // pass
    if (!row || row.status === 'Fixed') return row ? row.status : null;
    q('UPDATE findings SET status = \'Fixed\', fixed_on = ?, latest = ?, last_seen = ?, evidence = COALESCE(?, evidence), source = ? WHERE site_id = ? AND rule = ? AND place = ?')
      .run(at, latest, at, evidence || null, source, siteId, rule, place);
    event(row.status, 'Fixed');
    return 'Fixed';
  }

  return {
    db,
    site,
    sites: () => q('SELECT * FROM sites ORDER BY id').all(),

    addSite({ id, url, company = '', plan = 'Monitoring', status = 'Onboarding', everyDays = 7, notes = '' }) {
      const now = new Date().toISOString();
      q(`INSERT INTO sites (id, url, company, plan, status, every_days, created, notes, scan_requested) VALUES (?,?,?,?,?,?,?,?,1)`)
        .run(id, url, company, plan, status, everyDays, now, notes);
      return site(id);
    },

    setSite(id, field, value) {
      const allowed = { url: 'url', company: 'company', plan: 'plan', status: 'status', every: 'every_days', notes: 'notes', markets: 'markets' };
      if (!allowed[field]) throw new Error(`unknown field ${field}`);
      if (field === 'status' && !SITE_STATUSES.includes(value)) throw new Error(`status must be one of ${SITE_STATUSES.join(', ')}`);
      if (field === 'markets' && String(value).trim().toLowerCase() === 'auto') {
        q("UPDATE sites SET markets_source = 'auto' WHERE id = ?").run(id);
        return site(id);
      }
      q(`UPDATE sites SET ${allowed[field]} = ? WHERE id = ?`).run(field === 'every' ? Number(value) : field === 'markets' ? value.toUpperCase().replace(/[^A-Z,]/g, '') : value, id);
      // Markets set by hand are kept; 'auto' hands them back to detection.
      if (field === 'markets') q('UPDATE sites SET markets_source = ? WHERE id = ?').run(value.toLowerCase() === 'auto' ? 'auto' : 'manual', id);
      return site(id);
    },

    requestScan: (id) => q('UPDATE sites SET scan_requested = 1 WHERE id = ?').run(id),

    // Sites to scan now: asked for explicitly, or active and due inside the night window.
    dueSites(now, inWindow) {
      return q(`SELECT * FROM sites WHERE status != 'Ended' AND (scan_requested = 1 OR (status = 'Active' AND ? AND (next_scan IS NULL OR next_scan <= ?)))`)
        .all(inWindow ? 1 : 0, now.toISOString());
    },

    // Store a finished automatic scan and update the register.
    recordScan({ scanId, siteId, started, result, evidence, sha256, salesSeason = false, dataDir = null }) {
      const at = new Date().toISOString();
      const s = site(siteId);
      db.exec('BEGIN');
      try {
        q(`INSERT INTO scans (id, site_id, started, finished, kind, status, reason, url, final_host, http_status, score, checks, evidence, evidence_sha256)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(scanId, siteId, started, at, 'scheduled', result.status, result.reason || null, s.url,
          result.finalHost || null, result.httpStatus || null, result.score ?? null, JSON.stringify(result.checks || []), evidence || null, sha256 || null);
        const changes = [];
        if (result.status === 'done') {
          for (const c of result.checks) {
            const r = RULES[c.rule];
            if (!r) continue;
            const severity = c.result === 'unknown' ? null : r[c.result === 'ok' ? 'none' : c.result] || null;
            const outcome = c.result === 'unknown' ? 'unknown' : severity ? 'fail' : 'pass';
            const status = apply({ siteId, rule: c.rule, place: AUTO_WHERE, outcome, severity, latest: describe(c), evidence, source: 'Scheduled scan', scanId, at });
            changes.push({ rule: c.rule, result: c.result, status });
          }
          // UT-22 on the front page: a pass when no ODR link is seen there now
          if (!result.checks.some((c) => c.rule === 'UT-22')) {
            apply({ siteId, rule: 'UT-22', place: AUTO_WHERE, outcome: 'pass', latest: 'No ODR link on the front page.', evidence, source: 'Scheduled scan', scanId, at });
          }
          let campaign = false;
          if (result.deep) campaign = this.recordDeep({ siteId, scanId, at, deep: result.deep, evidence, dataDir, apply });
          const until = campaign ? new Date(Date.now() + 7 * 86400000).toISOString() : s.campaign_until;
          const intense = salesSeason || (until && until > at);
          const next = new Date(Date.now() + (intense ? 1 : s.every_days) * 86400000).toISOString();
          q('UPDATE sites SET last_scan = ?, next_scan = ?, scan_requested = 0, failures = 0, campaign_until = ? WHERE id = ?').run(at, next, until || null, siteId);
        } else {
          // Try again tomorrow; after three failures in a row the site is flagged in alerts.
          const next = new Date(Date.now() + 86400000).toISOString();
          q('UPDATE sites SET next_scan = ?, scan_requested = 0, failures = failures + 1 WHERE id = ?').run(next, siteId);
          q('INSERT INTO events (site_id, at, to_status, scan_id, source, note) VALUES (?,?,?,?,?,?)')
            .run(siteId, at, 'Scan failed', scanId, 'Scheduled scan', result.reason || '');
        }
        db.exec('COMMIT');
        return changes;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },

    // Product pages, terms pages and campaign signals from a scheduled scan. Returns true when a campaign is running.
    recordDeep({ siteId, scanId, at, deep, evidence, dataDir, apply: applyFn }) {
      const s = site(siteId);
      // UT-19 product safety details, one finding for the sampled product pages
      if (deep.products.length) {
        const missing = deep.products.filter((p) => !(p.gpsr.label && p.gpsr.contact) && !p.gpsr.section).map((p) => new URL(p.url).pathname.slice(0, 60));
        const c = { rule: 'UT-19', result: missing.length ? 'check' : 'ok', detail: { checked: deep.products.length, missing } };
        applyFn({ siteId, rule: 'UT-19', place: 'Product pages', outcome: missing.length ? 'fail' : 'pass', severity: RULES['UT-19'].check, latest: describe(c), evidence, source: 'Scheduled scan', scanId, at });
      }
      for (const p of deep.products) {
        q(`INSERT INTO products (site_id, url, name, currency, first_seen, last_seen) VALUES (?,?,?,?,?,?)
           ON CONFLICT(site_id, url) DO UPDATE SET name = excluded.name, currency = excluded.currency, last_seen = excluded.last_seen`)
          .run(siteId, p.url, p.name || '', p.currency || '', at, at);
        if (p.price) this.recordPrice({ siteId, url: p.url, day: day(at), price: p.price, was: p.was, evidence });
      }
      // Keep the 30 most recently seen products per site
      q(`DELETE FROM products WHERE site_id = ? AND url NOT IN (SELECT url FROM products WHERE site_id = ? ORDER BY last_seen DESC LIMIT 30)`).run(siteId, siteId);

      // Terms pages: snapshot, change log and UT-22
      let odr = null;
      for (const t of deep.terms) {
        const hash = createHash('sha256').update(t.text).digest('hex');
        const old = q('SELECT * FROM pages WHERE site_id = ? AND url = ?').get(siteId, t.url);
        if (!old) {
          q('INSERT INTO pages (site_id, url, kind, hash, text, first_seen, last_seen) VALUES (?,?,?,?,?,?,?)').run(siteId, t.url, t.kind, hash, t.text, at, at);
        } else if (old.hash !== hash) {
          const before = new Set(old.text.split('\n').map((l) => l.trim()).filter(Boolean));
          const after = new Set(t.text.split('\n').map((l) => l.trim()).filter(Boolean));
          const added = [...after].filter((l) => !before.has(l)).length;
          const removed = [...before].filter((l) => !after.has(l)).length;
          q('UPDATE pages SET hash = ?, text = ?, last_seen = ?, changed_at = ?, kind = ? WHERE site_id = ? AND url = ?').run(hash, t.text, at, at, t.kind, siteId, t.url);
          q('INSERT INTO events (site_id, rule, place, at, to_status, scan_id, source, note) VALUES (?,?,?,?,?,?,?,?)')
            .run(siteId, null, t.url, at, 'Terms changed', scanId, 'Scheduled scan', `${t.kind}: ${added} lines added, ${removed} removed`);
        } else {
          q('UPDATE pages SET last_seen = ? WHERE site_id = ? AND url = ?').run(at, siteId, t.url);
        }
        if (evidence && dataDir) writeFileSync(path.join(dataDir, evidence, `terms-${t.kind}.txt`), `${t.url}\n${at}\n\n${t.text}`);
        if (t.odr && !odr) odr = t;
      }
      if (deep.terms.length) {
        const c = { rule: 'UT-22', result: odr ? 'check' : 'ok', detail: { link: 'ODR', where: odr ? `the ${odr.kind} page` : '' } };
        applyFn({ siteId, rule: 'UT-22', place: 'Terms pages', outcome: odr ? 'fail' : 'pass', severity: RULES['UT-22'].check,
          latest: odr ? describe(c) : 'No ODR link in the terms pages.', evidence, source: 'Scheduled scan', scanId, at });
      }

      // Markets: detected from the site unless Anton has set them by hand
      if (deep.markets && deep.markets.length && s.markets_source !== 'manual' && deep.markets.join(',') !== s.markets) {
        q('UPDATE sites SET markets = ? WHERE id = ?').run(deep.markets.join(','), siteId);
        q('INSERT INTO events (site_id, at, to_status, scan_id, source, note) VALUES (?,?,?,?,?,?)')
          .run(siteId, at, 'Markets detected', scanId, 'Scheduled scan', `${s.markets} -> ${deep.markets.join(',')}`);
      }

      // Campaign: log the start once, so it shows in alerts
      const running = s.campaign_until && s.campaign_until > at;
      if (deep.campaign && deep.campaign.active && !running) {
        q('INSERT INTO events (site_id, at, to_status, scan_id, source, note) VALUES (?,?,?,?,?,?)')
          .run(siteId, at, 'Campaign detected', scanId, 'Scheduled scan', `daily scans for 7 days (${deep.campaign.words.join(', ') || deep.campaign.struck + ' reduced prices'})`);
      }
      return !!(deep.campaign && deep.campaign.active);
    },

    recordPrice({ siteId, url, day: d, price, was, evidence }) {
      q(`INSERT INTO prices (site_id, url, day, price, was, evidence) VALUES (?,?,?,?,?,?)
         ON CONFLICT(site_id, url, day) DO UPDATE SET price = excluded.price, was = excluded.was, evidence = COALESCE(excluded.evidence, evidence)`)
        .run(siteId, url, d, price, was || null, evidence || null);
    },

    trackedProducts: (siteId) => q('SELECT url FROM products WHERE site_id = ? ORDER BY last_seen DESC LIMIT 20').all(siteId).map((r) => r.url),
    priceDueSites: (today) => q(`SELECT * FROM sites WHERE status = 'Active' AND (last_prices IS NULL OR last_prices < ?)`).all(today),

    // Daily price round. UT-03 per product: a reduced price must not use a reference price above the
    // lowest price we recorded in the 30 days before. Needs at least 20 days of our own history.
    recordPriceRound({ siteId, results, at, evidenceDir }) {
      const today = day(at);
      const from = day(new Date(Date.parse(at) - 30 * 86400000).toISOString());
      const out = [];
      db.exec('BEGIN');
      try {
        for (const p of results) {
          this.recordPrice({ siteId, url: p.url, day: today, price: p.price, was: p.was, evidence: p.evidence });
          if (!p.was) continue;
          const hist = q('SELECT day, price FROM prices WHERE site_id = ? AND url = ? AND day >= ? AND day < ? ORDER BY price, day').all(siteId, p.url, from, today);
          if (hist.length < 20) continue; // not enough of our own history yet
          const low = hist[0];
          const place = 'Product ' + new URL(p.url).pathname.slice(0, 70);
          const fail = p.was > low.price * 1.01;
          const status = apply({ siteId, rule: 'UT-03', place, outcome: fail ? 'fail' : 'pass', severity: RULES['UT-03'].problem,
            latest: fail ? `Shown as reduced from ${p.was} to ${p.price}, but we recorded ${low.price} on ${low.day}, within the 30 days before.` : `Reference price ${p.was} is not above the lowest price we recorded in the last 30 days (${low.price}).`,
            evidence: p.evidence || evidenceDir, source: 'Price history', at });
          out.push({ url: p.url, status });
        }
        q('UPDATE sites SET last_prices = ? WHERE id = ?').run(today, siteId);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
      return out;
    },

    pagesFor: (siteId) => q('SELECT url, kind, first_seen, last_seen, changed_at FROM pages WHERE site_id = ? ORDER BY kind').all(siteId),
    priceHistory: (siteId, url) => q('SELECT url, day, price, was FROM prices WHERE site_id = ? AND (? IS NULL OR url = ?) ORDER BY url, day').all(siteId, url || null, url || null),

    // ---- Leads: free-check requests and contact messages from the website (via the Forminit webhook) ----
    addLead(l) {
      const due = l.kind === 'check' ? new Date(Date.parse(l.received) + 24 * 3600000).toISOString() : null;
      const r = q(`INSERT OR IGNORE INTO leads (id, received, kind, website, email, language, checkout, testorder, topic, message, due, updated)
                   VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(l.id, l.received, l.kind, l.website || '', l.email || '', l.language || '',
        l.checkout ? 1 : 0, l.testorder ? 1 : 0, l.topic || '', (l.message || '').slice(0, 2000), due, l.received);
      return r.changes > 0;
    },
    lead: (id) => q('SELECT * FROM leads WHERE id = ?').get(id) || null,
    recentLead: (email, website, since) => q('SELECT id FROM leads WHERE email = ? AND website = ? AND received >= ?').get(email, website, since) || null,
    leads: (limit = 500) => q('SELECT * FROM leads ORDER BY received DESC LIMIT ?').all(limit),
    setLead(id, fields) {
      const allowed = ['status', 'results_link', 'notes', 'site_id', 'checkout', 'testorder'];
      for (const [k, v] of Object.entries(fields)) {
        if (!allowed.includes(k)) continue;
        if (k === 'status' && !LEAD_STATUSES.includes(v)) throw new Error('unknown status');
        q(`UPDATE leads SET ${k} = ?, updated = ? WHERE id = ?`).run(String(v).slice(0, 2000), new Date().toISOString(), id);
      }
      // The first time a lead is marked Results sent, remember when.
      if (fields.status === 'Results sent') q('UPDATE leads SET results_sent = COALESCE(results_sent, ?) WHERE id = ?').run(new Date().toISOString(), id);
    },
    // The free check's findings, as imported from the tracker. Replaces what was saved before.
    setLeadFindings(id, { scanId = '', findings = [] }) {
      if (!this.lead(id)) throw new Error('no such lead');
      q('UPDATE leads SET scan_id = ?, findings = ?, updated = ? WHERE id = ?').run(String(scanId).slice(0, 40), JSON.stringify(findings), new Date().toISOString(), id);
    },
    leadFindings(id) {
      const l = this.lead(id);
      try { return l && l.findings ? JSON.parse(l.findings) : []; } catch (e) { return []; }
    },
    // The shop sent its test order number: the withdrawal check (UT-02) is due as an addendum within 24 hours.
    setTestOrder(id, number, at = null) {
      if (!this.lead(id)) throw new Error('no such lead');
      const n = String(number || '').trim().slice(0, 80);
      if (!n) throw new Error('order number missing');
      const got = at || new Date().toISOString();
      q('UPDATE leads SET test_order = ?, test_order_at = ?, addendum_due = ?, addendum_sent = NULL, updated = ? WHERE id = ?')
        .run(n, got, new Date(Date.parse(got) + 24 * 3600000).toISOString(), new Date().toISOString(), id);
    },
    markAddendumSent(id) {
      if (!this.lead(id)) throw new Error('no such lead');
      const now = new Date().toISOString();
      q('UPDATE leads SET addendum_sent = ?, updated = ? WHERE id = ?').run(now, now, id);
    },
    // Leads with something due: open requests and addenda not yet sent, the nearest deadline first.
    leadsToDo() {
      return q(`SELECT * FROM leads WHERE status IN ('New', 'Verifying', 'Scanning') OR (addendum_due IS NOT NULL AND addendum_sent IS NULL)`).all()
        .sort((a, b) => ((leadDeadline(a) || {}).at || a.received).localeCompare((leadDeadline(b) || {}).at || b.received));
    },
    // Personal data is kept at most 12 months (privacy policy): older leads lose their email address and message.
    pruneLeads() {
      const cutoff = new Date(Date.now() - 365 * 86400000).toISOString();
      return q(`UPDATE leads SET email = '', message = '' WHERE received < ? AND (email != '' OR message != '')`).run(cutoff).changes;
    },

    // ---- Prospects: shops we may email (Sweden, business addresses found on their own sites) ----
    addProspect({ website, company = '', email = '', name = '', source = '', notes = '' }) {
      const url = new URL(/^https?:/i.test(website) ? website : 'https://' + website);
      const host = url.hostname.toLowerCase().replace(/^www\./, '');
      if (q('SELECT 1 FROM prospects WHERE host = ?').get(host)) return { added: false, reason: 'already a prospect' };
      if (q('SELECT 1 FROM sites WHERE id = ?').get(siteIdFor(host))) return { added: false, reason: 'already a customer' };
      if (q("SELECT 1 FROM leads WHERE website LIKE ?").get('%' + host + '%')) return { added: false, reason: 'already a lead' };
      const now = new Date().toISOString();
      const id = 'p-' + host.replace(/[^a-z0-9]+/g, '-');
      q(`INSERT INTO prospects (id, added, host, website, company, email, name, source, notes, updated) VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .run(id, now, host, url.origin + url.pathname, company.slice(0, 120), email.slice(0, 200), name.slice(0, 120), source.slice(0, 200), notes.slice(0, 1000), now);
      return { added: true, id };
    },
    // ---- Studies: a list of shops checked once each with the automatic front-page checks (e.g. the top-100 study) ----
    addStudy({ id, name }) {
      const sid = String(id || '').trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '');
      if (!sid) throw new Error('study id missing');
      if (this.study(sid)) throw new Error(`study ${sid} already exists`);
      q('INSERT INTO studies (id, name, created) VALUES (?,?,?)').run(sid, String(name || sid).slice(0, 120), new Date().toISOString());
      return sid;
    },
    study: (id) => q('SELECT * FROM studies WHERE id = ?').get(id) || null,
    studies: () => q(`SELECT s.*, (SELECT COUNT(*) FROM study_sites x WHERE x.study_id = s.id) AS total,
        (SELECT COUNT(*) FROM study_sites x WHERE x.study_id = s.id AND x.status = 'Done') AS done,
        (SELECT COUNT(*) FROM study_sites x WHERE x.study_id = s.id AND x.status = 'Failed') AS failed
      FROM studies s ORDER BY s.created DESC`).all(),
    // Lines like "elgiganten.se", "https://www.cdon.se/" or "cdon.se, CDON AB" (a comma, semicolon or tab before the company).
    addStudySites(studyId, text) {
      if (!this.study(studyId)) throw new Error('no such study');
      const now = new Date().toISOString();
      const added = [], skipped = [];
      for (const raw of String(text || '').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const [site, ...rest] = line.split(/\s*[,;\t]\s*/);
        let url;
        try { url = new URL(/^https?:/i.test(site) ? site : 'https://' + site); } catch (e) { skipped.push(`${line} (not a web address)`); continue; }
        if (!/\./.test(url.hostname)) { skipped.push(`${line} (not a web address)`); continue; }
        const host = url.hostname.toLowerCase().replace(/^www\./, '');
        const r = q('INSERT OR IGNORE INTO study_sites (study_id, host, url, company, added) VALUES (?,?,?,?,?)')
          .run(studyId, host, url.origin + url.pathname, rest.join(' ').slice(0, 120), now);
        if (r.changes) added.push(host); else skipped.push(`${host} (already in the study)`);
      }
      return { added, skipped };
    },
    studySites: (studyId) => q('SELECT * FROM study_sites WHERE study_id = ? ORDER BY host').all(studyId),
    nextStudySite: () => q("SELECT study_id, host FROM study_sites WHERE status = 'Queued' ORDER BY added, host LIMIT 1").get() || null,
    studySite: (studyId, host) => q('SELECT * FROM study_sites WHERE study_id = ? AND host = ?').get(studyId, host) || null,
    recordStudyScan(studyId, host, result, evidence = null, sha = null) {
      q(`UPDATE study_sites SET status = ?, scanned = ?, reason = ?, final_host = ?, http_status = ?, score = ?, checks = ?, evidence = ?, evidence_sha256 = ?
         WHERE study_id = ? AND host = ?`).run(result.status === 'done' ? 'Done' : 'Failed', new Date().toISOString(), result.reason || null,
        result.finalHost || null, result.httpStatus || null, result.score ?? null, JSON.stringify(result.checks || []), evidence, sha, studyId, host);
    },
    retryStudy(studyId, host = null) {
      return q(`UPDATE study_sites SET status = 'Queued' WHERE study_id = ? AND status = 'Failed' AND (? IS NULL OR host = ?)`).run(studyId, host, host).changes;
    },
    removeStudySite: (studyId, host) => q('DELETE FROM study_sites WHERE study_id = ? AND host = ?').run(studyId, host).changes,
    // Per measure: how many shops it counts, out of how many it could be measured on, and which shops.
    studyResults(studyId) {
      const done = this.studySites(studyId).filter((x) => x.status === 'Done').map((x) => ({ ...x, values: studyValues(JSON.parse(x.checks || '[]')) }));
      return {
        done: done.length,
        measures: STUDY_MEASURES.map((m) => {
          const measured = done.filter((x) => x.values[m.rule] !== null);
          const hits = measured.filter((x) => x.values[m.rule] === true);
          return { rule: m.rule, what: m.what, sv: m.sv, count: hits.length, of: measured.length, hosts: hits.map((x) => x.host) };
        }),
        shops: done
      };
    },
    prospect: (id) => q('SELECT * FROM prospects WHERE id = ?').get(id) || null,
    prospects: () => q(`SELECT * FROM prospects ORDER BY CASE status WHEN 'New' THEN 0 WHEN 'Replied' THEN 1 WHEN 'Meeting' THEN 2 ELSE 3 END, added DESC`).all(),
    unscannedProspects: () => q(`SELECT id FROM prospects WHERE scanned IS NULL AND status = 'New' ORDER BY added LIMIT 50`).all().map((r) => r.id),
    recordProspectScan(id, result, draft) {
      const now = new Date().toISOString();
      q(`UPDATE prospects SET scanned = ?, score = ?, checks = ?, scan_error = ?, subject = ?, draft = ?,
         status = CASE WHEN status = 'New' AND ? = 1 THEN 'Skip' ELSE status END, updated = ? WHERE id = ?`)
        .run(now, result.score ?? null, JSON.stringify(result.checks || []), result.status === 'done' ? null : result.reason || 'failed',
          draft ? draft.subject : '', draft ? draft.body : '', result.status === 'done' && !draft ? 1 : 0, now, id);
    },
    // Moving a prospect along sets the next follow-up date: 7 days after the first mail, 7 after the first reminder.
    // Bounced: the address goes on the bounced list and is cleared, follow-ups stop. A new address that has not
    // bounced puts the prospect back to New, so the first email can be sent again.
    setProspect(id, fields) {
      const now = new Date();
      const p = this.prospect(id);
      if (!p) throw new Error('no such prospect');
      const set = (k, v) => q(`UPDATE prospects SET ${k} = ?, updated = ? WHERE id = ?`).run(v, now.toISOString(), id);
      const bounced = p.bounced ? p.bounced.split(' ') : [];
      if (fields.email !== undefined) {
        const email = String(fields.email).trim().toLowerCase();
        if (email && bounced.includes(email)) throw new Error(`${email} has already bounced`);
        if (email !== p.email.toLowerCase() && email && p.status === 'Bounced' && fields.status === undefined) fields.status = 'New';
        fields.email = String(fields.email).trim();
      }
      for (const k of ['company', 'email', 'name', 'notes', 'subject', 'draft', 'source']) if (fields[k] !== undefined) set(k, String(fields[k]).slice(0, 4000));
      if (fields.status !== undefined && fields.status !== p.status) {
        if (!PROSPECT_STATUSES.includes(fields.status)) throw new Error('unknown status');
        set('status', fields.status);
        if (fields.status === 'Bounced') {
          const email = (fields.email !== undefined ? fields.email : p.email).trim().toLowerCase();
          if (email && !bounced.includes(email)) set('bounced', [...bounced, email].join(' '));
          set('email', '');
        }
        const in7 = new Date(now.getTime() + 7 * 86400000).toISOString();
        if (fields.status === 'Contacted') { set('contacted', now.toISOString()); set('next_followup', in7); }
        else if (fields.status === 'Follow-up 1') set('next_followup', in7);
        else set('next_followup', null);
      }
    },
    bouncedProspects: () => q(`SELECT * FROM prospects WHERE status = 'Bounced' ORDER BY updated`).all(),
    followupsDue: () => q(`SELECT * FROM prospects WHERE next_followup IS NOT NULL AND next_followup <= ? ORDER BY next_followup`).all(new Date().toISOString()),

    // A prospect replied and wants the full free check: it becomes a lead like a website request,
    // with the 24-hour deadline counted from the reply. Returns the lead id (the existing one if already started).
    startCheckFromProspect(id, { checkout = false, testorder = false, language = 'sv', received = null } = {}) {
      const p = this.prospect(id);
      if (!p) throw new Error('no such prospect');
      if (p.lead_id && this.lead(p.lead_id)) return p.lead_id;
      const at = received || new Date().toISOString();
      const base = `out-${p.host.replace(/[^a-z0-9]+/g, '-')}-${day(at).replace(/-/g, '')}`;
      let leadId = base;
      for (let n = 2; this.lead(leadId); n++) leadId = `${base}-${n}`;
      this.addLead({ id: leadId, received: at, kind: 'check', website: p.website, email: p.email, language: language === 'en' ? 'en' : 'sv', checkout, testorder });
      q('UPDATE leads SET prospect_id = ? WHERE id = ?').run(p.id, leadId);
      q('UPDATE prospects SET lead_id = ? WHERE id = ?').run(leadId, p.id);
      if (['New', 'Contacted', 'Follow-up 1', 'Follow-up 2', 'Bounced'].includes(p.status)) this.setProspect(p.id, { status: 'Replied' });
      return leadId;
    },

    // A result Anton or the agent recorded by hand (checkout, terms, product pages and so on).
    recordManual({ siteId, rule, place, result, severity, latest, evidence, source = 'Manual scan', at = null }) {
      if (!site(siteId)) throw new Error(`no site ${siteId}`);
      const outcome = { pass: 'pass', fail: 'fail', observation: 'fail', unknown: 'unknown' }[result];
      if (!outcome) throw new Error('result must be pass, fail, observation or unknown');
      if (outcome === 'fail' && !SEVERITIES.includes(severity || (result === 'observation' ? 'Observation' : ''))) throw new Error(`severity must be one of ${SEVERITIES.join(', ')}`);
      return apply({ siteId, rule, place, outcome, severity: severity || 'Observation', latest: latest || '', evidence, source, at: at || new Date().toISOString() });
    },

    // A free-check lead becomes a customer: the site is added (Onboarding, baseline scan within a minute) and the
    // free check's failures and observations go into the register, so the monthly results start from them.
    leadToCustomer(leadId, { company = '' } = {}) {
      const l = this.lead(leadId);
      if (!l || !l.website) throw new Error('no such lead');
      if (l.site_id) return { siteId: l.site_id, carried: 0, already: true };
      const url = /^https?:/i.test(l.website) ? l.website : 'https://' + l.website;
      const id = siteIdFor(new URL(url).hostname);
      const p = l.prospect_id ? this.prospect(l.prospect_id) : null;
      if (!site(id)) this.addSite({ id, url, company: company || (p && p.company) || '' });
      let carried = 0;
      for (const f of this.leadFindings(l.id)) {
        if (!['Fail', 'Observation'].includes(f.result) || !/^UT-\d\d$/.test(f.rule)) continue;
        const status = this.recordManual({ siteId: id, rule: f.rule, place: FREE_CHECK_PLACES[f.rule] || 'Free check',
          result: f.result === 'Fail' ? 'fail' : 'observation', severity: f.result === 'Fail' ? f.severity || 'Medium' : 'Observation',
          latest: f.saw, evidence: l.results_link || (l.scan_id ? `Free check ${l.scan_id}` : null), source: 'Free check', at: l.results_sent || l.received });
        if (status) carried++;
      }
      this.setLead(l.id, { status: 'Customer', site_id: id });
      if (p && p.status !== 'Customer') this.setProspect(p.id, { status: 'Customer' });
      return { siteId: id, carried, already: false };
    },

    setFinding({ siteId, rule, place, field, value }) {
      const row = q('SELECT * FROM findings WHERE site_id = ? AND rule = ? AND place = ?').get(siteId, rule, place);
      if (!row) throw new Error('no such finding');
      const at = new Date().toISOString();
      if (field === 'status') {
        if (!STATUSES.includes(value)) throw new Error(`status must be one of ${STATUSES.join(', ')}`);
        q('UPDATE findings SET status = ?, fixed_on = CASE WHEN ? = \'Fixed\' THEN ? ELSE fixed_on END WHERE site_id = ? AND rule = ? AND place = ?')
          .run(value, value, at, siteId, rule, place);
        q('INSERT INTO events (site_id, rule, place, at, from_status, to_status, source) VALUES (?,?,?,?,?,?,?)')
          .run(siteId, rule, place, at, row.status, value, 'Manual change');
      } else if (field === 'severity') {
        if (!SEVERITIES.includes(value)) throw new Error(`severity must be one of ${SEVERITIES.join(', ')}`);
        q('UPDATE findings SET severity = ? WHERE site_id = ? AND rule = ? AND place = ?').run(value, siteId, rule, place);
      } else if (field === 'notes') {
        q('UPDATE findings SET notes = ? WHERE site_id = ? AND rule = ? AND place = ?').run(value, siteId, rule, place);
      } else throw new Error('field must be status, severity or notes');
    },

    register: (siteId) => q(`SELECT * FROM findings WHERE (? IS NULL OR site_id = ?)
      ORDER BY site_id, CASE status WHEN 'Reopened' THEN 0 WHEN 'New' THEN 1 WHEN 'Open' THEN 2 WHEN 'Accepted risk' THEN 3 ELSE 4 END,
      CASE severity WHEN 'High' THEN 0 WHEN 'Medium' THEN 1 WHEN 'Low' THEN 2 ELSE 3 END, rule`).all(siteId || null, siteId || null),

    scansFor: (siteId, from, to) => q('SELECT * FROM scans WHERE site_id = ? AND started >= ? AND started < ? ORDER BY started').all(siteId, from, to),
    lastScans: (siteId, n) => q('SELECT * FROM scans WHERE site_id = ? ORDER BY started DESC LIMIT ?').all(siteId, n),
    eventsFor: (siteId, from, to) => q('SELECT * FROM events WHERE (? IS NULL OR site_id = ?) AND at >= ? AND at < ? ORDER BY at').all(siteId || null, siteId || null, from, to)
  };
}
