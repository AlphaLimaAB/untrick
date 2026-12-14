// HTML templates. Layout only: all visible text comes from content/<lang>.json.
// Every text value passes through esc() so content files can never inject HTML.

export function esc(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Hand-drawn marker shapes (decoration only, hidden from screen readers).
const CIRCLE = '<svg aria-hidden="true" focusable="false" viewBox="0 0 300 90" preserveAspectRatio="none"><path d="M150 6 C 60 4, 6 20, 8 46 C 10 74, 90 86, 168 84 C 250 82, 296 62, 292 38 C 288 14, 220 4, 120 10" stroke="#E0301E" stroke-width="5" fill="none" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>';
const UNDERLINE = '<svg aria-hidden="true" focusable="false" viewBox="0 0 120 20" preserveAspectRatio="none"><path d="M3 12 C 40 6, 80 5, 117 10" stroke="#E0301E" stroke-width="5" fill="none" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>';
const ICON_MENU = '<svg class="i-open" aria-hidden="true" focusable="false" width="26" height="20" viewBox="0 0 26 20"><path d="M1 2h24M1 10h24M1 18h24" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>';
const ICON_CLOSE = '<svg class="i-close" aria-hidden="true" focusable="false" width="22" height="22" viewBox="0 0 22 22"><path d="M2 2l18 18M20 2L2 20" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>';

const marked = (before, mark, after, shape = CIRCLE, cls = 'mark') =>
  `${esc(before)}<span class="${cls}">${esc(mark)}${shape}</span>${esc(after)}`;

// Self-hosted, cookie-free GoatCounter (see AGENTS.md). Nothing loads when content/site.json has no analytics.
const analyticsTag = (site) => (site.analytics && site.analytics.endpoint
  ? `<script data-goatcounter="${esc(site.analytics.endpoint)}" async src="${esc(site.analytics.script)}"></script>\n`
  : '');

function layout({ site, t, lang, title, description, body, paths, alt, page, head = '', single = false }) {
  const canonical = site.baseUrl ? `<link rel="canonical" href="${esc(site.baseUrl + paths[page])}">` : '';
  // Pages that exist in one language only (the Swedish guides) get no hreflang pair.
  const alternates = site.baseUrl && !single
    ? `<link rel="alternate" hreflang="${lang}" href="${esc(site.baseUrl + paths[page])}">\n<link rel="alternate" hreflang="${alt.lang}" href="${esc(site.baseUrl + alt.paths[page])}">`
    : '';
  // Open Graph: title, text and picture when a page is shared on LinkedIn, Slack, Facebook and similar.
  const openGraph = site.baseUrl ? `<meta property="og:type" content="${page === 'guide' ? 'article' : 'website'}">
<meta property="og:site_name" content="${esc(site.name)}">
<meta property="og:locale" content="${lang === 'sv' ? 'sv_SE' : 'en_GB'}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(site.baseUrl + paths[page])}">
<meta property="og:image" content="${esc(`${site.baseUrl}/assets/og-${lang}.png`)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(t.meta.ogImageAlt)}">
<meta name="twitter:card" content="summary_large_image">` : '';
  const contact = `<a href="${paths.contact}">${esc(t.menu.contact)}</a>`;
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${canonical}
${alternates}
${openGraph}
<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/assets/fonts/archivo-latin-wght.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/styles.css">
<script>document.documentElement.classList.add('js');</script>
${head}</head>
<body>
<a class="skip" href="#main">${esc(t.ui.skip)}</a>
<header class="top">
  <details class="menu">
    <summary aria-label="${esc(t.ui.menu)}">${ICON_MENU}${ICON_CLOSE}</summary>
    <nav class="menu-panel" aria-label="${esc(t.ui.menu)}">
      <a href="${paths.home}">${esc(t.menu.cta)}</a>
      <a href="${paths.how}">${esc(t.menu.how)}</a>${paths.guides ? `
      <a href="${paths.guides}">${esc(t.menu.guides)}</a>` : ''}
      <a href="${paths.pricing}">${esc(t.menu.pricing)}</a>
      <a href="${paths.faq}">${esc(t.menu.faq)}</a>
      ${contact}
      <a class="lang" href="${single ? alt.paths.home : alt.paths[page]}" hreflang="${alt.lang}" lang="${alt.lang}">${esc(t.ui.otherLanguage)}</a>
    </nav>
  </details>
  <a class="logo" href="${paths.home}"><span class="un">un${UNDERLINE}</span>trick</a>
</header>
<main id="main">
${body}
</main>
<footer class="foot">
  <p>${esc(t.footer.serviceBy)} ${esc(site.company.name)} · ${esc(t.footer.orgNr)} ${esc(site.company.orgNr)} · <a href="${paths.privacy}">${esc(t.footer.privacy)}</a> · <a href="${paths.terms}">${esc(t.footer.terms)}</a> · <a href="${paths.accessibility}">${esc(t.footer.accessibility)}</a></p>
</footer>
${analyticsTag(site)}<script src="/assets/main.js" defer></script>
</body>
</html>
`;
}

function progress(t, step, back = true) {
  return `
    <div class="progress">
      ${back ? `<button type="button" class="back" data-back aria-label="${esc(t.ui.back)}">←</button>` : ''}
      <span class="bar"><span class="w${step === 2 ? 33 : 66}"></span></span>
      <span class="count">${esc(t.ui.step)} ${step} ${esc(t.ui.of)} 3</span>
    </div>`;
}

const ICON_YES = '<svg aria-hidden="true" focusable="false" width="20" height="20" viewBox="0 0 20 20"><path d="M3 10.5l4.5 4.5L17 5" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// Free vs monitoring vs enterprise. done = shown after a request, so the free column is already taken.
function compareTable({ t, paths, bookHref, contactHref, done }) {
  const c = t.compare;
  const cell = (v) => (v === 'yes'
    ? `<span class="yes">${ICON_YES}<span class="vh">${esc(c.yes)}</span></span>`
    : v === 'no' ? `<span class="no" aria-hidden="true">–</span><span class="vh">${esc(c.no)}</span>` : esc(v));
  const col = (i) => (c.plans[i].featured ? ' class="featured"' : '');
  const head = c.plans.map((p, i) => `
        <th scope="col"${col(i)}><span class="plan-name">${p.featured ? `<span class="mark line">${esc(p.name)}${UNDERLINE}</span>` : esc(p.name)}</span><span class="plan-price">${esc(p.price)}</span><span class="plan-tag">${esc(p.tagline)}</span></th>`).join('');
  const rows = c.rows.map((r) => `
      <tr>
        <th scope="row">${esc(r.label)}</th>${r.values.map((v, i) => `<td${col(i)}>${cell(v)}</td>`).join('')}
      </tr>`).join('');
  const free = done
    ? `<span class="taken">${ICON_YES} ${esc(c.freeDone)}</span>`
    : `<a class="btn btn-line" href="${paths.home}">${esc(c.freeCta)}</a>`;
  const ctas = [free, `<a class="btn" href="${bookHref}" data-goatcounter-click="click-monitoring">${esc(c.monitorCta)}</a>`, `<a class="btn btn-line" href="${contactHref}" data-goatcounter-click="click-enterprise">${esc(c.enterpriseCta)}</a>`];
  return `
  <section class="table-wrap" aria-label="${esc(c.title)}" tabindex="0">
    <table class="compare">
      <thead>
      <tr>
        <td></td>${head}
      </tr>
      </thead>
      <tbody>${rows}
      </tbody>
      <tfoot>
      <tr>
        <td></td>${ctas.map((x, i) => `<td${col(i)}>${x}</td>`).join('')}
      </tr>
      </tfoot>
    </table>
  </section>`;
}

// Buttons go to our own contact form (a mailto link opens whatever mail app the visitor has, often none).
// When a booking tool exists, set bookingUrl in content/site.json and the booking buttons use it instead.
const links = (site, paths) => ({
  bookHref: site.bookingUrl ? esc(site.bookingUrl) : `${paths.contact}?topic=monitoring`,
  reviewHref: site.bookingUrl ? esc(site.bookingUrl) : `${paths.contact}?topic=review`,
  contactHref: `${paths.contact}?topic=enterprise`
});

// Links to every guide on the start screen, so search engines and visitors find them from the home page.
const homeGuides = (t, paths, guides = []) => (guides.length ? `
    <nav class="home-guides" aria-label="${esc(t.guides.title)}">${esc(t.guides.homeLabel)} ${guides.map((g) => `<a href="${paths.guides}${esc(g.slug)}/">${esc(g.short || g.title)}</a>`).join(' · ')}</nav>` : '');

export function homePage({ site, t, lang, paths, alt, guides = [] }) {
  const s = t.start;
  const f = t.flow;
  const { bookHref, reviewHref, contactHref } = links(site, paths);
  const body = `
<form id="scan-form" class="flow" action="${esc(site.form.endpoint)}" method="post"
  data-scanner="${esc(site.scanner && site.scanner.endpoint ? site.scanner.endpoint : '')}"
  data-endpoint="${esc(site.form.endpoint)}"
  data-provider="${esc(site.form.provider)}"
  data-error-url="${esc(f.errorUrl)}"
  data-error-email="${esc(f.errorEmail)}"
  data-error-consent="${esc(f.errorConsent)}"
  data-error-wait="${esc(f.errorWait)}"
  data-error-network="${esc(f.errorNetwork)}">

  <section class="step start is-active" data-step="1" aria-labelledby="t-start">
    <h1 id="t-start" class="headline">${marked(s.titleBefore, s.titleMark, s.titleAfter)}</h1>
    <div class="search">
      <label class="vh" for="url">${esc(s.urlLabel)}</label>
      <input id="url" name="fi-url-website" type="text" inputmode="url" autocomplete="url" autocapitalize="off" spellcheck="false" placeholder="${esc(s.urlPlaceholder)}" required>
      <button class="btn" type="submit">${esc(s.submit)}</button>
    </div>
    <p class="note">${esc(s.note)}</p>
    <p class="areas">${esc(s.areas)}</p>${homeGuides(t, paths, guides)}
  </section>

  <section class="step panel" data-step="2" aria-labelledby="t-email">${progress(t, 2)}
    <h2 id="t-email" class="title">${esc(f.emailTitle)}</h2>
    <label class="field-label" for="email">${esc(f.emailLabel)}</label>
    <input id="email" name="fi-sender-email" type="email" autocomplete="email" placeholder="${esc(f.emailPlaceholder)}" required>
    <p class="match" id="match" hidden>✓ ${esc(f.match)}</p>
    <p class="mismatch" id="mismatch" hidden>${esc(f.mismatch)}</p>
    <div class="consent">
      <input id="consent" name="fi-checkbox-consent" type="checkbox" value="yes" required>
      <label for="consent">${esc(f.consent)} <a href="${paths.terms}">${esc(f.termsLink)}</a> · <a href="${paths.privacy}">${esc(f.privacyLink)}</a></label>
    </div>
    <button class="btn" type="submit">${esc(f.next)}</button>
  </section>

  <section class="step panel" data-step="3" aria-labelledby="t-extras">${progress(t, 3)}
    <h2 id="t-extras" class="title">${esc(f.extrasTitle)}</h2>
    <p class="muted">${esc(f.extrasIntro)}</p>
    <div class="option">
      <label for="checkout"><b>${esc(f.checkoutTitle)}</b> <span>${esc(f.checkoutBody)}</span></label>
      <input id="checkout" name="fi-checkbox-checkout" type="checkbox" value="yes">
    </div>
    <div class="option">
      <label for="testorder"><b>${esc(f.testTitle)}</b> <span>${esc(f.testBody)}</span></label>
      <input id="testorder" name="fi-checkbox-testorder" type="checkbox" value="yes">
    </div>
    <button class="btn" type="submit">${esc(f.submit)}</button>
  </section>

  <p class="error" id="form-error" role="alert" hidden></p>
</form>

<section class="done" id="thanks" tabindex="-1" aria-labelledby="t-done" hidden>
<div class="panel">
  <h2 id="t-done" class="title">${marked(f.doneTitleBefore, f.doneTitleMark, f.doneTitleAfter, UNDERLINE, 'mark line')}</h2>
  <section class="quick" id="quick" aria-labelledby="t-quick" data-i18n="${esc(JSON.stringify(f.quick))}" hidden>
    <h3 id="t-quick">${esc(f.quick.title)}</h3>
    <p class="quick-status" aria-live="polite">${esc(f.quick.running)}</p>
    <p class="score" hidden><span class="score-num"></span> <span>${esc(f.quick.scoreLabel)}</span></p>
    <ul class="quick-list"></ul>
    <p class="quick-note">${esc(f.quick.note)}</p>
  </section>
  <ol class="timeline">
    <li><span class="dot on"></span><span><b>${esc(f.doneNow)}</b> · ${esc(f.doneNowBody)}</span></li>
    <li><span class="dot"></span><span><b>${esc(f.done24)}</b> · ${esc(f.done24Body)}</span></li>
    <li data-if-testorder><span class="dot"></span><span><b>${esc(f.doneTest)}</b> · ${esc(f.doneTestBody)}</span></li>
  </ol>
  <div class="book">
    <p>${esc(f.bookText)}</p>
    <a class="btn btn-yellow" href="${reviewHref}" data-goatcounter-click="click-book-thanks">${esc(f.bookButton)}</a>
  </div>
</div>
<div class="compare-block">
  <h3>${esc(t.compare.title)}</h3>
  <p class="muted lead">${esc(t.compare.intro)}</p>
  <p class="risk">${esc(t.compare.risk)}</p>${compareTable({ t, paths, bookHref, contactHref, done: true })}
</div>
</section>`;

  return layout({ site, t, lang, paths, alt, head: site.baseUrl ? organizationLd(site) : '', page: 'home', title: t.meta.title, description: t.meta.description, body });
}

const cta = (t, paths) => `<p class="cta"><a class="btn" href="${paths.home}">${esc(t.pages.cta)}</a></p>`;

export function howPage({ site, t, lang, paths, alt }) {
  const steps = t.how.steps
    .map((x, i) => `
    <li><span class="num">${i + 1}</span><div><h2>${esc(x.title)}</h2><p>${esc(x.body)}</p></div></li>`)
    .join('');
  const checks = t.checks.items
    .map((x) => `
    <li>
      <h3>${esc(x.title)} <span class="tag ${x.status === 'now' ? 'now' : 'soon'}">${esc(x.status === 'now' ? t.checks.tagNow : t.checks.tagSoon)}</span></h3>
      <p>${esc(x.body)}</p>
    </li>`)
    .join('');
  const body = `
<div class="page">
  <h1>${esc(t.menu.how)}</h1>
  <ol class="steps-list">${steps}
  </ol>
  <h2>${esc(t.checks.title)}</h2>
  <p class="muted">${esc(t.checks.intro)}</p>
  <ul class="checks">${checks}
  </ul>
  ${cta(t, paths)}
</div>`;
  return layout({ site, t, lang, paths, alt, page: 'how', title: `${t.menu.how} – ${site.name}`, description: t.checks.intro, body });
}

export function pricingPage({ site, t, lang, paths, alt }) {
  const { bookHref, contactHref } = links(site, paths);
  const body = `
<div class="page wide">
  <h1>${esc(t.compare.title)}</h1>
  <p class="muted lead">${esc(t.compare.intro)}</p>
  <p class="risk">${esc(t.compare.risk)}</p>${compareTable({ t, paths, bookHref, contactHref, done: false })}
</div>`;
  return layout({ site, t, lang, paths, alt, page: 'pricing', title: `${t.menu.pricing} – ${site.name}`, description: t.compare.intro, body });
}

export function faqPage({ site, t, lang, paths, alt }) {
  const items = t.faq.items
    .map((x) => `
  <details>
    <summary>${esc(x.q)}</summary>
    <p>${esc(x.a)}</p>
  </details>`)
    .join('');
  const body = `
<div class="page faq">
  <h1>${esc(t.faq.title)}</h1>${items}
  ${cta(t, paths)}
</div>`;
  // FAQPage data repeats the visible questions and answers word for word, for search engines and AI answers.
  const head = site.baseUrl ? ld({
    '@context': 'https://schema.org', '@type': 'FAQPage', inLanguage: lang, url: site.baseUrl + paths.faq,
    mainEntity: t.faq.items.map((x) => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a } }))
  }) : '';
  return layout({ site, t, lang, paths, alt, head, page: 'faq', title: `${t.faq.title} – ${site.name}`, description: t.faq.description, body });
}

export function contactPage({ site, t, lang, paths, alt }) {
  const c = t.contact;
  const topics = c.topics
    .map((x) => `
      <label class="radio"><input type="radio" name="fi-radio-topic" value="${esc(x.value)}" required> ${esc(x.label)}</label>`)
    .join('');
  const body = `
<div class="page">
  <h1>${esc(c.title)}</h1>
  <p class="muted">${esc(c.intro)}</p>
  <form id="contact-form" class="contact-form" action="${esc(site.form.endpoint)}" method="post"
    data-endpoint="${esc(site.form.endpoint)}" data-provider="${esc(site.form.provider)}"
    data-scanner="${esc(site.scanner && site.scanner.endpoint ? site.scanner.endpoint : '')}"
    data-error-topic="${esc(c.errorTopic)}" data-error-email="${esc(t.flow.errorEmail)}"
    data-error-consent="${esc(t.flow.errorConsent)}" data-error-network="${esc(t.flow.errorNetwork)}" data-error-wait="${esc(t.flow.errorWait)}">
    <input type="hidden" name="fi-text-form" value="contact">
    <fieldset>
      <legend class="field-label">${esc(c.topicLabel)}</legend>
${topics}
    </fieldset>
    <label class="field-label" for="c-email">${esc(t.flow.emailLabel)}</label>
    <input id="c-email" name="fi-sender-email" type="email" autocomplete="email" placeholder="${esc(t.flow.emailPlaceholder)}" required>
    <label class="field-label" for="c-site">${esc(c.websiteLabel)}</label>
    <input id="c-site" name="fi-text-website" type="text" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="${esc(t.start.urlPlaceholder)}">
    <label class="field-label" for="c-message">${esc(c.messageLabel)}</label>
    <textarea id="c-message" name="fi-text-message" rows="4" maxlength="2000"></textarea>
    <div class="consent">
      <input id="c-consent" name="fi-checkbox-consent" type="checkbox" value="yes" required>
      <label for="c-consent">${esc(c.consent)} <a href="${paths.privacy}">${esc(t.flow.privacyLink)}</a></label>
    </div>
    <button class="btn" type="submit">${esc(c.submit)}</button>
    <p class="error" id="contact-error" role="alert" hidden></p>
  </form>
  <p class="contact-done" id="contact-done" tabindex="-1" hidden>${esc(c.done)}</p>
  <p class="muted">${esc(c.orEmail)} <a href="mailto:${esc(site.contactEmail)}">${esc(site.contactEmail)}</a></p>
</div>`;
  return layout({ site, t, lang, paths, alt, page: 'contact', title: `${c.title} – ${site.name}`, description: c.intro, body });
}

// Legal and information pages share one layout: title, optional notice, sections, last updated.
function textPage({ site, t, lang, paths, alt }, key) {
  const p = t[key];
  const sections = p.sections
    .map((s) => `
  <h2>${esc(s.heading)}</h2>${[].concat(s.body).map((b) => `
  <p>${esc(b)}</p>`).join('')}`)
    .join('');
  const body = `
<div class="page legal">
  <h1>${esc(p.title)}</h1>${p.draftNotice ? `
  <p class="notice">${esc(p.draftNotice)}</p>` : ''}${p.intro ? `
  <p>${esc(p.intro)}</p>` : ''}${sections}
  <p class="muted">${esc(p.updated)}</p>
</div>`;
  return layout({ site, t, lang, paths, alt, page: key, title: `${p.title} – ${site.name}`, description: p.description || p.title, body });
}
export const termsPage = (args) => textPage(args, 'terms');
export const accessibilityPage = (args) => textPage(args, 'accessibility');

export function privacyPage({ site, t, lang, paths, alt }) {
  const p = t.privacy;
  const sections = p.sections
    .map((s) => `
  <h2>${esc(s.heading)}</h2>
  <p>${esc(s.body)}</p>`)
    .join('');
  const body = `
<div class="page legal">
  <h1>${esc(p.title)}</h1>
${p.draftNotice ? `  <p class="notice">${esc(p.draftNotice)}</p>` : ''}${sections}
</div>`;
  return layout({ site, t, lang, paths, alt, page: 'privacy', title: `${p.title} – ${site.name}`, description: p.title, body });
}

// Structured data (JSON-LD) for search engines and AI answers. JSON is escaped for safe use inside <script>.
const ld = (obj) => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>\n`;
export const organizationLd = (site) => ld({
  '@context': 'https://schema.org', '@type': 'Organization', name: site.name, url: site.baseUrl,
  legalName: site.company.name, email: site.contactEmail, identifier: site.company.orgNr,
  address: { '@type': 'PostalAddress', streetAddress: 'Näckrosvägen 5', postalCode: '181 61', addressLocality: 'Lidingö', addressCountry: 'SE' }
});

export function guidesIndexPage({ site, t, lang, paths, alt, guides }) {
  const g = t.guides;
  const list = guides.map((x) => `
  <li><a href="${paths.guides}${esc(x.slug)}/">${esc(x.title)}</a><p class="muted">${esc(x.description)}</p></li>`).join('');
  const body = `
<div class="page legal guides">
  <h1>${esc(g.title)}</h1>
  <p>${esc(g.intro)}</p>
  <ul class="guide-list">${list}
  </ul>
  <p><a class="btn" href="${paths.home}">${esc(g.cta)}</a></p>
</div>`;
  return layout({ site, t, lang, paths, alt, page: 'guides', single: true, title: `${g.title} – ${site.name}`, description: g.description, body });
}

export function guidePage({ site, t, lang, paths, alt, guide, guides = [] }) {
  const g = t.guides;
  const url = `${paths.guides}${guide.slug}/`;
  const others = guides.filter((x) => x.slug !== guide.slug);
  const more = others.length ? `
  <nav class="page more-guides" aria-labelledby="t-more">
    <h2 id="t-more">${esc(g.more)}</h2>
    <ul class="guide-list">${others.map((x) => `
      <li><a href="${paths.guides}${esc(x.slug)}/">${esc(x.title)}</a><p class="muted">${esc(x.description)}</p></li>`).join('')}
    </ul>
  </nav>` : '';
  const sections = guide.sections.map((s) => `
  <h2>${esc(s.heading)}</h2>${(s.body || []).map((b) => `
  <p>${esc(b)}</p>`).join('')}${s.list ? `
  <ul>${s.list.map((li) => `<li>${esc(li)}</li>`).join('')}</ul>` : ''}`).join('');
  const body = `
<article class="page legal guide">
  <p class="muted"><a href="${paths.guides}">${esc(g.back)}</a></p>
  <h1>${esc(guide.title)}</h1>
  <p class="lead-strong">${esc(guide.lead)}</p>${sections}
  <p><a class="btn" href="${paths.home}">${esc(g.cta)}</a></p>
  <h2>${esc(g.sources)}</h2>
  <ul>${guide.sources.map((x) => `<li><a href="${esc(x.url)}" rel="noopener">${esc(x.title)}</a></li>`).join('')}</ul>
  <p class="muted">${esc(g.rules)}: ${esc(guide.rules.join(', '))} · ${esc(g.updated)} ${esc(guide.updated)}. ${esc(g.disclaimer)}</p>
</article>${more}`;
  const head = site.baseUrl ? ld({
    '@context': 'https://schema.org', '@type': 'Article', headline: guide.title, description: guide.description, inLanguage: lang,
    datePublished: guide.published, dateModified: guide.updated, mainEntityOfPage: site.baseUrl + url,
    author: { '@type': 'Organization', name: site.name, url: site.baseUrl }, publisher: { '@type': 'Organization', name: site.company.name }
  }) : '';
  return layout({ site, t, lang, paths: { ...paths, guide: url }, alt, page: 'guide', single: true, head, title: `${guide.seoTitle || guide.title} – ${site.name}`, description: guide.description, body });
}
