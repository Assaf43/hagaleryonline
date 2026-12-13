import { describe, expect, it } from 'vitest';
import { checkResponse, parseCurlUser } from './check-security-headers.mjs';

const csp = (n = 'abc') =>
  `default-src 'self'; script-src 'self' 'nonce-${n}'; style-src 'self' 'nonce-${n}'; frame-ancestors 'none'`;
const good = () => ({
  'Content-Security-Policy': csp(),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=()',
});
const page = (body) => `<html><body>${body}</body></html>`;

describe('checkResponse storefront', () => {
  it('accepts a correct page', () => {
    const html = page('<script nonce="abc">x()</script><style nonce="abc">a{}</style><a href="/">x</a>');
    expect(checkResponse(good(), html, 'storefront')).toEqual([]);
  });
  it('accepts a report-only policy', () => {
    const h = good();
    h['Content-Security-Policy-Report-Only'] = h['Content-Security-Policy'];
    delete h['Content-Security-Policy'];
    expect(checkResponse(h, page(''), 'storefront')).toEqual([]);
  });
  it('reports a missing header', () => {
    const h = good();
    delete h['X-Frame-Options'];
    expect(checkResponse(h, page(''), 'storefront')).toEqual(['missing header x-frame-options']);
  });
  it('reports a missing CSP', () => {
    const h = good();
    delete h['Content-Security-Policy'];
    expect(checkResponse(h, page(''), 'storefront')).toContain('missing header content-security-policy');
  });
  it('reports a nonce mismatch on a script and a style', () => {
    const html = page('<script nonce="zzz">x()</script><style nonce="zzz"></style>');
    const problems = checkResponse(good(), html, 'storefront');
    expect(problems).toContain('inline script nonce does not match the CSP');
    expect(problems).toContain('inline style nonce does not match the CSP');
  });
  it('reports an inline script or style without a nonce', () => {
    const problems = checkResponse(good(), page('<script>x()</script><style>a{}</style>'), 'storefront');
    expect(problems).toContain('inline script without a nonce');
    expect(problems).toContain('inline style without a nonce');
  });
  it('exempts JSON and JSON-LD data scripts and external scripts', () => {
    const html = page(
      '<script type="application/json" id="ng-state">{}</script><script type="application/ld+json">{}</script><script src="/a.js"></script>',
    );
    expect(checkResponse(good(), html, 'storefront')).toEqual([]);
  });
  it('reports on* attributes but not the text inside a script', () => {
    const bad = checkResponse(good(), page('<link rel="stylesheet" media="print" onload="go()">'), 'storefront');
    expect(bad).toEqual(['inline event-handler attribute onload=']);
    const ok = page('<script nonce="abc">var s = "<b onclick=1>"</script>');
    expect(checkResponse(good(), ok, 'storefront')).toEqual([]);
  });
  it.each([
    ['<img/onerror=alert(1) src=x>', 'onerror='],
    ['<a href="x"onclick="f()">x</a>', 'onclick='],
    ['<a title="a>b" onclick="f()">x</a>', 'onclick='],
  ])('finds the handler in %s', (html, name) => {
    expect(checkResponse(good(), page(html), 'storefront')).toEqual([`inline event-handler attribute ${name}`]);
  });
  it('does not treat text inside a quoted value as an attribute', () => {
    expect(checkResponse(good(), page('<a title=" onclick=x">t</a>'), 'storefront')).toEqual([]);
    const problems = checkResponse(good(), page('<script data-x=" src=abc">x()</script>'), 'storefront');
    expect(problems).toEqual(['inline script without a nonce']);
  });
  it('can require an enforced policy', () => {
    const h = good();
    h['Content-Security-Policy-Report-Only'] = h['Content-Security-Policy'];
    delete h['Content-Security-Policy'];
    expect(checkResponse(h, page(''), 'storefront', { requireEnforce: true })).toEqual([
      'CSP is report-only, enforcement required',
    ]);
    expect(checkResponse(good(), page(''), 'storefront', { requireEnforce: true })).toEqual([]);
  });
  it('requires a nonce in the CSP', () => {
    const h = good();
    h['Content-Security-Policy'] = "default-src 'self'; frame-ancestors 'none'";
    const problems = checkResponse(h, page(''), 'storefront');
    expect(problems).toContain('CSP script-src has no nonce');
  });
});

describe('checkResponse api', () => {
  const api = () => ({
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
  });
  it('accepts the API headers', () => {
    expect(checkResponse(api(), '{}', 'api')).toEqual([]);
  });
  it('rejects the wrong referrer policy and a missing CSP', () => {
    const h = api();
    h['Referrer-Policy'] = 'same-origin';
    delete h['Content-Security-Policy'];
    const problems = checkResponse(h, '{}', 'api');
    expect(problems).toContain('missing header content-security-policy');
    expect(problems.some((p) => p.startsWith('header referrer-policy'))).toBe(true);
  });
  it('accepts a fetch Headers object', () => {
    expect(checkResponse(new Headers(api()), '{}', 'api')).toEqual([]);
  });
});

describe('parseCurlUser (--auth-file)', () => {
  it('reads the user line nesto-env writes, unescaping \\ and \"', () => {
    expect(parseCurlUser('user = "nesto:a\\\\b\\"c"\n')).toBe('nesto:a\\b"c');
  });
  it('accepts --user and CRLF, ignores other lines', () => {
    expect(parseCurlUser('# note\r\n--user "u:p"\r\n')).toBe('u:p');
  });
  it('returns null without a user line', () => {
    expect(parseCurlUser('url = "https://x"\n')).toBeNull();
  });
});
