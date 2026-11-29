// Swedish email drafts for prospects, built only from what the instant check saw on their front page.
// Wording rule: describe what we saw ("vi hittade ingen ..."), never claim that the shop breaks the law.

const LINES = {
  'UT-01': { check: (d) => (d.link ? null : 'Vi hittade ingen länk till en ångerfunktion på startsidan. Den behöver inte ligga just där, men sedan 19 juni 2026 ska kunderna kunna ångra ett köp direkt på sajten.') },
  'UT-10': { problem: () => 'Cookiebannern har en knapp för att godkänna men ingen för att neka på första skärmen. Att neka ska vara lika enkelt som att godkänna.' },
  'UT-21': {
    problem: (d) => `Spårning startar innan besökaren har valt något i cookiebannern${(d.trackers || []).length ? ` (${d.trackers.slice(0, 3).join(', ')})` : ''}.`
  },
  'UT-12': { problem: (d) => `Automatiska tester hittade ${d.serious} allvarliga tillgänglighetsfel på startsidan. Sedan juni 2025 ska e-handel gå att använda för alla, utom hos mikroföretag.` },
  'UT-13': { problem: () => 'Vi hittade ingen information om hur sajten uppfyller tillgänglighetskraven, som e-handel ska publicera sedan juni 2025 (mikroföretag undantas).' },
  'UT-14': { check: (d) => `Startsidan använder ord som ${(d.words || []).slice(0, 2).map((w) => `"${w}"`).join(' och ')}. Enligt EU:s nya regler, som i Sverige föreslås gälla från 1 maj 2027, får sådana ord bara användas om påståendet kan visas med en erkänd miljömärkning.` },
  'UT-17': { problem: () => 'Vi hittade inget organisationsnummer på startsidan. Företagsnamn, organisationsnummer och kontaktuppgifter ska vara lätta att hitta.' },
  'UT-20': { check: (d) => `Ni har en chatt (${(d.vendors || []).join(', ')}). Om den drivs av AI ska den sedan 2 augusti 2026 tala om det för besökaren.` },
  'UT-22': { check: () => 'Startsidan länkar fortfarande till EU:s plattform för tvistlösning online, som stängdes 20 juli 2025.' }
};
// Most convincing first: rules in force with clear, visible faults.
const ORDER = ['UT-01', 'UT-10', 'UT-21', 'UT-13', 'UT-12', 'UT-22', 'UT-20', 'UT-14', 'UT-17'];
const COUNT = ['', 'En sak', 'Två saker', 'Tre saker'];

export function findingLines(checks) {
  const out = [];
  for (const rule of ORDER) {
    const c = (checks || []).find((x) => x.rule === rule);
    const f = c && LINES[rule] && LINES[rule][c.result];
    const line = f ? f(c.detail || {}) : null;
    if (line) out.push(line);
  }
  return out;
}

export function draftMail({ company, website, name }, checks) {
  const lines = findingLines(checks).slice(0, 3);
  if (!lines.length) return null;
  const host = new URL(/^https?:/.test(website) ? website : 'https://' + website).hostname.replace(/^www\./, '');
  const subject = `${COUNT[lines.length]} på ${host}`;
  const body = [
    `Hej${name ? ' ' + name.split(' ')[0] : ''}!`,
    '',
    `Jag driver Untrick, som kontrollerar svenska webbutiker mot konsumentreglerna. Vi gjorde en automatisk koll av startsidan på ${host} och såg bland annat:`,
    '',
    ...lines.map((l) => `- ${l}`),
    '',
    'Vill ni ha hela genomgången? Den är gratis och omfattar även kassan och ångerflödet. Svara på det här mejlet så skickar jag resultatet inom 24 timmar.',
    '',
    'Vänliga hälsningar',
    'Anton Lindberg',
    'Untrick · untrick.eu · Alpha Lima AB',
    '',
    'Vi hittade er adress på er webbplats. Vill ni inte få fler mejl från oss räcker det att svara "nej tack".'
  ].join('\n');
  return { subject, body, count: lines.length };
}

export function followUp(stage, subject) {
  const re = subject.startsWith('Sv: ') ? subject : 'Sv: ' + subject;
  if (stage === 1) {
    return { subject: re, body: 'Hej igen!\n\nVille bara höra om ni hann se mitt mejl. Den fullständiga kollen är gratis och tar ingen tid för er. Svara "ja" så skickar jag den.\n\nVänliga hälsningar\nAnton' };
  }
  return { subject: re, body: 'Hej!\n\nSista mejlet från mig. [En mening om en regel som just börjat gälla eller en aktuell myndighetsåtgärd.] Vill ni att vi kollar hur er butik ligger till är det bara att svara.\n\nVänliga hälsningar\nAnton' };
}
