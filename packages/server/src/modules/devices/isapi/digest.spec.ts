import { describe, expect, test } from 'bun:test';
import {
  DigestContext,
  buildDigestAuthorization,
  computeDigestResponse,
  parseDigestChallenge,
  type DigestChallenge,
} from './digest';

// Real exchanges with the terminal are not recorded: a response hash taken
// with the real password allows brute-forcing it offline (ADR-0011, п. 5).
// Correctness is pinned by the RFC vectors; the terminal's challenge shape is
// taken from the recon log with an invented nonce.

describe('computeDigestResponse — RFC 7616 §3.9.1', () => {
  const credentials = { login: 'Mufasa', password: 'Circle of Life' };
  const request = {
    method: 'GET',
    uri: '/dir/index.html',
    nc: 1,
    cnonce: 'f2/wE4q74E6zIJEtWaHKaf5wv/H5QzzpXusqGemxURZJ',
  };
  const base = {
    realm: 'http-auth@example.org',
    nonce: '7ypf/xlj9XXwfDPEoM4URrv/xwf94BcCAzFZH4GiTo0v',
    qopAuth: true,
    opaque: 'FQhe/qaU925kfnzjCev0ciny7QMkPqMAFRtzCUYo5tdS',
    stale: false,
  };

  test('MD5', () => {
    const challenge: DigestChallenge = { ...base, algorithm: 'MD5' };
    expect(computeDigestResponse(challenge, credentials, request)).toBe('8ca523f5e9506fed4657c9700eebdbec');
  });

  test('SHA-256', () => {
    const challenge: DigestChallenge = { ...base, algorithm: 'SHA-256' };
    expect(computeDigestResponse(challenge, credentials, request)).toBe(
      '753927fa0e85d155564e2e272a28d1802ca10daf4496794697cf8db5856cb6c1',
    );
  });
});

test('computeDigestResponse — RFC 2617 §3.5 (MD5, qop=auth)', () => {
  const challenge: DigestChallenge = {
    realm: 'testrealm@host.com',
    nonce: 'dcd98b7102dd2f0e8b11d0f600bfb0c093',
    qopAuth: true,
    algorithm: 'MD5',
    opaque: '5ccc069c403ebaf9f0171e9517f40e41',
    stale: false,
  };
  const response = computeDigestResponse(
    challenge,
    { login: 'Mufasa', password: 'Circle Of Life' },
    { method: 'GET', uri: '/dir/index.html', nc: 1, cnonce: '0a4f113b' },
  );
  expect(response).toBe('6629fae49393a05397450978507c4ef1');
});

describe('parseDigestChallenge', () => {
  test('terminal form: qop, stale, empty opaque, no algorithm → MD5', () => {
    const challenge = parseDigestChallenge(
      'Digest qop="auth", realm="DS-00000000", nonce="4e7a51794d7a4d3059545932", stale="false", opaque="", domain="::"',
    );
    expect(challenge).toEqual({
      realm: 'DS-00000000',
      nonce: '4e7a51794d7a4d3059545932',
      qopAuth: true,
      algorithm: 'MD5',
      opaque: '',
      stale: false,
    });
  });

  test('stale=true and SHA-256', () => {
    const challenge = parseDigestChallenge('Digest realm="r", nonce="n", qop="auth,auth-int", algorithm=SHA-256, stale=TRUE');
    expect(challenge?.algorithm).toBe('SHA-256');
    expect(challenge?.stale).toBe(true);
    expect(challenge?.qopAuth).toBe(true);
  });

  test('Digest after a Basic challenge in the same header', () => {
    const challenge = parseDigestChallenge('Basic realm="basic", Digest realm="digest", nonce="abc", qop="auth"');
    expect(challenge?.realm).toBe('digest');
    expect(challenge?.nonce).toBe('abc');
  });

  test('no usable Digest → null: credentials must not be sent', () => {
    expect(parseDigestChallenge(null)).toBeNull();
    expect(parseDigestChallenge('Basic realm="x"')).toBeNull();
    expect(parseDigestChallenge('Digest realm="r", nonce="n", algorithm=SHA-512-256')).toBeNull();
    expect(parseDigestChallenge('Digest realm="r", nonce="n", algorithm=MD5-sess')).toBeNull();
    expect(parseDigestChallenge('Digest realm="r", nonce="n", qop="auth-int"')).toBeNull();
    expect(parseDigestChallenge('Digest realm="r"')).toBeNull();
  });

  test('legacy form without qop is accepted and answered without nc/cnonce', () => {
    const challenge = parseDigestChallenge('Digest realm="r", nonce="n"')!;
    expect(challenge.qopAuth).toBe(false);
    const header = buildDigestAuthorization(challenge, { login: 'admin', password: 'x' }, {
      method: 'GET',
      uri: '/ISAPI/System/deviceInfo',
      nc: 1,
      cnonce: 'c',
    });
    expect(header).not.toContain('nc=');
    expect(header).not.toContain('cnonce=');
  });
});

describe('buildDigestAuthorization', () => {
  test('uri is the exact request target with query; opaque is echoed even when empty', () => {
    const challenge = parseDigestChallenge('Digest qop="auth", realm="DS-1", nonce="n1", opaque=""')!;
    const header = buildDigestAuthorization(challenge, { login: 'admin', password: 'x' }, {
      method: 'PUT',
      uri: '/ISAPI/AccessControl/UserInfo/SetUp?format=json',
      nc: 10,
      cnonce: 'c',
    });
    expect(header).toStartWith('Digest ');
    expect(header).toContain('uri="/ISAPI/AccessControl/UserInfo/SetUp?format=json"');
    expect(header).toContain('nc=0000000a');
    expect(header).toContain('opaque=""');
    expect(header).toContain('algorithm=MD5');
  });
});

describe('DigestContext', () => {
  test('nonce older than the max age is not used pre-emptively', () => {
    let now = 1000;
    const context = new DigestContext(() => now);
    context.remember(parseDigestChallenge('Digest realm="r", nonce="n", qop="auth"')!);
    now += 2400;
    expect(context.usable(2500)).not.toBeNull();
    now += 200;
    expect(context.usable(2500)).toBeNull();
  });

  test('nc grows per request and resets with a new nonce', () => {
    const context = new DigestContext();
    const credentials = { login: 'admin', password: 'x' };
    context.remember(parseDigestChallenge('Digest realm="r", nonce="n1", qop="auth"')!);
    context.authorize(credentials, 'GET', '/a');
    expect(context.authorize(credentials, 'GET', '/a')).toContain('nc=00000002');
    context.remember(parseDigestChallenge('Digest realm="r", nonce="n2", qop="auth"')!);
    expect(context.authorize(credentials, 'GET', '/a')).toContain('nc=00000001');
  });
});
