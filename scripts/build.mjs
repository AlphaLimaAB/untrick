// Builds the static site into dist/. Uses only Node built-ins (no npm install needed to deploy).
// Usage: node scripts/build.mjs
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readdirSync } from 'node:fs';
import { homePage, howPage, pricingPage, faqPage, contactPage, privacyPage, termsPage, accessibilityPage, guidesIndexPage, guidePage } from '../src/templates.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const readJson = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));

const site = readJson('content/site.json');

// Replace {name}, {company}, {orgNr}, {address} in every string of a content tree.
function fill(value) {
  if (typeof value === 'string') {
    return value
      .replaceAll('{name}', site.name)
      .replaceAll('{company}', site.company.name)
      .replaceAll('{orgNr}', site.company.orgNr)
      .replaceAll('{address}', site.company.address);
  }
  if (Array.isArray(value)) return value.map(fill);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fill(v)]));
  }
  return value;
}

const homePath = (lang) => (lang === site.defaultLanguage ? '/' : `/${lang}/`);
const pathsFor = (lang, t) => { // eslint-disable-line
  const home = homePath(lang);
  return {
    home,
    how: `${home}${t.pages.how.slug}/`,
    pricing: `${home}${t.pages.pricing.slug}/`,
    faq: `${home}${t.pages.faq.slug}/`,
    contact: `${home}${t.contact.slug}/`,
    privacy: `${home}${t.privacy.slug}/`,
    terms: `${home}${t.terms.slug}/`,
    accessibility: `${home}${t.accessibility.slug}/`,
    // Guides exist only in languages that have a guides section (Swedish first)
    ...(t.guides && guidesFor(lang).length ? { guides: `${home}${t.guides.slug}/` } : {})
  };
};

// Guides: content/guides/<lang>/*.json, newest first.
const guidesFor = (lang) => {
  const dir = join(root, 'content/guides', lang);
  let files = [];
  try { files = readdirSync(dir).filter((f) => f.endsWith('.json')); } catch (e) { return []; }
  return files.map((f) => fill(JSON.parse(readFileSync(join(dir, f), 'utf8')))).sort((a, b) => b.published.localeCompare(a.published) || a.title.localeCompare(b.title));
};

function write(path, html) {
  const file = join(dist, path, 'index.html');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(join(root, 'src/assets'), join(dist, 'assets'), { recursive: true });

const texts = Object.fromEntries(site.languages.map((lang) => [lang, fill(readJson(`content/${lang}.json`))]));
const allPaths = Object.fromEntries(site.languages.map((lang) => [lang, pathsFor(lang, texts[lang])]));
const templates = { home: homePage, how: howPage, pricing: pricingPage, faq: faqPage, contact: contactPage, privacy: privacyPage, terms: termsPage, accessibility: accessibilityPage };

const pages = [];
const lastmod = {}; // path -> YYYY-MM-DD, for pages whose content carries a date (the guides)
for (const lang of site.languages) {
  const altLang = site.languages.find((l) => l !== lang);
  const args = { site, t: texts[lang], lang, paths: allPaths[lang], alt: { lang: altLang, paths: allPaths[altLang] } };
  const guides = allPaths[lang].guides ? guidesFor(lang) : [];
  for (const [page, render] of Object.entries(templates)) {
    write(allPaths[lang][page], render({ ...args, guides }));
    pages.push(allPaths[lang][page]);
  }
  if (guides.length) {
    write(allPaths[lang].guides, guidesIndexPage({ ...args, guides }));
    pages.push(allPaths[lang].guides);
    lastmod[allPaths[lang].guides] = guides.map((g) => g.updated).sort().at(-1);
    for (const guide of guides) {
      const p = `${allPaths[lang].guides}${guide.slug}/`;
      write(p, guidePage({ ...args, guide, guides }));
      pages.push(p);
      lastmod[p] = guide.updated;
    }
  }
}

// A short plain-text summary for AI assistants (llmstxt.org).
{
  const sv = texts[site.defaultLanguage];
  const guideLines = guidesFor(site.defaultLanguage).map((g) => `- [${g.title}](${site.baseUrl || ''}${allPaths[site.defaultLanguage].guides}${g.slug}/): ${g.description}`);
  writeFileSync(join(dist, 'llms.txt'), [
    `# ${site.name}`, '',
    `> ${site.name} kontrollerar svenska e-handelssajter mot konsumentreglerna: ångerknappen, priser och rabatter, kassan, cookies och spårning, tillgänglighet, miljöpåståenden, produktsäkerhet, AI-chattar och villkor. Gratis koll med resultat i mejlen inom 24 timmar, och bevakning varje vecka för 1 500 kr/mån. En tjänst från ${site.company.name}, org.nr ${site.company.orgNr}.`, '',
    '## Sidor', '',
    `- [Gör en koll](${site.baseUrl || ''}/): ${sv.meta.description}`,
    `- [Så funkar det](${site.baseUrl || ''}${allPaths[site.defaultLanguage].how})`,
    `- [Jämför planer](${site.baseUrl || ''}${allPaths[site.defaultLanguage].pricing})`,
    `- [Vanliga frågor](${site.baseUrl || ''}${allPaths[site.defaultLanguage].faq})`,
    `- [Avtalsvillkor](${site.baseUrl || ''}${allPaths[site.defaultLanguage].terms})`, '',
    ...(guideLines.length ? ['## Guider', '', ...guideLines, ''] : [])
  ].join('\n'));
}

writeFileSync(join(dist, 'robots.txt'), `User-agent: *\nAllow: /\n${site.baseUrl ? `Sitemap: ${site.baseUrl}/sitemap.xml\n` : ''}`);
if (site.baseUrl) {
  const urls = pages.map((p) => `  <url><loc>${site.baseUrl}${p}</loc>${lastmod[p] ? `<lastmod>${lastmod[p]}</lastmod>` : ''}</url>`).join('\n');
  writeFileSync(join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
}

console.log(`Built ${pages.length} pages into dist/: ${pages.join(', ')}`);
