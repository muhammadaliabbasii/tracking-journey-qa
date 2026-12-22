# Tracking Journey QA — Consent Mode Checker, GTM Checker, Tracking QA

Free tool by **Muhammad Ali Abbasi** — [muhammadaliabbasi.com](https://muhammadaliabbasi.com)

Your consent banner looks fine. GTM is installed. But conversions silently
dropped and spend kept running. This happens every week, and AI-built sites
and AI-generated GTM setups make it worse: everything *looks* installed,
nothing actually arrives.

Tracking Journey QA checks the public tracking signals on a page and gives
you an honest verdict per check — **pass / fail / partial / not tested** —
with evidence and a fix. It also generates the full manual journey checklist
for the steps only a human in a real browser can prove.

For every kind of business: e-commerce, lead generation, local services,
SaaS, agencies, real estate, education, restaurants, creators.

## What it checks

- **Tags** — GTM container (and duplicate installs), GA4 ID, legacy UA still
  present, Meta Pixel, TikTok, LinkedIn
- **Consent Mode** — `gtag('consent','default', …)` in page code, Consent
  Mode v2 fields (`ad_user_data`, `ad_personalization`), pre-granted defaults,
  known CMP hints (Cookiebot, OneTrust, CookieYes, Complianz, iubenda…)
- **Data layer** — initialization before GTM, push calls, your expected
  events
- **Conversion paths** — form, WhatsApp link, click-to-call
- **Attribution** — do `gclid` / `fbclid` / UTMs survive the redirect chain?
- **Expected setup** — compare found IDs against your config; missing in
  static HTML is labelled *partial*, never an invented fail
- **Server-side hints** — first-party measurement subdomains, labelled
  *partial*: a hint, not proof of delivery

## Honest limits

A CLI reading public HTML cannot prove server-side delivery, what fires
after a consent click, or browser/server deduplication. That is exactly why
the tool generates a **journey checklist**: ad click → consent reject →
consent accept → form/WhatsApp/call → GA4 DebugView → Google Ads conversion
→ Meta Events Manager `event_id` dedupe → CRM/offline. Work it top to
bottom with Tag Assistant open and mark each step with evidence.

## Quick start

Requires Node.js 18+. Zero dependencies, nothing to install.

```bash
node src/checker.js https://your-landing-page.com --test-click-ids --checklist --out reports
```

Options:

- `--test-click-ids` — adds a test `gclid` + UTM and verifies they survive
  redirects to the final URL
- `--config examples/sample-config.json` — your expected GTM/GA4/pixel IDs
  and event names, compared against what is found
- `--checklist` — also writes `journey-checklist.html`
- `--out <dir>` — where `tracking-report.html` and `tracking-report.json` go

Exit code is `2` when any check fails, so it fits in CI or a weekly cron.

## Reading the report

- **PASS** — evidence found in the page.
- **FAIL** — evidence shows it is broken or missing where it must be.
- **PARTIAL** — a hint or a maybe; verify at runtime before trusting it.
- **NOT TESTED** — public HTML cannot answer this. Excluded from the score,
  never counted as a pass.

Only run it against sites you own or manage.

## Tests

```bash
node tests/run-tests.js
```

## Feedback

This tool exists because tracking breaks quietly and people find out weeks
later. Your feedback decides what gets checked next.

- **Wrong verdict on your site?** Open a GitHub Issue with the bug template
  and the report snippet. Never paste tokens.
- **Missing a check?** Open a feature request describing the silent failure
  you want to catch.
- **It caught a real break?** A star helps other marketers find it.

## License and credit

MIT License — free to use, modify and share, including commercial use in
your own business or client work. All I ask is a small credit: keep the
copyright notice and a link to [muhammadaliabbasi.com](https://muhammadaliabbasi.com).

Created by **Muhammad Ali Abbasi**, performance marketing consultant,
founder of MA Creative Agency.
