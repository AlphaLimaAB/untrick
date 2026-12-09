# Untrick instant-check scanner

A small HTTP service that opens a shop's home page in headless Chromium and runs automatic
checks: UT-01, UT-10, UT-12, UT-13, UT-14, UT-17, UT-21 (tracking before consent), and UT-20
(chat widget) and UT-22 (ODR link) when found. It runs on
Anton's Raspberry Pi in Docker and is public at `https://betting-pi.tail689e03.ts.net/scan`
through Tailscale Funnel.

| Endpoint | What it does |
| --- | --- |
| `POST /scan` `{"url": "dinbutik.se"}` | Queues a scan, returns `{id}`. Only from untrick.eu (CORS), 10 per IP per hour. |
| `GET /scan/<id>?email=…` | Status; checks and score only when the email's domain matches the site. |
| `GET /scan/health` | Queue status. |

## Safety

- Blocks private, loopback, link-local, CGNAT/Tailscale and multicast addresses, both for the
  start URL and for every request the browser makes.
- `untrick-scanner-firewall` adds host firewall rules so the container cannot reach the home
  network, the Tailscale network or the Pi's own services, whatever the code does.
- Runs as a non-root user, read-only file system, no capabilities, one scan at a time, hard
  timeouts. Instant checks are forgotten after two hours; nothing personal is stored.

## Customer mode (monitoring for paying customers)

When `/srv/untrick-scanner/data` is mounted at `/data`, the scanner also keeps customer sites:

- **Scheduled scans.** Active sites are scanned every 7 days by default, at night (01:00–06:59
  Stockholm time, `SCAN_HOURS`). Instant checks from the website always go first.
- **Evidence.** Every scheduled scan saves `first-screen.png`, `full-page.jpg` and `result.json`
  (with SHA-256 hashes) in `data/evidence/<site>/<date>_<scan>/`. The database stores the hash of
  `result.json`, so a later change to the evidence can be detected.
- **Findings register.** One row per site, rule and place. The automatic checks update it:
  - a problem seen for the first time is **New**; seen again, **Open**;
  - a pass marks **New/Open/Reopened** findings **Fixed**;
  - a problem on a **Fixed** finding makes it **Reopened**;
  - an unknown result never changes a status;
  - **Accepted risk** is only set by hand and stays until the problem is gone.
  Manual results (checkout, terms, product pages) go in with `record` and follow the same rules.
- **Deeper scheduled scans.** Each scheduled scan also opens up to 5 product pages (product safety
  details, UT-19, and prices) and up to 4 terms pages (terms, returns, privacy, delivery).
- **Price history.** Every night the tracked product pages (up to 20 per site) are read again. With
  20+ days of our own history, a reduced price whose reference is above the lowest price we recorded
  in the 30 days before is a UT-03 finding, with a dated screenshot.
- **Terms change log.** Terms pages are kept as dated text; a change shows in `alerts` and `summary`.
- **Campaign mode.** Campaign words or many reduced prices on the front page mean daily scans for
  7 days; Singles Day, Black Week and Christmas to New Year are always daily.
- **Markets.** Detected at each scan from language versions (hreflang), country links, the domain and
  product currencies, unless set by hand. Used by the monthly enforcement watch.
- **No HTTP endpoints.** It is managed on the Pi with `docker exec`, so nothing new is exposed.

```bash
alias ut='docker exec untrick-scanner node admin.mjs'
ut add dinbutik.se --company "Din Butik AB"     # baseline scan within a minute
ut set dinbutik-se status Active                # weekly scans from now on
ut record dinbutik-se UT-02 Checkout fail --severity High --saw "Insurance pre-ticked"
ut finding dinbutik-se UT-14 "Front page" status "Accepted risk"
ut alerts 7                                     # new, reopened, fixed, terms changed, campaigns, failing
ut prices dinbutik-se                           # our price history
ut pages dinbutik-se                            # terms pages we keep copies of
ut set dinbutik-se markets SE,NO                # override detected markets ("auto" to detect again)
ut summary dinbutik-se 2026-12                  # Markdown for the monthly report
ut register dinbutik-se --tsv                   # paste into the tracker's Register sheet
```

**Backup.** `ut backup` writes a consistent copy of the database to `data/backup/` (the last 30 are kept).
On Anton's Mac, `mac-backup/untrick-backup.sh` runs every day at 12:15 (or when the Mac wakes) from the
LaunchAgent `eu.untrick.backup`. It makes that copy and pulls `data/` to iCloud Drive, in
`Business/Untrick/Scanner backup`. Nothing is deleted in iCloud. Log: `~/Library/Logs/untrick-backup.log`.

## Admin page and leads

- **Admin page** at `https://betting-pi.tail689e03.ts.net:8443/`, served by `tailscale serve`, so it is
  reachable only from devices in Anton's tailnet; it is not on Funnel. Shows open leads, alerts, customers,
  findings (change status, severity and notes), manual results, scans with evidence, price history, terms pages
  and the monthly summary. Every form carries a token, and every request must carry Tailscale's login header.
  `ADMIN_LOGINS` in `/etc/untrick-scanner.env` can limit it to named tailnet logins.
- **Leads.** After a successful Forminit submission, the website also posts a copy to `/scan/lead`
  (only from untrick.eu, 5 per IP and hour, duplicates within 10 minutes ignored). With Forminit Pro, the
  signed webhook `/scan/hook` can be used instead (`FORMINIT_SECRET` in `/etc/untrick-scanner.env`).
  Either way only what the work needs is stored: website, email, language, checkout permission, test order, topic and
  message. IP address, browser and location are dropped. Email and message are removed after 12 months.
- **Bounced prospect mail.** Mark the prospect **Bounced** (button on its page, or `ut prospect bounced <id>`).
  Follow-ups stop and the address goes on the prospect's bounced list, so it is never used again. The Monday
  prospect run lists them (`ut prospects bounced`) and looks for another address the shop publishes on its own
  site: `ut prospect email <id> <address> --source <URL>`. A new address puts the prospect back to **New**.
- **Free checks from outreach.** When a prospect replies and wants the full check, press **Start free check** on
  the prospect page (or `ut prospect check <host> --checkout --received "2026-12-09 19:10"`). It becomes a lead
  like a website request, with the 24-hour deadline counted from the reply, and the prospect moves to Replied.
- **Test order and addendum.** When a shop replies with its test order number, save it on the lead (or
  `ut lead <id> testorder 123456`). The withdrawal check (UT-02) is then due as an addendum within 24 hours; it
  shows in the Overview's to-do list and in `ut alerts` until you press **Mark addendum sent** (`ut lead <id> addendum sent`).
  Deadlines on the admin page are in Stockholm time.
- **Results of a free check.** On the lead, upload the findings CSV that comes with the scan (or the tracker's Findings
  sheet downloaded as CSV; comma, semicolon and UTF-8 or Latin-1 all work). Pasting the rows still works too. Give the
  scan ID when the file holds several scans. Checkout permission and test order can be corrected on the lead. The lead then shows the score per area and overall, worked out as the
  checklist's Score section says, the counts per severity and every finding; the leads list shows the score too.
  The date the lead is first marked **Results sent** is kept.
- **From lead to customer.** **Make this a customer** (or `ut lead <id> customer`) adds the site with status Onboarding,
  runs a baseline scan and brings the free check's failures and observations into the findings register (source
  "Free check"). UT-10, UT-13 and UT-21 go under Front page, UT-19 under Product pages and UT-22 under Terms pages,
  where the scheduled scans check the same thing and can mark them Fixed; the rest go under "Free check" and are
  closed by hand. A prospect behind the lead moves to Customer.

## Studies (the top-100 study)

- **What it does.** A study checks a list of shops once each with the automatic front-page checks (the same as the
  instant check), from the Pi in Sweden, and keeps a dated screenshot, the full page and `result.json` (with its
  SHA-256) under `data/evidence/study-<id>/`. Nothing goes into the customers' findings register.
- **Pace.** One shop a minute, and only when no other scan waits, so instant checks and customers always go first.
  100 shops take about two hours.
- **Admin page → Studies.** Create a study, paste the shops (one web address per line, optionally a comma and the
  company), follow the progress, and read the results per rule: how many shops a check flags, of how many it could
  be measured on, with a draft Swedish sentence ("X av N ...") and, per rule, which shops with a link to the screenshot.
  **Summary as CSV** has no shop names; **Every shop as CSV** is internal.
- **Before publishing:** the wording is reviewed by the legal partner and every number is checked against the
  screenshots. The draft sentences are a starting point, not approved text.
- **Command line:** `ut studies`, `ut study new top100-2027-01 --name "Top 100, January 2027"`,
  `ut study add top100-2027-01 elgiganten.se cdon.se ...`, `ut study results top100-2027-01 [--tsv]`, `ut study retry top100-2027-01`.

## Deploy or update (on the Pi)

```bash
curl -fsSL https://codeload.github.com/AlphaLimaAB/untrick/tar.gz/main | tar xz --strip-components=2 -C ~/untrick-scanner untrick-main/scanner
cd ~/untrick-scanner && sudo sh install.sh
sudo tailscale funnel --bg --set-path=/scan http://127.0.0.1:8090   # first install only
```
