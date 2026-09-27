import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { XmlElement, XmlError, el, parseXml, serializeXml } from './xml';

// Samples captured from the live terminal on step 85 (docs/iflow/recon/…).
const RECON = new URL('../../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40/', import.meta.url);
const sample = (path: string) => readFileSync(fileURLToPath(new URL(path, RECON)));

function parseError(input: string | Uint8Array, limits?: Parameters<typeof parseXml>[1]): XmlError {
  try {
    parseXml(input, limits);
  } catch (error) {
    if (error instanceof XmlError) return error;
    throw error;
  }
  throw new Error('expected XmlError');
}

describe('recon samples', () => {
  test('deviceInfo: fields by local name despite the default namespace', () => {
    const root = parseXml(sample('system/deviceInfo.xml'));
    expect(root.localName).toBe('DeviceInfo');
    expect(root.attribute('xmlns')).toBe('http://www.isapi.org/ver20/XMLSchema');
    expect(root.childText('model')).toBe('F-KD-3323PMC');
    expect(root.childText('firmwareVersion')).toBe('V4.48.40');
    expect(root.childText('manufacturer')).toBe('');
    expect(root.childText('noSuchField')).toBeUndefined();
  });

  test('time without an XML declaration (the .alt sample) parses the same', () => {
    for (const file of ['system/time.xml', 'system/time.alt.xml']) {
      const root = parseXml(sample(file));
      expect(root.childText('localTime')).toBe('2026-09-27T23:54:42+03:00');
      expect(root.childText('timeZone')).toBe('CST-3:00:00');
    }
  });

  test('nested lists: network interfaces', () => {
    const root = parseXml(sample('system/network-interfaces.xml'));
    const [iface] = root.childrenNamed('NetworkInterface');
    expect(root.childrenNamed('NetworkInterface')).toHaveLength(1);
    expect(iface!.child('IPAddress')?.child('DefaultGateway')?.childText('ipAddress')).toBe('192.168.0.1');
    expect(iface!.child('Link')?.childText('MTU')).toBe('1500');
  });

  test('capabilities: attributes (opt, min, max) and a big opt list', () => {
    const root = parseXml(sample('system/time-capabilities.xml'));
    expect(root.child('timeMode')?.attribute('opt')).toBe('NTP,manual');
    expect(root.child('localTime')?.attribute('max')).toBe('256');
    expect(root.child('IANA')?.attribute('opt')?.split(',')).toContain('Europe/Minsk');
    const door = parseXml(sample('door/param-1-capabilities.xml'));
    expect(door.child('superPassword')?.attribute('max')).toBe('8');
  });

  test('every well-formed XML sample of the recon parses', () => {
    const glob = new Bun.Glob('**/*.xml');
    let parsed = 0;
    for (const file of glob.scanSync(fileURLToPath(RECON))) {
      // Masked by the recon script as `<superPassword><redacted></superPassword>` —
      // not well-formed any more; the parser must refuse it, not guess.
      if (file.replaceAll('\\', '/').startsWith('door/param-1.')) {
        expect(parseError(sample(file)).reason).toBe('mismatchedTag');
        continue;
      }
      parseXml(sample(file));
      parsed++;
    }
    expect(parsed).toBeGreaterThan(30);
  });
});

describe('round trip (read-modify-write)', () => {
  test('door param: change one field, everything else survives in order', () => {
    const root = parseXml(sample('write/door-after-partial.xml'));
    root.child('openDuration')!.setText('5');
    const again = parseXml(serializeXml(root));
    expect(again.childText('openDuration')).toBe('5');
    expect(again.elements.map((e) => e.name)).toEqual(root.elements.map((e) => e.name));
    expect(again.child('Leader')?.childText('effectiveTimeEnabled')).toBe('false');
    expect(again.attribute('version')).toBe('2.0');
    expect(again.attribute('xmlns')).toBe('http://www.isapi.org/ver20/XMLSchema');
    // The secret fields go back exactly as read (plan: «не трогать»).
    expect(again.childText('superPassword')).toBe('');
    expect(again.childText('stressPassword')).toBe('');
  });

  test('unknown elements, prefixes and attributes are rebuilt as written', () => {
    const text =
      '<DoorParam version="2.0" xmlns="urn:a" xmlns:x="urn:x"><x:future id="1">v</x:future>' +
      '<openDuration>3</openDuration><Extra><deep a="1" b=\'2\'/></Extra></DoorParam>';
    const root = parseXml(text);
    expect(root.child('future')?.name).toBe('x:future');
    expect(serializeXml(root, { declaration: false })).toBe(
      '<DoorParam version="2.0" xmlns="urn:a" xmlns:x="urn:x"><x:future id="1">v</x:future>' +
        '<openDuration>3</openDuration><Extra><deep a="1" b="2"></deep></Extra></DoorParam>',
    );
  });

  test('indentation between elements is dropped; leaf text is kept exactly', () => {
    const root = parseXml('<a>\n  <b>  x  </b>\n  <c> </c>\n</a>');
    expect(root.children).toHaveLength(2);
    expect(root.childText('b')).toBe('  x  ');
    expect(root.childText('c')).toBe(' ');
  });

  test('escaping: text and attributes survive special characters and Cyrillic', () => {
    const value = `Дверь "№1" <A&B> 'x'`;
    const root = el('DoorParam', [el('doorName', value)], [{ name: 'note', value: 'a"b<c>&\n' }]);
    const text = serializeXml(root);
    expect(text.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n')).toBe(true);
    const again = parseXml(new TextEncoder().encode(text));
    expect(again.childText('doorName')).toBe(value);
    expect(again.attribute('note')).toBe('a"b<c>&\n');
  });

  test('building refuses what XML cannot carry', () => {
    expect(() => serializeXml(el('a', 'x\u0001y'))).toThrow(XmlError);
    expect(() => serializeXml(el('bad name'))).toThrow(XmlError);
    expect(() => serializeXml(el('a', [], [{ name: '1x', value: '' }]))).toThrow(XmlError);
  });
});

describe('references', () => {
  test('five predefined entities and numeric references', () => {
    const root = parseXml('<a t="&quot;&apos;">&lt;&gt;&amp;&#1046;&#x416;&#x1F600;</a>');
    expect(root.text).toBe('<>&ЖЖ😀');
    expect(root.attribute('t')).toBe(`"'`);
  });

  test('CDATA is text', () => {
    expect(parseXml('<a><![CDATA[<b>&amp;</b>]]></a>').text).toBe('<b>&amp;</b>');
  });

  test('comments and processing instructions are skipped', () => {
    const root = parseXml('<?xml version="1.0"?><!-- c --><a><!-- x --><b>1</b><?pi y?></a><!-- tail -->');
    expect(root.elements.map((e) => e.name)).toEqual(['b']);
  });

  test('unknown entity, a bare & and a reference to a forbidden character are refused', () => {
    expect(parseError('<a>&nbsp;</a>').reason).toBe('entity');
    expect(parseError('<a>a & b</a>').reason).toBe('entity');
    expect(parseError('<a>&#0;</a>').reason).toBe('invalidChar');
    expect(parseError('<a>&#xD800;</a>').reason).toBe('invalidChar');
    expect(parseError('<a>&#x110000;</a>').reason).toBe('invalidChar');
    expect(parseError('<a>&#12345678;</a>').reason).toBe('entity');
  });
});

describe('XXE and limits', () => {
  test('DOCTYPE is refused — external entity (XXE)', () => {
    const xxe = '<?xml version="1.0"?><!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>';
    expect(parseError(xxe).reason).toBe('doctype');
  });

  test('DOCTYPE is refused — expanding entities ("billion laughs")', () => {
    const lol =
      '<!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;">]><lolz>&lol2;</lolz>';
    expect(parseError(lol).reason).toBe('doctype');
  });

  test('a declaration inside an element is refused too', () => {
    expect(parseError('<a><!ENTITY x "y"></a>').reason).toBe('entity');
    expect(parseError('<a><!doctype a></a>').reason).toBe('doctype');
  });

  test('size, depth and node limits', () => {
    expect(parseError('<a>' + 'x'.repeat(100) + '</a>', { maxBytes: 50 }).reason).toBe('tooLarge');
    expect(parseError(new Uint8Array(100).fill(0x20), { maxBytes: 50 }).reason).toBe('tooLarge');
    const deep = '<a>'.repeat(40) + '</a>'.repeat(40);
    expect(parseError(deep).reason).toBe('tooDeep');
    parseXml('<a>'.repeat(10) + '</a>'.repeat(10), { maxDepth: 10 });
    const wide = '<a>' + '<b/>'.repeat(20) + '</a>';
    expect(parseError(wide, { maxNodes: 10 }).reason).toBe('tooManyNodes');
  });

  test('the error never quotes the input', () => {
    const error = parseError('<UserInfo><password>1234</password></Userinfo>');
    expect(error.reason).toBe('mismatchedTag');
    expect(error.message).not.toContain('1234');
    expect(error.message).not.toContain('password');
  });
});

describe('malformed input', () => {
  test.each([
    ['empty', '', 'noRoot'],
    ['text only', 'hello', 'noRoot'],
    ['unclosed root', '<a><b></b>', 'mismatchedTag'],
    ['wrong closing tag', '<a></b>', 'mismatchedTag'],
    ['two roots', '<a/><b/>', 'syntax'],
    ['text after root', '<a/>x', 'syntax'],
    ['attribute without quotes', '<a b=1/>', 'syntax'],
    ['duplicate attribute', '<a b="1" b="2"/>', 'syntax'],
    ['< in attribute', '<a b="<"/>', 'syntax'],
    ['attributes without space', '<a b="1"c="2"/>', 'syntax'],
    ['bad name', '<1a/>', 'invalidName'],
    ['control character', '<a>\u0001</a>', 'invalidChar'],
    ['unterminated comment', '<a><!-- x</a>', 'syntax'],
  ] as const)('%s', (_label, input, reason) => {
    expect(parseError(input).reason).toBe(reason);
  });

  test('broken UTF-8 is an encoding error, not U+FFFD', () => {
    expect(parseError(new Uint8Array([0x3c, 0x61, 0x3e, 0xff, 0x3c, 0x2f, 0x61, 0x3e])).reason).toBe('encoding');
  });

  test('a UTF-8 BOM is skipped (bytes and string)', () => {
    expect(parseXml(new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('<a>1</a>')])).text).toBe('1');
    expect(parseXml('﻿<a>1</a>').text).toBe('1');
  });
});

test('setText replaces children; empty text gives an empty element', () => {
  const node = new XmlElement('a', [], [el('b')]);
  node.setText('x');
  expect(serializeXml(node, { declaration: false })).toBe('<a>x</a>');
  node.setText('');
  expect(serializeXml(node, { declaration: false })).toBe('<a></a>');
});
