// Monthly summary in Markdown, for the customer's monthly results. Used by admin.mjs and the admin page.
import { day, RULES, OPEN, TZ } from './store.mjs';

// Start of a month in Stockholm time, as an ISO string.
export function monthStart(y, m) {
  const guess = new Date(Date.UTC(y, m - 1, 1));
  const off = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, timeZoneName: 'longOffset' }).formatToParts(guess)
    .find((p) => p.type === 'timeZoneName').value.match(/([+-])(\d\d):(\d\d)/);
  const minutes = off ? (off[1] === '-' ? -1 : 1) * (Number(off[2]) * 60 + Number(off[3])) : 0;
  return new Date(guess.getTime() - minutes * 60000).toISOString();
}


export function monthlySummary(store, s, ym, lang = 'sv') {
  const [y, m] = String(ym).split('-').map(Number);
  if (!y || !m) throw new Error('Month as YYYY-MM, for example 2026-12');
  const from = monthStart(y, m);
  const to = monthStart(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1);
  const args = [s.id, ym];
  const flags = { lang };
    const sv = (flags.lang || 'sv') === 'sv';
    const t = sv
      ? { title: 'Månadssammanfattning', scans: 'Skanningar', score: 'Untrick-poäng', none: 'Inga', fixed: 'Åtgärdat den här månaden', added: 'Nytt den här månaden', back: 'Har kommit tillbaka', open: 'Fortfarande öppet', accepted: 'Accepterad risk', since: 'sedan', days: 'dagar', evidence: 'Bevis (daterade skärmbilder) finns för varje skanning.', failed: 'misslyckades', terms: 'Ändrade villkor', campaigns: 'Kampanjer vi bevakade dagligen', draft: 'Utkast: "Det vi såg" är på engelska och skrivs om i resultatet.' }
      : { title: 'Monthly summary', scans: 'Scans', score: 'Untrick score', none: 'None', fixed: 'Fixed this month', added: 'New this month', back: 'Came back', open: 'Still open', accepted: 'Accepted risk', since: 'since', days: 'days', evidence: 'Evidence (dated screenshots) is kept for every scan.', failed: 'failed', terms: 'Terms that changed', campaigns: 'Campaigns we watched daily', draft: '' };
    const scans = store.scansFor(s.id, from, to);
    const done = scans.filter((x) => x.status === 'done');
    const events = store.eventsFor(s.id, from, to);
    const reg = store.register(s.id);
    const name = (rule) => (RULES[rule] ? `${rule} ${sv ? RULES[rule].sv : RULES[rule].title}` : rule);
    const list = (items) => (items.length ? items.map((x) => `- ${x}`).join('\n') : `- ${t.none}`);
    const out = [
      `## ${t.title} – ${s.company || s.id} – ${args[1]}`,
      '',
      `**${t.scans}:** ${done.length}` + (scans.length > done.length ? ` (+${scans.length - done.length} ${t.failed})` : ''),
      `**${t.score}:** ${done.length ? done.map((x) => `${day(x.started)}: ${x.score}`).join(' · ') : t.none}`,
      '',
      `### ${t.fixed}`,
      list(events.filter((e) => e.to_status === 'Fixed').map((e) => `${name(e.rule)} (${e.place}), ${day(e.at)}`)),
      '',
      `### ${t.added}`,
      list(events.filter((e) => e.to_status === 'New').map((e) => `${name(e.rule)} (${e.place}), ${day(e.at)}`)),
      '',
      `### ${t.back}`,
      list(events.filter((e) => e.to_status === 'Reopened').map((e) => `${name(e.rule)} (${e.place}), ${day(e.at)}`)),
      '',
      `### ${t.terms}`,
      list(events.filter((e) => e.to_status === 'Terms changed').map((e) => `${e.place}, ${day(e.at)} (${e.note})`)),
      '',
      `### ${t.campaigns}`,
      list(events.filter((e) => e.to_status === 'Campaign detected').map((e) => `${day(e.at)}: ${e.note}`)),
      '',
      `### ${t.open}`,
      list(reg.filter((f) => OPEN.includes(f.status) && f.first_seen < to).map((f) =>
        `**${f.severity}** ${name(f.rule)} (${f.place}), ${t.since} ${day(f.first_seen)} (${Math.max(0, Math.round((Date.parse(to < new Date().toISOString() ? to : new Date().toISOString()) - Date.parse(f.first_seen)) / 86400000))} ${t.days}): ${f.latest}`)),
      '',
      `### ${t.accepted}`,
      list(reg.filter((f) => f.status === 'Accepted risk').map((f) => `${name(f.rule)} (${f.place})${f.notes ? ': ' + f.notes : ''}`)),
      '',
      `_${t.evidence}_`
    ];
  return { markdown: out.join('\n'), note: t.draft };
}
