# Guides

One JSON file per guide in `content/guides/<lang>/<slug>.json` (Swedish only for now). The build turns each
file into `/guider/<slug>/` and lists it on `/guider/`, in the sitemap and in `llms.txt`.

```json
{
  "slug": "url-name-without-aao",
  "seoTitle": "Optional. Shorter title for the browser tab and Google, when title is over about 50 characters",
  "title": "Short title that matches what shop owners search for",
  "short": "Two or three words, used in the links on the home page",
  "description": "One or two sentences for Google (under 160 characters).",
  "rules": ["UT-01"],
  "published": "YYYY-MM-DD",
  "updated": "YYYY-MM-DD",
  "lead": "The answer in two sentences: what applies, since when, and for whom.",
  "sections": [
    { "heading": "...", "body": ["paragraph", "paragraph"] },
    { "heading": "...", "list": ["item", "item"] }
  ],
  "sources": [{ "title": "Name of the law, decision or article", "url": "https://..." }]
}
```

## Rules for every guide

- Swedish, "ni" form, plain words, sentences under 25 words. Requirements stated firmly ("Ni ska ...").
- Every fact comes from a source in `sources`, preferably the law (riksdagen.se), the government bill
  (regeringen.se), the authority (Konsumentverket, IMY, PTS) or EU law (eur-lex.europa.eu). Open the page
  before you cite it.
- Say what is not required as well as what is, so shops do not over-fix.
- Include a "Checklista" section and end with a short "Kolla er egen sajt" section.
- Never claim the guide is reviewed by a lawyer, and never name our legal advisers. Their approval covers
  the checklist, not the guides. The template adds a disclaimer.
- Link the Untrick rule IDs in `rules` (see the checklist).
- Run `npm run check` before opening a PR. A guide is published only when Anton merges the PR.
