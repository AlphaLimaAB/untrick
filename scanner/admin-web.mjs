// Untrick admin page. Reachable only inside Anton's tailnet (tailscale serve), never through Funnel.
// Server-rendered HTML, no JavaScript needed. Every POST carries a per-process token against
// cross-site requests, and every request must come through Tailscale (Tailscale-User-Login header).
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { day, when, leadDeadline, parseFindings, scoreFindings, STUDY_MEASURES, studyValues, RULES, OPEN, STATUSES, SEVERITIES, SITE_STATUSES, LEAD_STATUSES, PROSPECT_STATUSES, siteIdFor, stockholmToIso } from './store.mjs';
import { findingLines, followUp } from './prospect-mail.mjs';
import { monthlySummary } from './summary.mjs';

const TOKEN = randomBytes(24).toString('hex');
const h = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const sel = (name, options, value) => `<select name="${name}">${options.map((o) => `<option${o === value ? ' selected' : ''}>${h(o)}</option>`).join('')}</select>`;
const form = (action, inner, cls = 'inline', enctype = '') => `<form method="post" action="${h(action)}" class="${cls}"${enctype ? ` enctype="${enctype}"` : ''}><input type="hidden" name="t" value="${TOKEN}">${inner}</form>`;
const badge = (s) => `<span class="b b-${h(String(s).toLowerCase().replace(/[^a-z]+/g, '-'))}">${h(s)}</span>`;
const ago = (iso) => (iso ? `${day(iso)}` : '');
// Evidence is a folder or file of a scheduled scan, a link (for example the results doc) or a plain note.
const evidenceLink = (e) => {
  if (!e) return '';
  if (/^https?:\/\//i.test(e)) return ` <a href="${h(e)}" target="_blank" rel="noreferrer">evidence</a>`;
  const p = e.replace(/^\/+/, '');
  if (/^evidence\//.test(p)) return ` <a href="/${h(p)}${/\.(jpg|png|txt)$/.test(p) ? '' : '/'}">evidence</a>`;
  return ` <span class="muted">(${h(e)})</span>`;
};

const CSS = `
*{box-sizing:border-box}body{margin:0;font:15px/1.45 system-ui,-apple-system,Segoe UI,sans-serif;color:#111;background:#fafaf7}
header{display:flex;gap:18px;align-items:center;padding:12px 20px;background:#111;color:#fff;flex-wrap:wrap}
header a{color:#fff;text-decoration:none;font-weight:600}header .logo{font-weight:900;font-size:18px;margin-right:12px}
main{max-width:1180px;margin:0 auto;padding:20px}h1{font-size:26px;margin:8px 0 16px}h2{font-size:18px;margin:28px 0 10px}
table{width:100%;border-collapse:collapse;background:#fff;font-size:14px}th,td{padding:8px 10px;border-bottom:1px solid #e6e4dc;text-align:left;vertical-align:top}
th{font-weight:600;color:#555;background:#f3f2ec}.wrap{overflow-x:auto}a{color:#0b57d0}
.b{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;font-weight:600;background:#eee}
.b-new,.b-reopened,.b-high,.b-fail,.b-bounced{background:#fde2df;color:#9b1c10}.b-pass{background:#dff3e2;color:#14642a}.b-readiness{background:#e3ecfb;color:#1d3f7a}.b-open,.b-medium,.b-verifying,.b-scanning{background:#fff1c2;color:#7a5200}
.b-replied,.b-meeting,.b-pilot,.b-fixed,.b-active,.b-customer,.b-results-sent,.b-ok{background:#dff3e2;color:#14642a}.b-skip,.b-no-thanks,.b-do-not-contact,.b-accepted-risk,.b-low,.b-observation,.b-paused,.b-test{background:#e8eaf0;color:#333}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}.card{background:#fff;border:1px solid #e6e4dc;border-radius:10px;padding:14px}
.card b{display:block;font-size:26px}.muted{color:#666}.inline{display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap;margin:0}
.stack{display:flex;flex-direction:column;gap:8px;max-width:520px}.stack label{display:flex;flex-direction:column;gap:3px;font-weight:600;font-size:13px}
input,select,textarea,button{font:inherit;padding:6px 8px;border:1px solid #bbb;border-radius:6px;background:#fff}textarea{width:100%}
button{background:#111;color:#fff;border-color:#111;cursor:pointer}button.light{background:#fff;color:#111}
.alert{padding:6px 0;border-bottom:1px solid #eee}.thumb{max-width:220px;border:1px solid #ddd;border-radius:6px}
.b-done{background:#dff3e2;color:#14642a}.b-queued{background:#fff1c2;color:#7a5200}.b-failed{background:#fde2df;color:#9b1c10}
pre{white-space:pre-wrap;background:#fff;border:1px solid #ddd;padding:12px;border-radius:8px}.flash{background:#dff3e2;padding:8px 12px;border-radius:8px}`;

function page(title, body, flash = '') {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${h(title)} · Untrick admin</title><style>${CSS}</style></head><body>
<header><span class="logo">untrick admin</span><a href="/">Overview</a><a href="/leads">Leads</a><a href="/prospects">Prospects</a><a href="/studies">Studies</a><a href="/sites">Customers</a><a href="/sites/new">+ Customer</a></header>
<main>${flash ? `<p class="flash">${h(flash)}</p>` : ''}${body}</main></body></html>`;
}

function alertsHtml(store, days = 7) {
  const from = new Date(Date.now() - days * 86400000).toISOString();
  const now = new Date().toISOString();
  const out = [];
  for (const e of store.eventsFor(null, from, now).reverse()) {
    const site = `<a href="/sites/${h(e.site_id)}">${h(e.site_id)}</a>`;
    const what = {
      New: `${badge('New')} ${h(e.rule)} (${h(e.place)})`, Reopened: `${badge('Reopened')} ${h(e.rule)} (${h(e.place)}): fixed before, back now`,
      Fixed: `${badge('Fixed')} ${h(e.rule)} (${h(e.place)})`, 'Terms changed': `Terms changed: ${h(e.place)} (${h(e.note)})`,
      'Campaign detected': `Campaign: ${h(e.note)}`, 'Markets detected': `Markets ${h(e.note)}`, 'Scan failed': `${badge('High')} scan failed (${h(e.note)})`
    }[e.to_status];
    if (what) out.push(`<div class="alert">${day(e.at)} · ${site} · ${what}</div>`);
  }
  for (const s of store.sites()) {
    if (s.status === 'Ended') continue;
    if (s.failures >= 3) out.unshift(`<div class="alert">${badge('High')} <a href="/sites/${h(s.id)}">${h(s.id)}</a> scan failing ${s.failures} times in a row</div>`);
    if (s.status === 'Active' && s.next_scan && Date.parse(s.next_scan) < Date.now() - 2 * 86400000) out.unshift(`<div class="alert">${badge('High')} <a href="/sites/${h(s.id)}">${h(s.id)}</a> overdue since ${day(s.next_scan)}: is the scanner running?</div>`);
  }
  return out.length ? out.slice(0, 60).join('') : '<p class="muted">Nothing in the last 7 days.</p>';
}

function leadsTable(leads) {
  if (!leads.length) return '<p class="muted">No leads yet. They arrive here from the website form.</p>';
  return `<div class="wrap"><table><tr><th>Received</th><th>Type</th><th>Website</th><th>Email</th><th>Extras</th><th>Due (Stockholm)</th><th>Results</th><th>Status</th></tr>${leads.map((l) => {
    const dl = leadDeadline(l);
    const late = dl && Date.parse(dl.at) < Date.now();
    let sc = null;
    try { sc = l.findings ? scoreFindings(JSON.parse(l.findings)) : null; } catch (e) { /* unreadable findings: no score shown */ }
    const results = sc ? `${h(sc.overall ?? '–')}/100<div class="muted">${['High', 'Medium', 'Low'].map((k) => `${sc.counts[k]} ${k.toLowerCase()}`).join(', ')}</div>` : '';
    return `<tr><td><a href="/leads/${encodeURIComponent(l.id)}">${h(when(l.received))}</a></td><td>${l.kind === 'contact' ? 'Contact' + (l.topic ? ': ' + h(l.topic) : '') : l.prospect_id ? 'Free check (outreach)' : 'Free check'}</td>
<td>${h(l.website)}</td><td>${h(l.email)}</td><td>${[l.checkout ? 'checkout' : '', l.test_order ? 'test order ' + l.test_order : l.testorder ? 'test order' : '', l.language].filter(Boolean).map(h).join(', ')}</td>
<td>${dl ? `${late ? badge('High') + ' ' : ''}${h(dl.label)}: ${h(when(dl.at))}` : `<span class="muted">${h(when(l.due))}</span>`}</td><td>${results}</td><td>${badge(l.status)}</td></tr>`;
  }).join('')}</table></div>`;
}

function overview(store) {
  const sites = store.sites();
  const open = store.leadsToDo();
  const reg = store.register(null);
  const latest = (id) => (store.lastScans(id, 5).find((x) => x.status === 'done') || {}).score ?? '–';
  return page('Overview', `<h1>Overview</h1>
<div class="grid"><div class="card"><b>${open.length}</b>open leads</div><div class="card"><b>${sites.filter((s) => s.status === 'Active').length}</b>active customers</div>
<div class="card"><b>${reg.filter((f) => OPEN.includes(f.status)).length}</b>open findings</div><div class="card"><b>${reg.filter((f) => f.status === 'Fixed').length}</b>fixed findings</div>
<div class="card"><b><a href="/prospects">${store.prospects().filter((p) => p.status === 'New' && p.draft).length}</a></b>prospects to email</div><div class="card"><b><a href="/prospects">${store.followupsDue().length}</a></b>follow-ups due</div></div>
<h2>To do: leads</h2>${leadsTable(open)}
<h2>Alerts, last 7 days</h2>${alertsHtml(store)}
<h2>Customers</h2>${sitesTable(store, sites, latest)}`);
}

function sitesTable(store, sites, latest) {
  if (!sites.length) return '<p class="muted">No customers yet. <a href="/sites/new">Add one</a>, or turn a lead into a customer.</p>';
  const now = new Date().toISOString();
  return `<div class="wrap"><table><tr><th>Site</th><th>Company</th><th>Plan</th><th>Status</th><th>Markets</th><th>Score</th><th>Open</th><th>Last scan</th><th>Next scan</th><th>Campaign</th></tr>${sites.map((s) =>
    `<tr><td><a href="/sites/${h(s.id)}">${h(s.id)}</a></td><td>${h(s.company)}</td><td>${h(s.plan)}</td><td>${badge(s.status)}</td><td>${h(s.markets)}</td><td>${h(latest(s.id))}</td>
<td>${store.register(s.id).filter((f) => OPEN.includes(f.status)).length}</td><td>${ago(s.last_scan)}</td><td>${s.scan_requested ? 'within a minute' : ago(s.next_scan)}</td>
<td>${s.campaign_until && s.campaign_until > now ? 'until ' + day(s.campaign_until) : ''}</td></tr>`).join('')}</table></div>`;
}

function leadPage(store, l) {
  const rows = [['Received', when(l.received)], ['Type', l.kind === 'contact' ? 'Contact message' : l.prospect_id ? 'Free check (reply to outreach)' : 'Free check'], ['Website', l.website], ['Email', l.email],
    ['Language', l.language], ['Checkout permission', l.checkout ? 'Yes' : 'No'], ['Test order offered', l.testorder ? 'Yes' : 'No'], ['Topic', l.topic], ['Results due', when(l.due)]];
  if (l.results_sent) rows.push(['Results sent', when(l.results_sent)]);
  const findings = store.leadFindings(l.id);
  const sc = findings.length ? scoreFindings(findings) : null;
  const results = l.kind !== 'check' ? '' : `<h2>Results</h2>${sc ? `<div class="grid"><div class="card"><b>${h(sc.overall ?? '–')}</b>Untrick score</div>
${['High', 'Medium', 'Low', 'Not checked'].map((k) => `<div class="card"><b>${sc.counts[k]}</b>${h(k.toLowerCase())}</div>`).join('')}<div class="card"><b>${sc.counts.Passed}</b>passed</div></div>
<p class="muted">Scan ${h(l.scan_id || '–')} · ${findings.length} rules · failed: ${h(sc.failed.join(', ') || 'none')}</p>
<div class="wrap"><table><tr><th>Area</th><th>Score</th><th>Checks counted</th></tr>${sc.areas.map((a) => `<tr><td>${h(a.name)}</td><td>${h(a.score ?? '–')}</td><td>${h(a.counted.join(', '))}</td></tr>`).join('')}</table></div>
<h2>Findings from the free check</h2><div class="wrap"><table><tr><th>Rule</th><th>Result</th><th>Severity</th><th>What we saw</th></tr>${findings.map((f) =>
  `<tr><td>${h(f.rule)}<div class="muted">${h(RULES[f.rule] ? RULES[f.rule].title : '')}</div></td><td>${badge(f.result)}</td><td>${f.severity ? badge(f.severity) : ''}</td><td>${h(f.saw)}${f.fix ? `<div class="muted">Fix: ${h(f.fix)}</div>` : ''}</td></tr>`).join('')}</table></div>`
    : '<p class="muted">No findings saved yet. Paste them from the tracker below.</p>'}
<h2>${sc ? 'Import the findings again' : 'Import the findings'}</h2>${form(`/leads/${encodeURIComponent(l.id)}/findings`, `<label>Findings file (CSV) <input type="file" name="file" accept=".csv,.tsv,.txt,text/csv"></label>
<span class="muted">The findings CSV that comes with the scan, or the tracker's Findings sheet downloaded as CSV.</span>
<label>Scan ID in the tracker <input name="scan" value="${h(l.scan_id)}" placeholder="S-20261209-01"> <span class="muted">Needed only when the file holds several scans.</span></label>
<details><summary class="muted">Or paste rows instead</summary><label>Rows from the tracker's Findings sheet <textarea name="rows" rows="8"></textarea></label></details>
<button>Import findings</button><span class="muted">Replaces what is saved.</span>`, 'stack', 'multipart/form-data')}`;
  const carry = findings.filter((f) => ['Fail', 'Observation'].includes(f.result) && /^UT-\d\d$/.test(f.rule)).length;
  const addendumLate = l.addendum_due && !l.addendum_sent && Date.parse(l.addendum_due) < Date.now();
  const testOrder = l.kind !== 'check' ? '' : `<h2>Test order and addendum</h2>${l.test_order ? `<table>
<tr><th>Order number</th><td>${h(l.test_order)}</td></tr><tr><th>Received</th><td>${h(when(l.test_order_at))}</td></tr>
<tr><th>Addendum due</th><td>${addendumLate ? badge('High') + ' ' : ''}${h(when(l.addendum_due))}</td></tr>
<tr><th>Addendum sent</th><td>${l.addendum_sent ? h(when(l.addendum_sent)) : form(`/leads/${encodeURIComponent(l.id)}/addendum`, '<button class="light">Mark addendum sent</button>')}</td></tr></table>
<p class="muted">Wrong number? Save a new one below; the deadline counts from the new time.</p>` : '<p class="muted">When the shop replies with its test order number, save it here: the withdrawal check (UT-02) is then due as an addendum within 24 hours.</p>'}
${form(`/leads/${encodeURIComponent(l.id)}/testorder`, `<label>Order number <input name="number" required></label><label>Received, Stockholm time <input type="datetime-local" name="received"> <span class="muted">Empty: now.</span></label><button>Save: addendum due in 24 hours</button>`, 'stack')}`;
  const domain = (l.email.split('@')[1] || '').toLowerCase();
  const host = (() => { try { return new URL(/^https?:/.test(l.website) ? l.website : 'https://' + l.website).hostname.replace(/^www\./, ''); } catch (e) { return ''; } })();
  const owner = domain && host && (domain === host || host.endsWith('.' + domain) || domain.endsWith('.' + host));
  return page('Lead', `<h1>${h(l.website || l.email)}</h1>
<table>${rows.filter(([, v]) => v !== '').map(([k, v]) => `<tr><th>${h(k)}</th><td>${h(v)}</td></tr>`).join('')}
${l.kind === 'check' ? `<tr><th>Ownership</th><td>${owner ? badge('OK') + ' email domain matches the website' : badge('Medium') + ' email domain does not match: confirm before sending results'}</td></tr>` : ''}
${l.prospect_id ? `<tr><th>From outreach</th><td><a href="/prospects/${encodeURIComponent(l.prospect_id)}">prospect page</a></td></tr>` : ''}</table>
${l.message ? `<h2>Message</h2><pre>${h(l.message)}</pre>` : ''}
<h2>Update</h2>${form(`/leads/${encodeURIComponent(l.id)}`, `<label>Status ${sel('status', LEAD_STATUSES, l.status)}</label>
${l.kind === 'check' ? `<input type="hidden" name="flags" value="1"><label class="inline"><input type="checkbox" name="checkout" value="1"${l.checkout ? ' checked' : ''}> Checkout permission</label>
<label class="inline"><input type="checkbox" name="testorder" value="1"${l.testorder ? ' checked' : ''}> Test order offered</label>` : ''}
<label>Results link <input name="results_link" value="${h(l.results_link)}" size="40"></label><label>Notes <textarea name="notes" rows="3">${h(l.notes)}</textarea></label><button>Save</button>`, 'stack')}
${results}
${testOrder}
${l.kind === 'check' && !l.site_id ? `<h2>Customer</h2>${form(`/leads/${encodeURIComponent(l.id)}/customer`, `<button class="light">Make this a customer</button> <span class="muted">Adds the site (status Onboarding) and runs a baseline scan.${carry ? ` Brings the free check's ${carry} ${carry === 1 ? 'failure or observation' : 'failures and observations'} into the findings register.` : ''}</span>`)}` : ''}
${l.site_id ? `<p>Customer: <a href="/sites/${h(l.site_id)}">${h(l.site_id)}</a></p>` : ''}`);
}

function sitePage(store, s, dataDir) {
  const reg = store.register(s.id);
  const scans = store.lastScans(s.id, 12);
  const products = store.db.prepare(`SELECT p.url, p.name, p.currency,
      (SELECT price FROM prices x WHERE x.site_id = p.site_id AND x.url = p.url ORDER BY day DESC LIMIT 1) AS price,
      (SELECT was FROM prices x WHERE x.site_id = p.site_id AND x.url = p.url ORDER BY day DESC LIMIT 1) AS was,
      (SELECT MIN(price) FROM prices x WHERE x.site_id = p.site_id AND x.url = p.url AND x.day >= ?) AS low,
      (SELECT COUNT(*) FROM prices x WHERE x.site_id = p.site_id AND x.url = p.url) AS days
    FROM products p WHERE p.site_id = ? ORDER BY p.last_seen DESC`).all(day(new Date(Date.now() - 30 * 86400000).toISOString()), s.id);
  const lastEvidence = scans.find((x) => x.evidence);
  const ym = day(new Date().toISOString()).slice(0, 7);
  const findingRow = (f) => `<tr><td>${h(f.rule)}<div class="muted">${h(RULES[f.rule] ? RULES[f.rule].title : '')}</div></td><td>${h(f.place)}</td><td>${badge(f.status)}</td><td>${badge(f.severity)}</td>
<td>${h(f.latest)}${evidenceLink(f.evidence)}<div class="muted">first ${day(f.first_seen)} · last ${day(f.last_seen)}${f.fixed_on ? ' · fixed ' + day(f.fixed_on) : ''}${f.source === 'Free check' ? ' · from the free check' : ''}</div></td>
<td>${form(`/sites/${h(s.id)}/finding`, `<input type="hidden" name="rule" value="${h(f.rule)}"><input type="hidden" name="place" value="${h(f.place)}">${sel('status', STATUSES, f.status)}${sel('severity', SEVERITIES, f.severity)}<input name="notes" value="${h(f.notes)}" placeholder="notes" size="14"><button class="light">Save</button>`)}</td></tr>`;
  return page(s.id, `<h1>${h(s.company || s.id)} <span class="muted">${h(s.url)}</span></h1>
<div class="grid"><div class="card"><b>${h((scans.find((x) => x.status === 'done') || {}).score ?? '–')}</b>latest score</div><div class="card"><b>${reg.filter((f) => OPEN.includes(f.status)).length}</b>open findings</div>
<div class="card"><b>${h(s.markets)}</b>markets${s.markets_source === 'manual' ? ' (set by hand)' : ' (detected)'}</div><div class="card"><b>${ago(s.next_scan) || '–'}</b>next scan</div></div>
<h2>Settings</h2>${form(`/sites/${h(s.id)}`, `<label>Company <input name="company" value="${h(s.company)}"></label><label>Plan ${sel('plan', ['Monitoring', 'Enterprise'], s.plan)}</label>
<label>Status ${sel('status', SITE_STATUSES, s.status)}</label><label>Scan every (days) <input name="every" type="number" min="1" max="31" value="${h(s.every_days)}"></label>
<label>Markets <input name="markets" value="${h(s.markets_source === 'manual' ? s.markets : 'auto')}" placeholder="auto or SE,NO"></label><label>Notes <textarea name="notes" rows="2">${h(s.notes)}</textarea></label><button>Save</button>`, 'stack')}
<p>${form(`/sites/${h(s.id)}/scan`, `<button class="light">Scan now</button> <span class="muted">Runs within a minute, also outside the night window.</span>`)}</p>
<h2>Findings</h2>${reg.length ? `<div class="wrap"><table><tr><th>Rule</th><th>Where</th><th>Status</th><th>Severity</th><th>What we saw</th><th>Change</th></tr>${reg.map(findingRow).join('')}</table></div>` : '<p class="muted">No findings yet.</p>'}
<h2>Record a manual result</h2>${form(`/sites/${h(s.id)}/record`, `<label>Rule <input name="rule" placeholder="UT-04" size="7" required></label><label>Where <input name="place" placeholder="Checkout" required></label>
<label>Result ${sel('result', ['fail', 'observation', 'pass', 'unknown'], 'fail')}</label><label>Severity ${sel('severity', SEVERITIES, 'Medium')}</label><label>What we saw <input name="saw" size="40"></label><label>Evidence <input name="evidence" placeholder="path or link"></label><button>Record</button>`)}
<h2>Monthly summary</h2><form method="get" action="/sites/${h(s.id)}/summary" class="inline"><input name="month" value="${ym}" size="8"> ${sel('lang', ['sv', 'en'], 'sv')} <button class="light">Show</button></form>
<h2>Scans</h2>${lastEvidence ? `<p><a href="/${h(lastEvidence.evidence)}/first-screen.png"><img class="thumb" src="/${h(lastEvidence.evidence)}/first-screen.png" alt="First screen at the latest scan"></a></p>` : ''}
<div class="wrap"><table><tr><th>Started</th><th>Status</th><th>Score</th><th>Evidence</th></tr>${scans.map((x) => `<tr><td>${h(x.started.slice(0, 16).replace('T', ' '))}</td><td>${badge(x.status)} ${h(x.reason || '')}</td><td>${h(x.score ?? '')}</td><td>${x.evidence ? `<a href="/${h(x.evidence)}/">files</a>` : ''}</td></tr>`).join('')}</table></div>
<h2>Price history</h2>${products.length ? `<div class="wrap"><table><tr><th>Product</th><th>Price now</th><th>Shown as was</th><th>Lowest, 30 days</th><th>Days recorded</th></tr>${products.map((p) =>
  `<tr><td><a href="${h(p.url)}" rel="noreferrer" target="_blank">${h(p.name || new URL(p.url).pathname)}</a></td><td>${h(p.price ?? '')} ${h(p.currency)}</td><td>${h(p.was ?? '')}</td><td>${h(p.low ?? '')}</td><td>${h(p.days)}</td></tr>`).join('')}</table></div><p class="muted">The 30-day check starts when a product has 20 days of our own prices.</p>` : '<p class="muted">No product pages yet. They are picked up at the next scan.</p>'}
<h2>Terms pages</h2>${store.pagesFor(s.id).map((p) => `<div class="alert">${h(p.kind)}: <a href="${h(p.url)}" rel="noreferrer" target="_blank">${h(p.url)}</a> <span class="muted">first ${day(p.first_seen)} · last changed ${p.changed_at ? day(p.changed_at) : 'never'}</span></div>`).join('') || '<p class="muted">None yet.</p>'}`);
}

const mailto = (to, subject, body) => `mailto:${encodeURIComponent(to || '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

function prospectRows(list) {
  if (!list.length) return '<p class="muted">None.</p>';
  return `<div class="wrap"><table><tr><th>Shop</th><th>Contact</th><th>Score</th><th>Findings</th><th>Status</th><th>Follow up</th></tr>${list.map((p) => {
    const lines = p.checks ? findingLines(JSON.parse(p.checks)).length : '';
    return `<tr><td><a href="/prospects/${encodeURIComponent(p.id)}">${h(p.company || p.host)}</a><div class="muted">${h(p.host)}</div></td><td>${h(p.name)}<div class="muted">${h(p.email || 'no email yet')}</div></td>
<td>${p.scanned ? h(p.score ?? '–') : '<span class="muted">checking…</span>'}</td><td>${h(lines)}</td><td>${badge(p.status)}</td><td>${p.next_followup ? day(p.next_followup) : ''}</td></tr>`;
  }).join('')}</table></div>`;
}

function prospectsPage(store) {
  const all = store.prospects();
  const due = store.followupsDue();
  const groups = [
    ['Follow up today', due],
    ['Bounced: needs a new email', all.filter((p) => p.status === 'Bounced')],
    ['To email', all.filter((p) => p.status === 'New' && p.draft)],
    ['Being checked', all.filter((p) => p.status === 'New' && !p.scanned)],
    ['Waiting for a reply', all.filter((p) => ['Contacted', 'Follow-up 1', 'Follow-up 2'].includes(p.status) && !due.includes(p))],
    ['In progress', all.filter((p) => ['Replied', 'Meeting', 'Pilot', 'Customer'].includes(p.status))],
    ['Closed', all.filter((p) => ['No thanks', 'Do not contact', 'Skip'].includes(p.status) || (p.status === 'New' && p.scanned && !p.draft))]
  ];
  return page('Prospects', `<h1>Prospects</h1>
<p class="muted">Swedish shops to email. Each is checked automatically and gets a draft based on what we saw. Send at most 10 a day from your own mail; mark each one Contacted when sent.</p>
${groups.map(([title, list]) => `<h2>${h(title)} (${list.length})</h2>${prospectRows(list)}`).join('')}
<h2>Add a prospect</h2>${form('/prospects', `<label>Website <input name="website" placeholder="butik.se" required></label><label>Company <input name="company"></label>
<label>Email (found on their site) <input name="email" type="email"></label><label>Contact name <input name="name"></label><label>Where found <input name="source" placeholder="kontakt-sidan"></label><button>Add and check</button>`, 'stack')}`);
}

function prospectPage(store, p) {
  const checks = p.checks ? JSON.parse(p.checks) : [];
  const lines = findingLines(checks);
  const stage = p.status === 'Contacted' ? 1 : p.status === 'Follow-up 1' ? 2 : 0;
  const fu = stage && p.subject ? followUp(stage, p.subject) : null;
  const next = { New: 'Contacted', Contacted: 'Follow-up 1', 'Follow-up 1': 'Follow-up 2' }[p.status];
  const bounced = p.bounced ? p.bounced.split(' ') : [];
  const canBounce = ['New', 'Contacted', 'Follow-up 1', 'Follow-up 2'].includes(p.status) && p.email;
  return page(p.host, `<h1>${h(p.company || p.host)} <span class="muted"><a href="${h(p.website)}" target="_blank" rel="noreferrer">${h(p.host)}</a></span></h1>
<div class="grid"><div class="card"><b>${h(p.score ?? '–')}</b>instant-check score</div><div class="card"><b>${badge(p.status)}</b>status</div><div class="card"><b>${p.next_followup ? day(p.next_followup) : '–'}</b>next follow-up</div></div>
${p.scan_error ? `<p>${badge('High')} The check could not read the site (${h(p.scan_error)}).</p>` : ''}
${p.status === 'Bounced' ? `<p>${badge('Bounced')} The mail to ${h(bounced[bounced.length - 1] || 'the address')} bounced. The Monday run looks for another address on their site. If you find one yourself, enter it under First email and save: the prospect goes back to New.</p>` : ''}
${canBounce ? `<p>Did the mail to ${h(p.email)} bounce? ${form(`/prospects/${encodeURIComponent(p.id)}/status`, '<input type="hidden" name="status" value="Bounced"><button class="light">Mark Bounced</button>')} <span class="muted">Stops the follow-ups and sets the address aside, so it is not used again.</span></p>` : ''}
<h2>What we saw</h2>${lines.length ? `<ul>${lines.map((l) => `<li>${h(l)}</li>`).join('')}</ul>` : '<p class="muted">Nothing to mention from the front page. Not worth an email now.</p>'}
${fu ? `<h2>Follow-up ${stage}</h2><pre>${h(fu.body)}</pre><p><a href="${h(mailto(p.email, fu.subject, fu.body))}">Open in mail</a> · then ${form(`/prospects/${encodeURIComponent(p.id)}/status`, `<input type="hidden" name="status" value="${h(next)}"><button class="light">Mark ${h(next)}</button>`)}</p>` : ''}
${p.draft ? `<h2>First email</h2>${form(`/prospects/${encodeURIComponent(p.id)}`, `<label>To <input name="email" type="email" value="${h(p.email)}" size="34"></label><label>Name <input name="name" value="${h(p.name)}"></label>
<label>Subject <input name="subject" value="${h(p.subject)}" size="40"></label><label>Text <textarea name="draft" rows="18">${h(p.draft)}</textarea></label><label>Notes <textarea name="notes" rows="2">${h(p.notes)}</textarea></label><button>Save</button>`, 'stack')}
<p>${p.email ? `<a href="${h(mailto(p.email, p.subject, p.draft))}">Open in mail</a>` : '<span class="muted">Add an email address first.</span>'}${p.status === 'New' ? ` · then ${form(`/prospects/${encodeURIComponent(p.id)}/status`, '<input type="hidden" name="status" value="Contacted"><button class="light">Mark Contacted</button>')}` : ''}</p>` : ''}
<h2>Free check</h2>${p.lead_id
    ? `<p>Started: <a href="/leads/${encodeURIComponent(p.lead_id)}">the free check under Leads</a>. Results, test order and the customer step are handled there.</p>`
    : `<p class="muted">When the shop replies and wants the full check, start it here. It moves to Leads with a 24-hour deadline counted from the reply, like a request from the website.</p>
${form(`/prospects/${encodeURIComponent(p.id)}/check`, `<label class="inline"><input type="checkbox" name="checkout" value="1"> They gave checkout permission</label>
<label class="inline"><input type="checkbox" name="testorder" value="1"> They will place a test order</label>
<label>Language of the results ${sel('language', ['sv', 'en'], 'sv')}</label>
<label>Reply received, Stockholm time <input type="datetime-local" name="received"> <span class="muted">Empty: now.</span></label>
<button>Start free check</button>`, 'stack')}${p.email ? '' : '<p class="muted">No email address yet: add it above so the ownership check on the lead works.</p>'}`}
<h2>Status</h2>${form(`/prospects/${encodeURIComponent(p.id)}/status`, `${sel('status', PROSPECT_STATUSES, p.status)}<button class="light">Save status</button> <span class="muted">"Do not contact" when they say no thanks to more mail.</span>`)}
<p class="muted">Added ${day(p.added)}${p.source ? ' · found on ' + h(p.source) : ''}${p.contacted ? ' · first mail ' + day(p.contacted) : ''}${bounced.length ? ' · bounced: ' + h(bounced.join(', ')) : ''}</p>`);
}

function studiesPage(store) {
  const list = store.studies();
  return page('Studies', `<h1>Studies</h1>
<p class="muted">A study checks a list of shops once each with the automatic front-page checks (the same as the instant check), from the Pi in Sweden, and keeps a dated screenshot of each. It counts, per rule, how many shops a check flags. One shop a minute, only when no other scan waits.</p>
${list.length ? `<div class="wrap"><table><tr><th>Study</th><th>Created</th><th>Shops</th><th>Done</th><th>Failed</th></tr>${list.map((x) =>
  `<tr><td><a href="/studies/${encodeURIComponent(x.id)}">${h(x.name)}</a><div class="muted">${h(x.id)}</div></td><td>${day(x.created)}</td><td>${x.total}</td><td>${x.done}</td><td>${x.failed}</td></tr>`).join('')}</table></div>` : '<p class="muted">No studies yet.</p>'}
<h2>New study</h2>${form('/studies', `<label>Id <input name="id" placeholder="top100-2027-01" required></label><label>Name <input name="name" placeholder="Top 100, January 2027"></label><button>Create</button>`, 'stack')}`);
}

const csvCell = (v) => { const t = String(v ?? ''); return /[",\n\r;]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
const toCsv = (rows) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
const mark = (v) => (v === true ? 'yes' : v === false ? 'no' : '');

function studyPage(store, st) {
  const sites = store.studySites(st.id);
  const r = store.studyResults(st.id);
  const n = (status) => sites.filter((x) => x.status === status).length;
  const ev = (x) => (x.evidence ? ` <a href="/${h(x.evidence)}/first-screen.png">screenshot</a>` : '');
  const byHost = new Map(sites.map((x) => [x.host, x]));
  return page(st.name, `<h1>${h(st.name)} <span class="muted">${h(st.id)}</span></h1>
<div class="grid"><div class="card"><b>${sites.length}</b>shops</div><div class="card"><b>${n('Done')}</b>done</div><div class="card"><b>${n('Queued')}</b>queued</div><div class="card"><b>${n('Failed')}</b>failed</div></div>
<p class="muted">Before anything is published: the wording is reviewed by the legal partner and every number is checked against the screenshots. The sentences below are drafts; shops are never named.</p>
<h2>Results per rule</h2>${r.done ? `<div class="wrap"><table><tr><th>Rule</th><th>What is counted</th><th>Shops</th><th>Draft sentence</th></tr>${r.measures.map((m) =>
  `<tr><td>${h(m.rule)}</td><td>${h(m.what)}</td><td><b>${m.count}</b> of ${m.of}${m.of < r.done ? `<div class="muted">${r.done - m.of} not measurable</div>` : ''}</td>
<td>${h(m.count)} av ${h(m.of)} ${h(m.sv)}.${m.hosts.length ? `<details><summary class="muted">Which shops (${m.hosts.length})</summary>${m.hosts.map((host) => `<div>${h(host)}${ev(byHost.get(host))}</div>`).join('')}</details>` : ''}</td></tr>`).join('')}</table></div>
<p><a href="/studies/${encodeURIComponent(st.id)}/summary.csv">Summary as CSV</a> (no shop names) · <a href="/studies/${encodeURIComponent(st.id)}/shops.csv">Every shop as CSV</a> (internal)</p>` : '<p class="muted">No shop checked yet.</p>'}
<h2>Add shops</h2>${form(`/studies/${encodeURIComponent(st.id)}/sites`, `<label>One shop per line: the web address, optionally a comma and the company <textarea name="list" rows="8" placeholder="elgiganten.se, Elkjøp Nordic AB&#10;https://www.cdon.se/"></textarea></label><button>Add to the study</button>`, 'stack')}
<h2>Shops</h2>${sites.length ? `<div class="wrap"><table><tr><th>Shop</th><th>Status</th><th>Checked</th><th>Score</th><th>Flags</th><th>Evidence</th></tr>${sites.map((x) => {
  const v = x.status === 'Done' ? studyValues(JSON.parse(x.checks || '[]')) : {};
  const flags = STUDY_MEASURES.filter((m) => v[m.rule] === true).map((m) => m.rule).join(', ');
  return `<tr><td>${h(x.host)}<div class="muted">${h(x.company)}</div></td><td>${badge(x.status)}${x.reason ? ` <span class="muted">${h(x.reason)}</span>` : ''}</td><td>${h(when(x.scanned))}</td><td>${h(x.score ?? '')}</td><td>${h(flags)}</td><td>${x.evidence ? `<a href="/${h(x.evidence)}/">files</a>` : ''}</td></tr>`;
}).join('')}</table></div>` : '<p class="muted">No shops yet.</p>'}
${n('Failed') ? form(`/studies/${encodeURIComponent(st.id)}/retry`, `<button class="light">Check the ${n('Failed')} failed shops again</button>`) : ''}`);
}

// A form body: URL-encoded, or multipart when it carries a file (the findings CSV).
// Room for a set of findings from the tracker (about 30 rows with long texts).
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 300000) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      const buf = Buffer.concat(chunks);
      const m = String(req.headers['content-type'] || '').match(/multipart\/form-data;.*boundary=(?:"([^"]+)"|([^;]+))/i);
      resolve(m ? parseMultipart(buf, m[1] || m[2]) : Object.fromEntries(new URLSearchParams(buf.toString('utf8'))));
    });
    req.on('error', reject);
  });
}

// Fields of a multipart body. A file comes as text: UTF-8, or Latin-1 when it is not valid UTF-8 (older Excel exports).
function parseMultipart(buf, boundary) {
  const out = {};
  const sep = Buffer.from('--' + boundary);
  let pos = buf.indexOf(sep);
  while (pos !== -1) {
    const next = buf.indexOf(sep, pos + sep.length);
    if (next === -1) break;
    const part = buf.subarray(pos + sep.length + 2, next - 2);
    const headEnd = part.indexOf('\r\n\r\n');
    if (headEnd !== -1) {
      const head = part.subarray(0, headEnd).toString('utf8');
      const name = (head.match(/name="([^"]*)"/) || [])[1];
      const body = part.subarray(headEnd + 4);
      if (name) {
        const text = body.toString('utf8');
        out[name] = /filename=/.test(head) && text.includes('\uFFFD') ? body.toString('latin1') : text;
      }
    }
    pos = next;
  }
  return out;
}

const TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json; charset=utf-8' };

export function startAdmin({ store, dataDir, port = 8091, logins = [] }) {
  const evidenceRoot = path.resolve(dataDir, 'evidence');
  const server = http.createServer(async (req, res) => {
    const send = (status, body, type = 'text/html; charset=utf-8') => {
      res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; base-uri 'none'" });
      res.end(body);
    };
    const redirect = (to) => { res.writeHead(303, { Location: to }); res.end(); };
    // Only requests that came through tailscale serve carry the user's tailnet login.
    const login = req.headers['tailscale-user-login'];
    if (!login || (logins.length && !logins.includes(login))) return send(403, 'Untrick admin is only available inside the tailnet.', 'text/plain');
    const url = new URL(req.url, 'http://admin');
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    try {
      if (req.method === 'POST') {
        const f = await readBody(req);
        if (f.t !== TOKEN) return send(403, 'This form has expired. Go back and reload the page.', 'text/plain');
        if (parts[0] === 'leads' && parts[1] && parts.length === 2) {
          store.setLead(parts[1], { status: f.status, results_link: f.results_link || '', notes: f.notes || '',
            ...(f.flags ? { checkout: f.checkout === '1' ? 1 : 0, testorder: f.testorder === '1' ? 1 : 0 } : {}) });
          return redirect(`/leads/${encodeURIComponent(parts[1])}`);
        }
        if (parts[0] === 'leads' && parts[2] === 'findings') {
          if (!store.lead(parts[1])) return send(404, 'No such lead', 'text/plain');
          const text = String(f.file || '').trim() ? f.file : f.rows;
          if (!String(text || '').trim()) return send(400, 'Choose the findings CSV file (or paste the rows) first.', 'text/plain');
          const r = parseFindings(text, String(f.scan || '').trim());
          if (!r.findings.length) return send(400, page('Nothing imported', `<h1>Nothing imported</h1><p>No rows with a rule ID (UT-01, DFA-02 …) and a result (Pass, Fail, Observation …) were found${f.scan ? ` for scan ${h(f.scan)}` : ''}. The file should have the tracker's Findings columns: Scan ID, Rule ID, Result, Severity, What we saw, Fix, Screenshot.</p><p><a href="/leads/${encodeURIComponent(parts[1])}">Back</a></p>`));
          store.setLeadFindings(parts[1], { scanId: r.scanId, findings: r.findings });
          const notes = [r.skipped ? `${r.skipped} rows skipped (no rule ID or result)` : '', r.defaulted ? `${r.defaulted} failed rules had no severity and were saved as Medium` : ''].filter(Boolean);
          if (!notes.length) return redirect(`/leads/${encodeURIComponent(parts[1])}`);
          return send(200, page('Imported', `<h1>Imported ${r.findings.length} rules</h1><p>${h(notes.join('. '))}.</p><p><a href="/leads/${encodeURIComponent(parts[1])}">Back to the lead</a></p>`));
        }
        if (parts[0] === 'leads' && parts[2] === 'testorder') {
          const received = f.received ? stockholmToIso(f.received) : null;
          if (f.received && !received) return send(400, 'Time not understood: use the date and time picker.', 'text/plain');
          store.setTestOrder(parts[1], f.number, received);
          return redirect(`/leads/${encodeURIComponent(parts[1])}`);
        }
        if (parts[0] === 'leads' && parts[2] === 'addendum') {
          store.markAddendumSent(parts[1]);
          return redirect(`/leads/${encodeURIComponent(parts[1])}`);
        }
        if (parts[0] === 'leads' && parts[2] === 'customer') {
          const l = store.lead(parts[1]);
          if (!l || !l.website) return send(404, 'No such lead');
          const r = store.leadToCustomer(l.id);
          return redirect(`/sites/${encodeURIComponent(r.siteId)}`);
        }
        if (parts[0] === 'studies' && parts.length === 1) {
          const id = store.addStudy({ id: f.id, name: f.name || f.id });
          return redirect(`/studies/${encodeURIComponent(id)}`);
        }
        if (parts[0] === 'studies' && parts[2] === 'sites') {
          const r = store.addStudySites(parts[1], f.list);
          if (!r.skipped.length) return redirect(`/studies/${encodeURIComponent(parts[1])}`);
          return send(200, page('Added', `<h1>Added ${r.added.length} shops</h1><p>Not added:</p><ul>${r.skipped.map((x) => `<li>${h(x)}</li>`).join('')}</ul><p><a href="/studies/${encodeURIComponent(parts[1])}">Back to the study</a></p>`));
        }
        if (parts[0] === 'studies' && parts[2] === 'retry') {
          store.retryStudy(parts[1]);
          return redirect(`/studies/${encodeURIComponent(parts[1])}`);
        }
        if (parts[0] === 'prospects' && parts.length === 1) {
          if (!String(f.website || '').trim()) return send(400, 'Website missing', 'text/plain');
          const r = store.addProspect({ website: f.website.trim(), company: f.company || '', email: f.email || '', name: f.name || '', source: f.source || '' });
          return r.added ? redirect(`/prospects/${encodeURIComponent(r.id)}`) : send(200, page('Not added', `<h1>Not added</h1><p>${h(r.reason)}.</p><p><a href="/prospects">Back</a></p>`));
        }
        if (parts[0] === 'prospects' && parts[2] === 'check') {
          const received = f.received ? stockholmToIso(f.received) : null;
          if (f.received && !received) return send(400, 'Reply time not understood: use the date and time picker.', 'text/plain');
          const leadId = store.startCheckFromProspect(parts[1], { checkout: f.checkout === '1', testorder: f.testorder === '1', language: f.language, received });
          return redirect(`/leads/${encodeURIComponent(leadId)}`);
        }
        if (parts[0] === 'prospects' && parts[2] === 'status') {
          store.setProspect(parts[1], { status: f.status });
          return redirect(`/prospects/${encodeURIComponent(parts[1])}`);
        }
        if (parts[0] === 'prospects' && parts.length === 2) {
          store.setProspect(parts[1], { email: f.email, name: f.name, subject: f.subject, draft: f.draft, notes: f.notes });
          return redirect(`/prospects/${encodeURIComponent(parts[1])}`);
        }
        if (parts[0] === 'sites' && parts.length === 1) {
          let u = String(f.url || '').trim();
          if (!u) return send(400, 'Website missing', 'text/plain');
          if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
          const id = siteIdFor(new URL(u).hostname);
          if (store.site(id)) return redirect(`/sites/${encodeURIComponent(id)}`);
          store.addSite({ id, url: u, company: f.company || '', plan: f.plan || 'Monitoring', status: f.status || 'Onboarding', everyDays: Number(f.every || 7) });
          return redirect(`/sites/${encodeURIComponent(id)}`);
        }
        const s = parts[0] === 'sites' ? store.site(parts[1]) : null;
        if (s && parts.length === 2) {
          for (const k of ['company', 'plan', 'status', 'every', 'notes', 'markets']) if (f[k] !== undefined) store.setSite(s.id, k, f[k]);
          return redirect(`/sites/${encodeURIComponent(s.id)}`);
        }
        if (s && parts[2] === 'scan') { store.requestScan(s.id); return redirect(`/sites/${encodeURIComponent(s.id)}`); }
        if (s && parts[2] === 'finding') {
          const cur = store.register(s.id).find((x) => x.rule === f.rule && x.place === f.place);
          if (cur && f.status !== cur.status) store.setFinding({ siteId: s.id, rule: f.rule, place: f.place, field: 'status', value: f.status });
          if (cur && f.severity !== cur.severity) store.setFinding({ siteId: s.id, rule: f.rule, place: f.place, field: 'severity', value: f.severity });
          if (cur && (f.notes || '') !== cur.notes) store.setFinding({ siteId: s.id, rule: f.rule, place: f.place, field: 'notes', value: f.notes || '' });
          return redirect(`/sites/${encodeURIComponent(s.id)}`);
        }
        if (s && parts[2] === 'record') {
          store.recordManual({ siteId: s.id, rule: String(f.rule || '').toUpperCase().trim(), place: String(f.place || '').trim(), result: f.result,
            severity: f.result === 'observation' ? 'Observation' : f.severity, latest: f.saw || '', evidence: f.evidence || null });
          return redirect(`/sites/${encodeURIComponent(s.id)}`);
        }
        return send(404, page('Not found', '<h1>Not found</h1>'));
      }

      if (parts.length === 0) return send(200, overview(store));
      if (parts[0] === 'leads' && parts.length === 1) return send(200, page('Leads', `<h1>Leads</h1>${leadsTable(store.leads(1000))}`));
      if (parts[0] === 'leads' && parts.length === 2) {
        const l = store.lead(parts[1]);
        return l ? send(200, leadPage(store, l)) : send(404, page('Not found', '<h1>No such lead</h1>'));
      }
      if (parts[0] === 'studies' && parts.length === 1) return send(200, studiesPage(store));
      const st = parts[0] === 'studies' ? store.study(parts[1]) : null;
      if (parts[0] === 'studies' && !st) return send(404, page('Not found', '<h1>No such study</h1>'));
      if (st && parts.length === 2) return send(200, studyPage(store, st));
      if (st && (parts[2] === 'summary.csv' || parts[2] === 'shops.csv')) {
        const r = store.studyResults(st.id);
        const rows = parts[2] === 'summary.csv'
          ? [['Rule', 'What is counted', 'Shops counted', 'Shops measured', 'Draft sentence'], ...r.measures.map((m) => [m.rule, m.what, m.count, m.of, `${m.count} av ${m.of} ${m.sv}.`])]
          : [['Host', 'Company', 'Checked', 'Score', ...STUDY_MEASURES.map((m) => m.rule), 'Evidence', 'SHA-256 of result.json'],
            ...r.shops.map((x) => [x.host, x.company, when(x.scanned), x.score ?? '', ...STUDY_MEASURES.map((m) => mark(x.values[m.rule])), x.evidence || '', x.evidence_sha256 || ''])];
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${st.id}-${parts[2]}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        return res.end('\uFEFF' + toCsv(rows));
      }
      if (parts[0] === 'prospects' && parts.length === 1) return send(200, prospectsPage(store));
      if (parts[0] === 'prospects' && parts.length === 2) {
        const p = store.prospect(parts[1]);
        return p ? send(200, prospectPage(store, p)) : send(404, page('Not found', '<h1>No such prospect</h1>'));
      }
      if (parts[0] === 'sites' && parts.length === 1) {
        const latest = (id) => (store.lastScans(id, 5).find((x) => x.status === 'done') || {}).score ?? '–';
        return send(200, page('Customers', `<h1>Customers</h1>${sitesTable(store, store.sites(), latest)}`));
      }
      if (parts[0] === 'sites' && parts[1] === 'new') {
        return send(200, page('New customer', `<h1>New customer</h1>${form('/sites', `<label>Website <input name="url" placeholder="dinbutik.se" required></label><label>Company <input name="company"></label>
<label>Plan ${sel('plan', ['Monitoring', 'Enterprise'], 'Monitoring')}</label><label>Status ${sel('status', ['Onboarding', 'Active'], 'Onboarding')}</label>
<label>Scan every (days) <input name="every" type="number" min="1" max="31" value="7"></label><button>Add and run a baseline scan</button>`, 'stack')}<p class="muted">Markets are detected at the first scan. Weekly scans start when the status is Active.</p>`));
      }
      const s = parts[0] === 'sites' ? store.site(parts[1]) : null;
      if (s && parts.length === 2) return send(200, sitePage(store, s, dataDir));
      if (s && parts[2] === 'summary') {
        const r = monthlySummary(store, s, url.searchParams.get('month') || day(new Date().toISOString()).slice(0, 7), url.searchParams.get('lang') === 'en' ? 'en' : 'sv');
        return send(200, page('Summary', `<h1>Monthly summary</h1><p><a href="/sites/${h(s.id)}">← ${h(s.id)}</a></p>${r.note ? `<p class="muted">${h(r.note)}</p>` : ''}<textarea rows="30" readonly>${h(r.markdown)}</textarea>`));
      }
      if (parts[0] === 'evidence') {
        const file = path.resolve(dataDir, ...parts);
        if (!file.startsWith(evidenceRoot + path.sep)) return send(403, 'No');
        const st = statSync(file, { throwIfNoEntry: false });
        if (st && st.isDirectory()) {
          const { readdirSync } = await import('node:fs');
          const rel = '/' + parts.join('/');
          return send(200, page('Evidence', `<h1>Evidence</h1><p class="muted">${h(rel)}</p>${readdirSync(file).sort().map((n) =>
            `<div class="alert"><a href="${h(rel + '/' + n)}">${h(n)}</a></div>`).join('')}${readdirSync(file).filter((n) => /\.(png|jpg)$/.test(n)).map((n) => `<p><img class="thumb" src="${h(rel + '/' + n)}" alt="${h(n)}"></p>`).join('')}`));
        }
        if (!st || !TYPES[path.extname(file)]) return send(404, 'Not found', 'text/plain');
        return send(200, readFileSync(file), TYPES[path.extname(file)]);
      }
      return send(404, page('Not found', '<h1>Not found</h1>'));
    } catch (e) {
      return send(400, page('Error', `<h1>Something went wrong</h1><p>${h(e.message)}</p><p><a href="/">Back to the overview</a></p>`));
    }
  });
  server.listen(port, '0.0.0.0', () => console.log(`untrick admin listening on ${port}`));
  return server;
}
