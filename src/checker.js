#!/usr/bin/env node
/*
 * Tracking Journey QA — consent mode checker, GTM checker, tracking QA
 * Copyright (c) 2026 Muhammad Ali Abbasi — https://muhammadaliabbasi.com
 * License: MIT — free to use, including commercial use. Please keep the credit.
 * Author signature: MAA-TJQA-2026-9R4M7 (Muhammad Ali Abbasi, MA Creative Agency)
 *
 * Public-signal checker: fetches a page you own/manage and checks what is
 * visible in its HTML. It cannot prove server-side delivery or what fires
 * after consent clicks — those steps are in the generated journey checklist.
 * This tool sends no data anywhere except fetching the URL you give it.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const AUTHOR = {
  name: 'Muhammad Ali Abbasi',
  agency: 'MA Creative Agency',
  website: 'https://muhammadaliabbasi.com',
  signatureId: 'MAA-TJQA-2026-9R4M7',
  license: 'MIT (free to use, including commercial use — please keep the credit)'
};
function creditLine() {
  return 'Tracking Journey QA by ' + AUTHOR.name + ' (' + AUTHOR.agency + ') — ' +
    AUTHOR.website + ' | Signature: ' + AUTHOR.signatureId + ' | License: ' + AUTHOR.license;
}

/* ---------- pure helpers (tested) ---------- */
function uniq(arr) { return Array.from(new Set(arr)); }
function countOccurrences(haystack, needle) {
  if (!needle) return 0;
  return haystack.split(needle).length - 1;
}
function extractIds(html, regex) {
  const found = [];
  let m;
  const re = new RegExp(regex.source, 'g');
  while ((m = re.exec(html)) !== null) found.push(m[1] || m[0]);
  return found;
}
function extractTags(html) {
  const gtm = extractIds(html, /\b(GTM-[A-Z0-9]{4,})\b/);
  const ga4 = extractIds(html, /\b(G-[A-Z0-9]{6,})\b/);
  const ua = extractIds(html, /\b(UA-\d+-\d+)\b/);
  const metaPixel = extractIds(html, /fbq\(\s*['"]init['"]\s*,\s*['"](\d{6,})['"]/);
  const tiktok = extractIds(html, /ttq\.load\(\s*['"]([A-Z0-9]{10,})['"]/);
  const linkedin = extractIds(html, /_linkedin_partner_id\s*=\s*['"]?(\d{5,})/);
  return {
    gtm: { all: gtm, unique: uniq(gtm) },
    ga4: { all: ga4, unique: uniq(ga4) },
    ua: { all: ua, unique: uniq(ua) },
    metaPixel: { all: metaPixel, unique: uniq(metaPixel) },
    tiktok: { all: tiktok, unique: uniq(tiktok) },
    linkedin: { all: linkedin, unique: uniq(linkedin) }
  };
}
function duplicatesOf(tagGroup) {
  // Same ID installed more than once can double-fire. Note: GTM ID appears
  // in both script and noscript iframe on a correct install, so callers
  // pass a threshold: >2 mentions of one GTM ID is suspicious.
  return tagGroup.unique.filter(id => countOccurrences(tagGroup.all.join(' '), id) > 1);
}
function parseConsent(html) {
  const result = { hasDefault: false, hasUpdate: false, defaults: {}, v2Fields: false };
  const re = /gtag\(\s*['"]consent['"]\s*,\s*['"](default|update)['"]\s*,\s*\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const kind = m[1];
    const body = m[2];
    if (kind === 'default') {
      result.hasDefault = true;
      ['ad_storage', 'analytics_storage', 'ad_user_data', 'ad_personalization',
       'functionality_storage', 'personalization_storage', 'security_storage']
        .forEach(key => {
          const km = body.match(new RegExp(key + "\\s*:\\s*['\"](granted|denied)['\"]"));
          if (km) result.defaults[key] = km[1];
        });
      result.v2Fields = 'ad_user_data' in result.defaults && 'ad_personalization' in result.defaults;
    } else {
      result.hasUpdate = true;
    }
  }
  // Some CMPs set consent via dataLayer or their own API — note presence.
  result.cmpHints = uniq(extractIds(html,
    /(cookiebot|onetrust|cookieyes|complianz|iubenda|usercentrics|termly)/i)
    .map(s => s.toLowerCase()));
  return result;
}
function checkRedirectParams(inputUrl, finalUrl) {
  const keys = ['gclid', 'fbclid', 'ttclid', 'msclkid',
    'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];
  let input, final;
  try { input = new URL(inputUrl); final = new URL(finalUrl); }
  catch (e) { return { tested: false, preserved: [], lost: [] }; }
  const present = keys.filter(k => input.searchParams.has(k));
  if (!present.length) return { tested: false, preserved: [], lost: [] };
  const preserved = present.filter(k => final.searchParams.get(k) === input.searchParams.get(k));
  const lost = present.filter(k => !preserved.includes(k));
  return { tested: true, preserved, lost };
}
function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function scoreChecks(checks) {
  const byCategory = {};
  let points = 0, possible = 0;
  checks.forEach(c => {
    if (!byCategory[c.category]) byCategory[c.category] = { points: 0, possible: 0, counts: {} };
    const cat = byCategory[c.category];
    cat.counts[c.status] = (cat.counts[c.status] || 0) + 1;
    if (c.status === 'not-tested') return;
    const p = c.status === 'pass' ? 1 : c.status === 'partial' ? 0.5 : 0;
    points += p; possible += 1;
    cat.points += p; cat.possible += 1;
  });
  const pct = (a, b) => (b === 0 ? null : Math.round((a / b) * 100));
  const categories = {};
  Object.keys(byCategory).forEach(k => {
    categories[k] = { score: pct(byCategory[k].points, byCategory[k].possible), counts: byCategory[k].counts };
  });
  return { overall: pct(points, possible), categories };
}

/* ---------- analysis ---------- */
function analyzeHtml(html, opts) {
  opts = opts || {};
  const finalUrl = opts.finalUrl || '';
  const inputUrl = opts.inputUrl || finalUrl;
  const config = opts.config || {};
  const checks = [];
  const add = (id, category, label, status, evidence, fix) =>
    checks.push({ id, category, label, status, evidence: evidence || '', fix: fix || '' });

  const tags = extractTags(html);

  // Tag manager / analytics presence
  if (tags.gtm.unique.length === 1) {
    add('gtm-present', 'Tags', 'Google Tag Manager container installed', 'pass',
      tags.gtm.unique[0] + ' (' + tags.gtm.all.length + ' mentions; script + noscript is normal)');
  } else if (tags.gtm.unique.length > 1) {
    add('gtm-present', 'Tags', 'Google Tag Manager container installed', 'partial',
      'Multiple containers: ' + tags.gtm.unique.join(', '),
      'Confirm every container is intended. Two containers often means a leftover test install.');
  } else {
    add('gtm-present', 'Tags', 'Google Tag Manager container installed', 'fail',
      'No GTM- ID found in page HTML',
      'Install GTM once in <head> with the noscript iframe after <body>, or confirm tags are server-side only.');
  }
  const gtmOver = tags.gtm.unique.filter(id => countOccurrences(html, id) > 2);
  if (gtmOver.length) {
    add('gtm-duplicate', 'Tags', 'No duplicate GTM install', 'fail',
      gtmOver.map(id => id + ' x' + countOccurrences(html, id)).join(', '),
      'Same container pasted more than once double-fires events. Keep one script + one noscript.');
  } else if (tags.gtm.unique.length) {
    add('gtm-duplicate', 'Tags', 'No duplicate GTM install', 'pass', 'Mention count within normal range');
  }

  if (tags.ga4.unique.length) {
    add('ga4-present', 'Tags', 'GA4 measurement ID found', 'pass', tags.ga4.unique.join(', '));
  } else {
    add('ga4-present', 'Tags', 'GA4 measurement ID found', 'partial',
      'No G- ID in HTML (GA4 may load via GTM, which is fine)',
      'Verify in GA4 DebugView / Tag Assistant that the GA4 tag fires from GTM.');
  }
  if (tags.ua.unique.length) {
    add('ua-legacy', 'Tags', 'No legacy Universal Analytics', 'fail',
      tags.ua.unique.join(', ') + ' still present',
      'UA stopped processing data. Remove the old tag to avoid confusion and extra load.');
  }
  const pixelDup = duplicatesOf(tags.metaPixel);
  if (tags.metaPixel.unique.length) {
    add('meta-pixel', 'Tags', 'Meta Pixel installed', pixelDup.length ? 'partial' : 'pass',
      tags.metaPixel.unique.join(', ') + (pixelDup.length ? ' (init called more than once)' : ''));
  } else {
    add('meta-pixel', 'Tags', 'Meta Pixel installed', 'not-tested',
      'No fbq init in HTML (may load via GTM or CAPI only)',
      'Verify in Meta Events Manager test events.');
  }
  if (tags.tiktok.unique.length) add('tiktok', 'Tags', 'TikTok pixel found', 'pass', tags.tiktok.unique.join(', '));
  if (tags.linkedin.unique.length) add('linkedin', 'Tags', 'LinkedIn Insight Tag found', 'pass', tags.linkedin.unique.join(', '));

  // Expected IDs from config
  const expected = config.expectedIds || {};
  [['gtm', tags.gtm], ['ga4', tags.ga4], ['metaPixel', tags.metaPixel]].forEach(([key, group]) => {
    if (!expected[key]) return;
    const want = Array.isArray(expected[key]) ? expected[key] : [expected[key]];
    want.forEach(id => {
      add('expected-' + key + '-' + id, 'Expected setup',
        'Expected ' + key + ' ID ' + id + ' present',
        group.unique.includes(id) ? 'pass' : 'partial',
        group.unique.includes(id) ? 'Found in HTML' : 'Not in static HTML (may load via GTM at runtime)',
        'If missing in Tag Assistant too, the wrong container/property is installed.');
    });
  });

  // Consent mode
  const consent = parseConsent(html);
  if (consent.hasDefault) {
    add('consent-default', 'Consent', 'Consent Mode default set in page code', 'pass',
      JSON.stringify(consent.defaults));
    add('consent-v2', 'Consent', 'Consent Mode v2 fields (ad_user_data, ad_personalization)',
      consent.v2Fields ? 'pass' : 'fail',
      consent.v2Fields ? 'Both v2 fields present' : 'v2 fields missing from default',
      'Add ad_user_data and ad_personalization to the consent default, or EEA ad data is limited.');
    if (consent.defaults.ad_storage === 'granted' && consent.defaults.analytics_storage === 'granted') {
      add('consent-default-values', 'Consent', 'Consent defaults are not pre-granted', 'partial',
        'ad_storage and analytics_storage default to granted',
        'For EEA/UK traffic defaults should start denied until the visitor chooses. Confirm this matches your legal setup.');
    } else {
      add('consent-default-values', 'Consent', 'Consent defaults are not pre-granted', 'pass',
        'Defaults: ' + JSON.stringify(consent.defaults));
    }
  } else {
    add('consent-default', 'Consent', 'Consent Mode default set in page code',
      consent.cmpHints.length ? 'partial' : 'fail',
      consent.cmpHints.length
        ? 'CMP hint found (' + consent.cmpHints.join(', ') + ') but no gtag consent default in HTML; it may be set by the CMP at runtime'
        : 'No gtag consent default and no known CMP found in HTML',
      'Set consent defaults before GTM loads, and update them when the visitor chooses. Without this, signals silently drop.');
  }
  add('consent-update', 'Consent', 'Consent update on visitor choice',
    consent.hasUpdate ? 'pass' : 'not-tested',
    consent.hasUpdate ? 'gtag consent update found in HTML'
      : 'No update call in static HTML (CMP usually sends it at runtime — test by accepting/rejecting the banner)',
    'Use the journey checklist: accept and reject, watch Tag Assistant consent state change.');

  // dataLayer
  const dlInit = /dataLayer\s*=\s*dataLayer\s*\|\|\s*\[\]|window\.dataLayer\s*=\s*window\.dataLayer\s*\|\|\s*\[\]|dataLayer\s*=\s*\[\]/.test(html);
  const dlPush = (html.match(/dataLayer\.push\(/g) || []).length;
  add('datalayer', 'Data layer', 'dataLayer initialized',
    dlInit || dlPush ? 'pass' : 'partial',
    dlInit ? 'Initialization found; ' + dlPush + ' push call(s) in HTML'
           : dlPush ? dlPush + ' push call(s), no explicit init in HTML'
                    : 'No dataLayer init or push in static HTML (GTM creates it; events may be runtime-only)',
    'Initialize dataLayer before the GTM snippet so early events are not lost.');
  (config.expectedEvents || []).forEach(ev => {
    const inHtml = new RegExp("['\"]" + ev.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + "['\"]").test(html);
    add('event-' + ev, 'Data layer', 'Expected event "' + ev + '" visible in page code',
      inHtml ? 'pass' : 'not-tested',
      inHtml ? 'Event name found in HTML' : 'Not in static HTML; most events fire at runtime — verify in Tag Assistant preview',
      'Run the journey checklist and confirm the event fires once with the right parameters.');
  });

  // Conversion paths on page
  const hasForm = /<form[\s>]/i.test(html);
  const hasWhatsApp = /(wa\.me\/|api\.whatsapp\.com|whatsapp:\/\/)/i.test(html);
  const hasTel = /href\s*=\s*["']tel:/i.test(html);
  add('form', 'Conversion paths', 'Form present on page', hasForm ? 'pass' : 'partial',
    hasForm ? 'Form element found' : 'No <form> in HTML (may be embedded by script/iframe)',
    'A landing page should have a trackable form plus WhatsApp. Embedded forms need their own submit event.');
  add('whatsapp', 'Conversion paths', 'WhatsApp click path present', hasWhatsApp ? 'pass' : 'partial',
    hasWhatsApp ? 'WhatsApp link found' : 'No wa.me / api.whatsapp.com link found',
    'Add a WhatsApp link with UTM/click-ID capture so chats can be tied to campaigns.');
  add('tel', 'Conversion paths', 'Click-to-call path present', hasTel ? 'pass' : 'not-tested',
    hasTel ? 'tel: link found' : 'No tel: link (fine if calls are not a goal)');

  // Redirect parameter preservation
  const redir = checkRedirectParams(inputUrl, finalUrl);
  if (redir.tested) {
    add('click-id-redirect', 'Attribution', 'Click IDs / UTMs survive redirects',
      redir.lost.length ? 'fail' : 'pass',
      'Preserved: ' + (redir.preserved.join(', ') || 'none') +
        (redir.lost.length ? '; lost: ' + redir.lost.join(', ') : ''),
      'Redirects that strip query strings kill attribution. Preserve the full query string through every hop.');
  } else {
    add('click-id-redirect', 'Attribution', 'Click IDs / UTMs survive redirects', 'not-tested',
      'Input URL had no click IDs/UTMs. Re-run with --test-click-ids or a real ad URL.',
      'Test with ?gclid=TEST&utm_source=test and confirm they reach the final URL.');
  }

  // Mixed content + server-side hints
  if (/^https:/i.test(finalUrl)) {
    const mixed = extractIds(html, /(?:src|href)\s*=\s*["'](http:\/\/[^"']+)["']/);
    add('mixed-content', 'Page health', 'No mixed http resources on https page',
      mixed.length ? 'partial' : 'pass',
      mixed.length ? mixed.slice(0, 3).join(' ; ') : 'No http:// src/href found',
      'Mixed content can block scripts, including tracking. Load everything over https.');
  }
  const serverHints = uniq(extractIds(html,
    /https?:\/\/((?:sgtm|metrics|analytics|collect|tracking|data)\.[a-z0-9.-]+)/i));
  add('server-side-hint', 'Server-side', 'First-party / server-side measurement hints',
    serverHints.length ? 'partial' : 'not-tested',
    serverHints.length
      ? 'Possible first-party endpoints: ' + serverHints.join(', ') + ' — a hint, not proof of delivery'
      : 'No first-party measurement subdomain seen in HTML. Server-side may still exist behind GTM.',
    'Prove delivery in GA4 DebugView, Google Ads conversion diagnostics and Meta Events Manager (dedupe event_id).');

  const score = scoreChecks(checks);
  return { url: inputUrl, finalUrl, tags, consent, checks, score, credit: creditLine() };
}

/* ---------- fetching ---------- */
async function fetchPage(inputUrl, opts) {
  opts = opts || {};
  const timeoutMs = opts.timeoutMs || 15000;
  const maxBytes = opts.maxBytes || 2 * 1024 * 1024;
  const chain = [];
  let current = inputUrl;
  for (let hop = 0; hop <= 10; hop++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(current, {
        redirect: 'manual', signal: ctrl.signal,
        headers: { 'user-agent': 'TrackingJourneyQA/1.0 (+https://muhammadaliabbasi.com)' }
      });
    } finally { clearTimeout(timer); }
    chain.push({ url: current, status: res.status });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers.get('location');
      if (!loc) break;
      current = new URL(loc, current).toString();
      continue;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    const html = buf.slice(0, maxBytes).toString('utf8');
    return { html, finalUrl: current, status: res.status, chain, truncated: buf.length > maxBytes };
  }
  throw new Error('Too many redirects');
}

/* ---------- reports ---------- */
function statusBadge(s) {
  return { pass: 'PASS', fail: 'FAIL', partial: 'PARTIAL', 'not-tested': 'NOT TESTED' }[s] || s;
}
function renderHtmlReport(result) {
  const rows = result.checks.map(c =>
    '<tr class="s-' + c.status + '"><td>' + escapeHtml(c.category) + '</td><td>' +
    escapeHtml(c.label) + '</td><td><strong>' + statusBadge(c.status) + '</strong></td><td>' +
    escapeHtml(c.evidence) + (c.fix ? '<br><em>Fix: ' + escapeHtml(c.fix) + '</em>' : '') +
    '</td></tr>').join('\n');
  const cats = Object.keys(result.score.categories).map(k =>
    '<li>' + escapeHtml(k) + ': ' +
    (result.score.categories[k].score === null ? 'not scored' : result.score.categories[k].score + '/100') +
    '</li>').join('');
  return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">' +
    '<title>Tracking Journey QA report</title><style>' +
    'body{font-family:system-ui,Arial,sans-serif;margin:24px;color:#14213d}' +
    'table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccd;padding:8px;vertical-align:top}' +
    '.s-pass{background:#e9f7ee}.s-fail{background:#fdecec}.s-partial{background:#fff6e0}.s-not-tested{background:#f1f1f4}' +
    '</style></head><body><h1>Tracking Journey QA</h1>' +
    '<p>URL: ' + escapeHtml(result.url) + '<br>Final URL: ' + escapeHtml(result.finalUrl) + '</p>' +
    '<p><strong>Overall public-signal score: ' +
    (result.score.overall === null ? 'not scored' : result.score.overall + '/100') +
    '</strong> (not-tested items excluded)</p><ul>' + cats + '</ul>' +
    '<p><em>Public HTML checks only. This does not prove server-side delivery or ' +
    'post-consent firing — run the journey checklist for the full path.</em></p>' +
    '<table><tr><th>Category</th><th>Check</th><th>Result</th><th>Evidence / fix</th></tr>' +
    rows + '</table><footer><p>' + escapeHtml(result.credit) + '</p></footer></body></html>';
}
function renderChecklist(siteUrl) {
  const steps = [
    ['Ad click', 'Open the landing page with test click IDs: ?gclid=TEST123&utm_source=test&utm_medium=cpc&fbclid=TEST456. Confirm they are still in the URL after every redirect.'],
    ['Consent — reject', 'Reject all cookies. In Tag Assistant / GA4 DebugView confirm ad_storage and analytics_storage are denied and no marketing tags fire.'],
    ['Consent — accept', 'Accept all. Confirm consent update fires, ad_storage/analytics_storage/ad_user_data/ad_personalization become granted.'],
    ['Form submit', 'Submit a clearly marked test lead. Confirm one dataLayer event (e.g. generate_lead) with value/currency and click IDs attached.'],
    ['WhatsApp / call', 'Click WhatsApp and tel: links. Confirm click events fire once each and carry campaign parameters.'],
    ['GA4 DebugView', 'Confirm page_view and the lead event arrive once, with correct parameters, no duplicates.'],
    ['Google Ads', 'Confirm the conversion action records the test conversion (diagnostics / enhanced conversions status healthy).'],
    ['Meta Events Manager', 'Confirm browser + server events share the same event_id and are deduplicated, not double counted.'],
    ['Server-side', 'If sGTM/CAPI is used, confirm the server container receives the event and forwards it; check first-party cookie lifetime.'],
    ['CRM / offline', 'Confirm the test lead lands in the CRM/Sheet with gclid/fbclid and UTMs, ready for offline conversion upload.'],
    ['Record verdict', 'Mark each step pass / fail / partial / not tested with a screenshot or event ID as evidence. Never guess a pass.']
  ];
  const items = steps.map((s, i) =>
    '<li><label><input type="checkbox"> <strong>' + (i + 1) + '. ' + escapeHtml(s[0]) +
    '</strong></label><p>' + escapeHtml(s[1]) + '</p></li>').join('\n');
  return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">' +
    '<title>Tracking journey checklist</title><style>body{font-family:system-ui,Arial,sans-serif;margin:24px;color:#14213d}</style></head><body>' +
    '<h1>Tracking journey checklist</h1><p>Site: ' + escapeHtml(siteUrl || '') + '</p>' +
    '<p>The full journey needs a human in a real browser with Tag Assistant, GA4 DebugView ' +
    'and Meta Events Manager open. Work top to bottom.</p><ol>' + items + '</ol>' +
    '<footer><p>' + escapeHtml(creditLine()) + '</p></footer></body></html>';
}

/* ---------- CLI ---------- */
async function main(argv) {
  const args = argv.slice(2);
  const url = args.find(a => !a.startsWith('--'));
  const getOpt = name => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : null;
  };
  if (!url) {
    console.log('Usage: node src/checker.js <url> [--config config.json] [--out dir] [--test-click-ids] [--checklist]');
    console.log(creditLine());
    return 1;
  }
  let config = {};
  const configPath = getOpt('--config');
  if (configPath) config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  let inputUrl = url;
  if (args.includes('--test-click-ids')) {
    const u = new URL(inputUrl);
    if (!u.searchParams.has('gclid')) u.searchParams.set('gclid', 'MAA_TEST_CLICK_ID');
    if (!u.searchParams.has('utm_source')) u.searchParams.set('utm_source', 'tracking_qa_test');
    inputUrl = u.toString();
  }
  const page = await fetchPage(inputUrl);
  const result = analyzeHtml(page.html, { inputUrl, finalUrl: page.finalUrl, config });
  result.httpStatus = page.status;
  result.redirectChain = page.chain;
  const outDir = getOpt('--out') || '.';
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'tracking-report.json'), JSON.stringify(result, null, 2));
  fs.writeFileSync(path.join(outDir, 'tracking-report.html'), renderHtmlReport(result));
  if (args.includes('--checklist')) {
    fs.writeFileSync(path.join(outDir, 'journey-checklist.html'), renderChecklist(inputUrl));
  }
  console.log('Score: ' + (result.score.overall === null ? 'not scored' : result.score.overall + '/100'));
  result.checks.forEach(c => console.log('[' + statusBadge(c.status) + '] ' + c.label));
  console.log('Reports written to ' + outDir);
  console.log(creditLine());
  return result.checks.some(c => c.status === 'fail') ? 2 : 0;
}

if (require.main === module) {
  main(process.argv).then(code => process.exit(code)).catch(err => {
    console.error('Error: ' + err.message);
    process.exit(1);
  });
}
module.exports = {
  AUTHOR, creditLine, extractTags, parseConsent, checkRedirectParams,
  analyzeHtml, scoreChecks, escapeHtml, renderHtmlReport, renderChecklist, fetchPage
};
