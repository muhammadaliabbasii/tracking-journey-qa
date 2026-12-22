'use strict';
const assert = require('assert');
const tool = require('../src/checker.js');
let passed = 0;
function test(name, fn) { fn(); passed++; console.log('ok - ' + name); }

const GOOD = `<html><head>
<script>window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('consent','default',{ad_storage:'denied',analytics_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'});
gtag('consent','update',{ad_storage:'granted'});</script>
<script src="https://www.googletagmanager.com/gtm.js?id=GTM-ABC123"></script>
<script>fbq('init','123456789012345'); dataLayer.push({event:'generate_lead'});</script>
</head><body><noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-ABC123"></iframe></noscript>
<form action="/thanks"></form><a href="https://wa.me/971500000000">WhatsApp</a>
<a href="tel:+971500000000">Call</a></body></html>`;

test('tag ID extraction finds GTM, pixel', () => {
  const t = tool.extractTags(GOOD);
  assert.deepStrictEqual(t.gtm.unique, ['GTM-ABC123']);
  assert.deepStrictEqual(t.metaPixel.unique, ['123456789012345']);
});
test('GA4 and legacy UA extraction', () => {
  const t = tool.extractTags('gtag config G-ABC1234567 and UA-12345-1');
  assert.deepStrictEqual(t.ga4.unique, ['G-ABC1234567']);
  assert.deepStrictEqual(t.ua.unique, ['UA-12345-1']);
});
test('consent parse reads defaults and v2 fields', () => {
  const c = tool.parseConsent(GOOD);
  assert.strictEqual(c.hasDefault, true);
  assert.strictEqual(c.hasUpdate, true);
  assert.strictEqual(c.defaults.ad_storage, 'denied');
  assert.strictEqual(c.v2Fields, true);
});
test('consent parse empty page', () => {
  const c = tool.parseConsent('<html></html>');
  assert.strictEqual(c.hasDefault, false);
  assert.strictEqual(c.v2Fields, false);
});
test('duplicate GTM install is a fail', () => {
  const html = GOOD + '<script src="https://www.googletagmanager.com/gtm.js?id=GTM-ABC123"></script>' +
    '<script>/* GTM-ABC123 again */</script>';
  const r = tool.analyzeHtml(html, { finalUrl: 'https://example.com/' });
  const dup = r.checks.find(c => c.id === 'gtm-duplicate');
  assert.strictEqual(dup.status, 'fail');
});
test('redirect params preserved vs lost', () => {
  const ok = tool.checkRedirectParams('https://a.com/?gclid=X&utm_source=g', 'https://a.com/lp?gclid=X&utm_source=g');
  assert.strictEqual(ok.tested, true); assert.deepStrictEqual(ok.lost, []);
  const bad = tool.checkRedirectParams('https://a.com/?gclid=X&utm_source=g', 'https://a.com/lp');
  assert.deepStrictEqual(bad.lost.sort(), ['gclid', 'utm_source']);
  const none = tool.checkRedirectParams('https://a.com/', 'https://a.com/');
  assert.strictEqual(none.tested, false);
});
test('good page scores high, consent pass', () => {
  const r = tool.analyzeHtml(GOOD, {
    inputUrl: 'https://example.com/?gclid=X', finalUrl: 'https://example.com/?gclid=X',
    config: { expectedIds: { gtm: 'GTM-ABC123' }, expectedEvents: ['generate_lead'] }
  });
  assert.ok(r.score.overall >= 90, 'score ' + r.score.overall);
  assert.strictEqual(r.checks.find(c => c.id === 'consent-v2').status, 'pass');
  assert.strictEqual(r.checks.find(c => c.id === 'event-generate_lead').status, 'pass');
});
test('bare page fails GTM and consent, not-tested excluded from score', () => {
  const r = tool.analyzeHtml('<html><body>hi</body></html>', { finalUrl: 'https://example.com/' });
  assert.strictEqual(r.checks.find(c => c.id === 'gtm-present').status, 'fail');
  assert.strictEqual(r.checks.find(c => c.id === 'consent-default').status, 'fail');
  assert.strictEqual(r.checks.find(c => c.id === 'meta-pixel').status, 'not-tested');
  assert.ok(r.score.overall < 50);
});
test('expected ID missing is partial, never invented fail', () => {
  const r = tool.analyzeHtml(GOOD, { finalUrl: 'https://example.com/', config: { expectedIds: { ga4: 'G-NOPE12345' } } });
  const c = r.checks.find(x => x.id.startsWith('expected-ga4'));
  assert.strictEqual(c.status, 'partial');
});
test('score logic weights partial half, ignores not-tested', () => {
  const s = tool.scoreChecks([
    { category: 'A', status: 'pass' }, { category: 'A', status: 'partial' },
    { category: 'A', status: 'not-tested' }, { category: 'B', status: 'fail' }
  ]);
  assert.strictEqual(s.categories.A.score, 75);
  assert.strictEqual(s.overall, 50);
});
test('html report escapes evidence', () => {
  const r = tool.analyzeHtml('<script>GTM-<b>X</b></script>', { finalUrl: 'https://e.com/?a=<script>' });
  const html = tool.renderHtmlReport(r);
  assert.ok(!html.includes('?a=<script>'));
  assert.ok(html.includes('MAA-TJQA-2026-9R4M7'));
});
test('checklist covers consent, dedupe, offline steps', () => {
  const html = tool.renderChecklist('https://example.com');
  ['Consent — reject', 'event_id', 'offline', 'gclid'].forEach(s => assert.ok(html.includes(s), s));
});
test('author signature and MIT credit present', () => {
  assert.strictEqual(tool.AUTHOR.name, 'Muhammad Ali Abbasi');
  assert.ok(tool.creditLine().includes('MAA-TJQA-2026-9R4M7'));
  assert.ok(tool.creditLine().includes('MIT'));
});
console.log('\n' + passed + ' tests passed.');
