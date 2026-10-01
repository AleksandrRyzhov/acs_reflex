import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseXml } from '../isapi/xml';
import { networkViewOf, withNewAddress } from './device-network';

/** Step 85 samples of F-KD-3323PMC V4.48.40. */
const SAMPLES = join(import.meta.dir, '../../../../../../docs/iflow/recon/F-KD-3323PMC-V4.48.40');
const ipAddress = () => parseXml(readFileSync(join(SAMPLES, 'system/network-interface1-ipAddress.xml'), 'utf8'));

describe('networkViewOf', () => {
  it('адрес, маска, шлюз и тип адресации — из образца разведки', () => {
    expect(networkViewOf(ipAddress())).toEqual({
      addressingType: 'static',
      ipAddress: '192.168.0.125',
      subnetMask: '255.255.255.0',
      gateway: '192.168.0.1',
    });
  });
});

describe('withNewAddress', () => {
  it('меняется только собственный адрес: шлюз, маска и DNS уходят как пришли', () => {
    const body = withNewAddress(ipAddress(), '192.168.0.130')!;
    const sent = parseXml(body);
    expect(networkViewOf(sent)).toEqual({
      addressingType: 'static',
      ipAddress: '192.168.0.130',
      subnetMask: '255.255.255.0',
      gateway: '192.168.0.1',
    });
    expect(sent.child('PrimaryDNS')?.childText('ipAddress')).toBe('8.8.8.8');
    expect(sent.child('SecondaryDNS')?.childText('ipAddress')).toBe('8.8.4.4');
    expect(sent.childText('DNSEnable')).toBe('false');
  });

  it('терминал на DHCP переводится на статический адрес', () => {
    const root = ipAddress();
    root.child('addressingType')!.setText('dhcp');
    expect(networkViewOf(parseXml(withNewAddress(root, '192.168.0.130')!)).addressingType).toBe('static');
  });

  it('интерфейс только IPv6 или чужой объект — менять нечего', () => {
    const v6 = ipAddress();
    v6.child('ipVersion')!.setText('v6');
    expect(withNewAddress(v6, '192.168.0.130')).toBeNull();
    expect(withNewAddress(parseXml('<ResponseStatus><statusCode>1</statusCode></ResponseStatus>'), '192.168.0.130')).toBeNull();
  });
});
