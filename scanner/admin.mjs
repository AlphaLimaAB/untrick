// Untrick customer mode, command line. Run on the Pi:
//   docker exec untrick-scanner node admin.mjs <command> ...
// Commands are listed by `node admin.mjs help`.
import { mkdirSync, readdirSync, rmSync, existsSync } from 'node:fs';
import path from 'node:path';
import { dataDir, openStore, day, when, leadDeadline, siteIdFor, stockholmToIso, RULES, OPEN } from './store.mjs';
import { monthlySummary } from './summary.mjs';

const HELP = `Untrick customer mode

  sites [--tsv]                         List customer sites (--tsv: rows for the tracker's Sites sheet)
  add <url> [--id ID] [--company NAME] [--plan Monitoring|Enterprise] [--every DAYS] [--status Onboarding|Active]
                                        Add a site. A baseline scan runs within a minute.
  set <site> <url|company|plan|status|every|notes> <value>
  scan <site>                           Scan now (within a minute), outside the night window too
  scans <site> [N]                      The last N scans (default 10)
  register [site] [--tsv]               The findings register (--tsv: rows for the tracker's Register sheet)
  record <site> <rule> <place> <pass|fail|observation|unknown> [--severity S] [--saw TEXT] [--evidence REF]
                                        Record a manual result, for example from a checkout walk-through
  finding <site> <rule> <place> <status|severity|notes> <value>
                                        Change a finding by hand, for example status "Accepted risk"
  alerts [DAYS]                         What needs attention from the last DAYS days (default 7)
  summary <site> <YYYY-MM> [--lang sv|en]
                                        Monthly summary in Markdown for the customer report
  prices <site> [url]                   Our price history (daily prices of tracked product pages)
  pages <site>                          Terms pages we keep snapshots of, and when they last changed
  leads [N]                             The latest leads from the website form (default 30)
  lead <id> <status|results|notes> <value>
                                        Update a lead, for example: lead sub_123 status "Results sent"
  lead <id> testorder <number> [--received "YYYY-MM-DD HH:MM"]
                                        The shop's test order number: the addendum (UT-02) is due in 24 hours
  lead <id> addendum sent               The addendum went out
  lead <id> customer [--company NAME]   Make the lead a customer (Onboarding, baseline scan) and bring the free
                                        check's failures and observations into the findings register
  prospects                             Prospects and their status
  prospects bounced                     Prospects whose mail bounced, with every address that bounced
  prospect add <website> [--company C] [--email E] [--name N] [--source S]
                                        Add a shop to email; it is checked within minutes and gets a draft
  prospect bounced <id>                 The mail bounced: the address is set aside for good, follow-ups stop
  prospect email <id> <address> --source S [--name N]
                                        A new address found on their site; the prospect goes back to New
  prospect check <id|host> [--checkout] [--testorder] [--lang sv|en] [--received "YYYY-MM-DD HH:MM"]
                                        The shop replied and wants the full free check: make it a lead with
                                        a 24-hour deadline from the reply (Stockholm time; default now)
  studies                               Studies (e.g. the top-100 study) and their progress
  study new <id> [--name NAME]          Start a study
  study add <id> <site> [<site> ...]    Add shops (web addresses); each is checked once, one a minute
  study results <id> [--tsv]            Per rule: how many shops a check flags, of how many measured
  study retry <id>                      Check the failed shops again
  backup                                Consistent copy of the database to data/backup/ (keeps 30)

Markets (for the monthly enforcement watch) are detected from the site at each scan.
Set them by hand to override, or back to detection:
  set <site> markets SE,NO,DK,FI
  set <site> markets auto
`;

const DATA = dataDir();
if (!DATA) {
  console.error('Customer mode is off: no writable data folder is mounted at /data.');
  process.exit(1);
}
const store = openStore(DATA);

const [cmd, ...rest] = process.argv.slice(2);
const flags = {};
const args = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith('--')) {
    const key = rest[i].slice(2);
    flags[key] = rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[++i] : true;
  } else args.push(rest[i]);
}

const fail = (msg) => { console.error(msg); process.exit(1); };
const need = (n, usage) => { if (args.length < n) fail(`Usage: ${usage}`); };
const siteOrFail = (id) => store.site(id) || fail(`No site "${id}". Run: node admin.mjs sites`);
const tsv = (rows) => rows.map((r) => r.map((v) => String(v ?? '').replace(/[\t\n]/g, ' ')).join('\t')).join('\n');
const table = (rows) => {
  if (!rows.length) return '(none)';
  const widths = rows[0].map((_, i) => Math.min(60, Math.max(...rows.map((r) => String(r[i] ?? '').length))));
  return rows.map((r) => r.map((v, i) => String(v ?? '').slice(0, 60).padEnd(widths[i])).join('  ')).join('\n');
};
const latestScore = (id) => (store.lastScans(id, 5).find((s) => s.status === 'done') || {}).score ?? '';

switch (cmd) {
  case 'sites': {
    const rows = store.sites();
    if (flags.tsv) {
      console.log(tsv(rows.map((s) => [s.id, s.url, s.company, s.plan, s.status, day(s.created), s.every_days, day(s.last_scan), '', latestScore(s.id), '', '', '', s.notes, s.markets])));
    } else {
      console.log(table([['Site', 'URL', 'Company', 'Plan', 'Status', 'Every', 'Last scan', 'Next scan', 'Score', 'Open', 'Markets', 'Campaign'],
        ...rows.map((s) => [s.id, s.url, s.company, s.plan, s.status, s.every_days, day(s.last_scan), s.scan_requested ? 'within a minute' : day(s.next_scan),
          latestScore(s.id), store.register(s.id).filter((f) => OPEN.includes(f.status)).length, s.markets,
          s.campaign_until && s.campaign_until > new Date().toISOString() ? 'until ' + day(s.campaign_until) : ''])]));
    }
    break;
  }
  case 'add': {
    need(1, 'add <url> [--id ID] [--company NAME] [--plan P] [--every DAYS] [--status S]');
    let url = args[0].trim();
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    const host = new URL(url).hostname;
    const id = flags.id || siteIdFor(host);
    if (store.site(id)) fail(`Site "${id}" already exists.`);
    const s = store.addSite({ id, url, company: flags.company || '', plan: flags.plan || 'Monitoring', status: flags.status || 'Onboarding', everyDays: Number(flags.every || 7) });
    console.log(`Added ${s.id} (${s.url}), status ${s.status}. The baseline scan runs within a minute.`);
    if (s.status !== 'Active') console.log(`Weekly scans start when you run: node admin.mjs set ${s.id} status Active`);
    break;
  }
  case 'set': {
    need(3, 'set <site> <field> <value>');
    siteOrFail(args[0]);
    const s = store.setSite(args[0], args[1], args.slice(2).join(' '));
    console.log(`${s.id}: ${args[1]} = ${args.slice(2).join(' ')}`);
    break;
  }
  case 'scan': {
    need(1, 'scan <site>');
    siteOrFail(args[0]);
    store.requestScan(args[0]);
    console.log(`${args[0]} will be scanned within a minute. Check with: node admin.mjs scans ${args[0]} 1`);
    break;
  }
  case 'scans': {
    need(1, 'scans <site> [N]');
    siteOrFail(args[0]);
    console.log(table([['Started', 'Status', 'Score', 'HTTP', 'Evidence'],
      ...store.lastScans(args[0], Number(args[1] || 10)).map((s) => [s.started.slice(0, 16).replace('T', ' ') + 'Z', s.status + (s.reason ? ` (${s.reason})` : ''), s.score ?? '', s.http_status ?? '', s.evidence || ''])]));
    break;
  }
  case 'register': {
    const id = args[0] || null;
    if (id) siteOrFail(id);
    const rows = store.register(id);
    if (flags.tsv) {
      // Same columns as the tracker's Register sheet: Site ID, Rule, Where, Status, Severity, What we saw, First seen, Last seen, Fixed on, Evidence, Source, Notes
      console.log(tsv(rows.map((f) => [f.site_id, f.rule, f.place, f.status, f.severity, f.latest, day(f.first_seen), day(f.last_seen), day(f.fixed_on), f.evidence, f.source, f.notes])));
    } else {
      console.log(table([['Site', 'Rule', 'Where', 'Status', 'Severity', 'First seen', 'Last seen', 'Fixed on', 'What we saw'],
        ...rows.map((f) => [f.site_id, f.rule, f.place, f.status, f.severity, day(f.first_seen), day(f.last_seen), day(f.fixed_on), f.latest])]));
    }
    break;
  }
  case 'record': {
    need(4, 'record <site> <rule> <place> <pass|fail|observation|unknown> [--severity S] [--saw TEXT] [--evidence REF]');
    const [site, rule, place, result] = args;
    siteOrFail(site);
    const status = store.recordManual({ siteId: site, rule: rule.toUpperCase(), place, result, severity: flags.severity, latest: flags.saw || '', evidence: flags.evidence || null });
    console.log(`${site} ${rule.toUpperCase()} (${place}): ${status || 'no finding (nothing to record)'}`);
    break;
  }
  case 'finding': {
    need(5, 'finding <site> <rule> <place> <status|severity|notes> <value>');
    const [site, rule, place, field, ...value] = args;
    store.setFinding({ siteId: site, rule: rule.toUpperCase(), place, field, value: value.join(' ') });
    console.log(`${site} ${rule.toUpperCase()} (${place}): ${field} = ${value.join(' ')}`);
    break;
  }
  case 'alerts': {
    const days = Number(args[0] || 7);
    const from = new Date(Date.now() - days * 86400000).toISOString();
    const now = new Date().toISOString();
    const lines = [];
    for (const e of store.eventsFor(null, from, now)) {
      if (e.to_status === 'New') lines.push(`${day(e.at)}  ${e.site_id}  NEW ${e.rule} (${e.place})`);
      if (e.to_status === 'Reopened') lines.push(`${day(e.at)}  ${e.site_id}  REOPENED ${e.rule} (${e.place}): it was fixed, now it is back`);
      if (e.to_status === 'Fixed') lines.push(`${day(e.at)}  ${e.site_id}  fixed ${e.rule} (${e.place})`);
      if (e.to_status === 'Terms changed') lines.push(`${day(e.at)}  ${e.site_id}  TERMS CHANGED ${e.place} (${e.note})`);
      if (e.to_status === 'Markets detected') lines.push(`${day(e.at)}  ${e.site_id}  MARKETS ${e.note} (copy to the tracker's Markets column)`);
      if (e.to_status === 'Campaign detected') lines.push(`${day(e.at)}  ${e.site_id}  CAMPAIGN: ${e.note}`);
    }
    for (const s of store.sites()) {
      if (s.status === 'Ended') continue;
      if (s.failures >= 3) lines.push(`now         ${s.id}  SCAN FAILING ${s.failures} times in a row: check the site or our access`);
      if (s.status === 'Active' && s.next_scan && Date.parse(s.next_scan) < Date.now() - 2 * 86400000) lines.push(`now         ${s.id}  OVERDUE: next scan was ${day(s.next_scan)}. Is the scanner running?`);
      const [a, b] = store.lastScans(s.id, 5).filter((x) => x.status === 'done');
      if (a && b && a.started >= from && b.score - a.score >= 10) lines.push(`${day(a.started)}  ${s.id}  SCORE DROP ${b.score} -> ${a.score}`);
    }
    for (const l of store.leadsToDo()) {
      const dl = leadDeadline(l);
      if (dl) lines.push(`now         ${l.website || l.id}  ${dl.label.toUpperCase()} ${Date.parse(dl.at) < Date.now() ? 'OVERDUE since' : 'due'} ${when(dl.at)} (lead ${l.id})`);
    }
    console.log(lines.length ? lines.join('\n') : `Nothing in the last ${days} days.`);
    break;
  }
  case 'summary': {
    need(2, 'summary <site> <YYYY-MM> [--lang sv|en]');
    const s = siteOrFail(args[0]);
    let r;
    try { r = monthlySummary(store, s, args[1], flags.lang || 'sv'); } catch (e) { fail(e.message); }
    if (r.note) console.error(r.note);
    console.log(r.markdown);
    break;
  }
  case 'prices': {
    need(1, 'prices <site> [url]');
    siteOrFail(args[0]);
    const rows = store.priceHistory(args[0], args[1]);
    console.log(table([['Day', 'Price', 'Shown as was', 'URL'], ...rows.slice(-200).map((r) => [r.day, r.price, r.was ?? '', args[1] ? '' : new URL(r.url).pathname.slice(0, 50)])]));
    break;
  }
  case 'pages': {
    need(1, 'pages <site>');
    siteOrFail(args[0]);
    console.log(table([['Kind', 'First seen', 'Last seen', 'Last changed', 'URL'], ...store.pagesFor(args[0]).map((p) => [p.kind, day(p.first_seen), day(p.last_seen), day(p.changed_at), p.url])]));
    break;
  }
  case 'leads': {
    const rows = store.leads(Number(args[0] || 30));
    console.log(table([['Id', 'Received', 'Type', 'Website', 'Email', 'Checkout', 'Test order', 'Due (Stockholm)', 'Status'],
      ...rows.map((l) => { const dl = leadDeadline(l); return [l.id, when(l.received), l.kind === 'contact' ? 'contact:' + l.topic : 'check', l.website, l.email,
        l.checkout ? 'yes' : '', l.test_order || (l.testorder ? 'yes' : ''), dl ? `${dl.label} ${when(dl.at)}` : '', l.status]; })]));
    break;
  }
  case 'lead': {
    if (args[1] === 'customer') {
      if (!store.lead(args[0])) fail(`No lead "${args[0]}".`);
      const r = store.leadToCustomer(args[0], { company: flags.company || '' });
      if (r.already) fail(`${args[0]} is already the customer ${r.siteId}.`);
      console.log(`${args[0]} is now the customer ${r.siteId} (Onboarding; baseline scan within a minute). ${r.carried} findings from the free check are in the register.`);
      console.log(`Weekly scans start when you run: node admin.mjs set ${r.siteId} status Active`);
      break;
    }
    need(3, 'lead <id> <status|results|notes|testorder|addendum|customer> <value>');
    if (!store.lead(args[0])) fail(`No lead "${args[0]}".`);
    if (args[1] === 'testorder') {
      const received = flags.received ? stockholmToIso(flags.received) : null;
      if (flags.received && !received) fail('--received must look like "2026-12-10 09:30" (Stockholm time)');
      store.setTestOrder(args[0], args.slice(2).join(' '), received);
      console.log(`${args[0]}: test order ${args.slice(2).join(' ')}, addendum due ${when(store.lead(args[0]).addendum_due)} (Stockholm)`);
      break;
    }
    if (args[1] === 'addendum') {
      if (args[2] !== 'sent') fail('Usage: lead <id> addendum sent');
      store.markAddendumSent(args[0]);
      console.log(`${args[0]}: addendum sent`);
      break;
    }
    const key = { status: 'status', results: 'results_link', notes: 'notes' }[args[1]];
    if (!key) fail('Field must be status, results or notes');
    store.setLead(args[0], { [key]: args.slice(2).join(' ') });
    console.log(`${args[0]}: ${args[1]} = ${args.slice(2).join(' ')}`);
    break;
  }
  case 'prospects': {
    if (args[0] === 'bounced') {
      const list = store.bouncedProspects();
      console.log(list.length ? table([['Id', 'Host', 'Company', 'Bounced addresses', 'Found on'],
        ...list.map((p) => [p.id, p.host, p.company, p.bounced, p.source])]) : 'No bounced prospects.');
      break;
    }
    console.log(table([['Id', 'Host', 'Company', 'Email', 'Score', 'Status', 'Follow up'],
      ...store.prospects().map((p) => [p.id, p.host, p.company, p.email, p.scanned ? p.score ?? '–' : 'checking', p.status, day(p.next_followup)])]));
    break;
  }
  case 'prospect': {
    if (args[0] === 'bounced' || args[0] === 'email') {
      const p = store.prospect(args[1] || '') || fail(`No prospect "${args[1] || ''}". Run: node admin.mjs prospects`);
      if (args[0] === 'bounced') {
        if (p.status === 'Bounced') fail(`${p.id} is already Bounced.`);
        store.setProspect(p.id, { status: 'Bounced' });
        console.log(`${p.id}: Bounced (${p.email || 'no address'} set aside). Find a new address on their site.`);
        break;
      }
      const email = args[2];
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof flags.source !== 'string') fail('Usage: prospect email <id> <address> --source <URL of the page where the address is shown> [--name N]');
      try {
        store.setProspect(p.id, { email, source: flags.source, ...(typeof flags.name === 'string' ? { name: flags.name } : {}) });
      } catch (e) { fail(`Not changed: ${e.message}`); }
      console.log(`${p.id}: ${email} (${store.prospect(p.id).status})`);
      break;
    }
    if (args[0] === 'check' && args[1]) {
      const p = store.prospect(args[1]) || store.prospects().find((x) => x.host === args[1].toLowerCase().replace(/^www\./, ''));
      if (!p) fail(`No prospect "${args[1]}". Run: node admin.mjs prospects`);
      const received = flags.received ? stockholmToIso(flags.received) : null;
      if (flags.received && !received) fail('--received must look like "2026-12-09 19:10" (Stockholm time)');
      const id = store.startCheckFromProspect(p.id, { checkout: !!flags.checkout, testorder: !!flags.testorder, language: flags.lang || 'sv', received });
      const l = store.lead(id);
      console.log(`${p.host}: free check ${id}, results due ${when(l.due)} (Stockholm). Prospect status: ${store.prospect(p.id).status}.`);
      break;
    }
    if (args[0] !== 'add' || !args[1]) fail('Usage: prospect add <website> [--company C] [--email E] [--name N] [--source S]\n       prospect check <id|host> [--checkout] [--testorder] [--lang sv|en] [--received "YYYY-MM-DD HH:MM"]');
    const r = store.addProspect({ website: args[1], company: flags.company || '', email: flags.email || '', name: flags.name || '', source: flags.source || '' });
    console.log(r.added ? `Added ${r.id}` : `Not added: ${r.reason}`);
    break;
  }
  case 'studies': {
    console.log(table([['Id', 'Name', 'Created', 'Shops', 'Done', 'Failed'], ...store.studies().map((x) => [x.id, x.name, day(x.created), x.total, x.done, x.failed])]));
    break;
  }
  case 'study': {
    const [sub, id, ...rest] = args;
    if (sub === 'new' && id) { console.log(`Study ${store.addStudy({ id, name: flags.name || id })} created.`); break; }
    if (!id || !store.study(id)) fail('Usage: study new|add|results|retry <id> ... (see help). Run: node admin.mjs studies');
    if (sub === 'add') {
      if (!rest.length) fail('Usage: study add <id> <site> [<site> ...]');
      const r = store.addStudySites(id, rest.join('\n'));
      console.log(`Added ${r.added.length}.${r.skipped.length ? ' Not added: ' + r.skipped.join('; ') : ''}`);
      break;
    }
    if (sub === 'retry') { console.log(`${store.retryStudy(id)} failed shops queued again.`); break; }
    if (sub === 'results') {
      const r = store.studyResults(id);
      if (flags.tsv) {
        console.log(tsv([['Rule', 'What is counted', 'Shops counted', 'Shops measured'], ...r.measures.map((m) => [m.rule, m.what, m.count, m.of])]));
      } else {
        console.log(`${r.done} shops checked.`);
        console.log(table([['Rule', 'Counted', 'Of', 'What'], ...r.measures.map((m) => [m.rule, m.count, m.of, m.what])]));
      }
      break;
    }
    fail('Usage: study new|add|results|retry <id> ... (see help)');
  }
  case 'backup': {
    // A consistent snapshot while the scanner keeps running. The evidence files never change, so they are copied as they are.
    const dir = path.join(DATA, 'backup');
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `untrick-${day(new Date().toISOString())}.sqlite`);
    if (existsSync(file)) rmSync(file);
    store.db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    const old = readdirSync(dir).filter((f) => /^untrick-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f)).sort().slice(0, -30);
    for (const f of old) rmSync(path.join(dir, f));
    console.log(`backup/${path.basename(file)}`);
    break;
  }
  default:
    console.log(HELP);
}
