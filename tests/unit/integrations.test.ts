import { describe, expect, it } from 'vitest';

import { buildCalendar, escapeText, foldLine } from '@/modules/calendar/ical';
import { takingsItems } from '@/modules/sales/takings';
import { senderVerified } from '@/modules/social/email-auth';
import { mailboxConnectSchema, mailboxUpdateSchema } from '@/modules/social/schemas';
import { webhookEventLabel, WEBHOOK_EVENTS } from '@/modules/webhooks/events';
import {
  inboundInvoiceStatusSchema,
  inboundPosSaleSchema,
  webhookEndpointSchema,
} from '@/modules/webhooks/schemas';
import { signPayload, verifySignature } from '@/modules/webhooks/signing';
import { isAcceptableHostName, isPublicAddress } from '@/server/public-net';

describe('calendar feed', () => {
  it('escapes text values as RFC 5545 asks', () => {
    expect(escapeText('a, b; c\\d\nnext')).toBe('a\\, b\\; c\\\\d\\nnext');
  });

  it('folds long lines at 75 octets without splitting a character', () => {
    const line = `SUMMARY:${'é'.repeat(60)}`;
    const folded = foldLine(line);
    const encoder = new TextEncoder();
    for (const part of folded.split('\r\n')) {
      expect(encoder.encode(part).length).toBeLessThanOrEqual(75);
    }
    expect(folded.replace(/\r\n /g, '')).toBe(line);
  });

  it('writes all-day tasks and timed shifts with CRLF line endings', () => {
    const ics = buildCalendar({
      name: 'My Day',
      now: new Date('2026-12-20T00:00:00Z'),
      events: [
        { uid: 'task-1@meroidea', kind: 'all_day', date: '2026-12-31', summary: 'Call back' },
        {
          uid: 'shift-1@meroidea',
          kind: 'timed',
          start: new Date('2026-12-21T22:00:00Z'),
          end: new Date('2026-12-22T06:00:00Z'),
          summary: 'Shift',
        },
      ],
    });
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101');
    expect(ics).toContain('DTSTART:20261221T220000Z\r\nDTEND:20261222T060000Z');
    expect(ics.split('\r\n').filter((line) => line === 'BEGIN:VEVENT')).toHaveLength(2);
  });
});

describe('daily takings posted to the books', () => {
  const base = { incomeAccountId: 'income', taxCodeId: 'gst', rate: '10.00' };

  it('posts a fully taxed day as one taxed line', () => {
    expect(takingsItems({ ...base, gross: '1100.00', tax: '100.00' })).toEqual([
      { accountId: 'income', description: null, amount: '1100.00', taxCodeId: 'gst' },
    ]);
  });

  it('splits a day with tax-free sales so the books’ tax matches the point of sale', () => {
    expect(takingsItems({ ...base, gross: '1500.00', tax: '100.00' })).toEqual([
      { accountId: 'income', description: null, amount: '1100.00', taxCodeId: 'gst' },
      { accountId: 'income', description: 'Tax-free sales', amount: '400.00', taxCodeId: null },
    ]);
  });

  it('posts without tax when no tax was reported or no code is chosen', () => {
    expect(takingsItems({ ...base, gross: '50.00', tax: '0.00' })[0]?.taxCodeId).toBeNull();
    expect(
      takingsItems({ ...base, taxCodeId: null, gross: '50.00', tax: '5.00' })[0]?.taxCodeId,
    ).toBeNull();
    expect(takingsItems({ ...base, gross: '0.00', tax: '0.00' })).toEqual([]);
  });

  it('never posts a taxed part larger than the day', () => {
    const items = takingsItems({ ...base, gross: '100.00', tax: '50.00' });
    expect(items).toEqual([
      { accountId: 'income', description: null, amount: '100.00', taxCodeId: 'gst' },
    ]);
  });
});

describe('outbound webhook signatures', () => {
  const secret = 'mwhsec_test-secret';
  const body = JSON.stringify({ id: '1', type: 'contact.created' });

  it('verifies a signature it made, within five minutes', () => {
    const header = signPayload(secret, body, 1_800_000_000);
    expect(header).toMatch(/^t=1800000000,v1=[0-9a-f]{64}$/);
    expect(verifySignature(secret, body, header, 1_800_000_100)).toBe(true);
  });

  it('refuses a changed body, another secret or an old timestamp', () => {
    const header = signPayload(secret, body, 1_800_000_000);
    expect(verifySignature(secret, `${body} `, header, 1_800_000_000)).toBe(false);
    expect(verifySignature('other', body, header, 1_800_000_000)).toBe(false);
    expect(verifySignature(secret, body, header, 1_800_000_301)).toBe(false);
    expect(verifySignature(secret, body, 'v1=abc', 1_800_000_000)).toBe(false);
  });
});

describe('addresses a business types in', () => {
  it('treats only public addresses as public', () => {
    expect(isPublicAddress('93.184.216.34')).toBe(true);
    expect(isPublicAddress('2606:4700:4700::1111')).toBe(true);
    for (const address of [
      '127.0.0.1',
      '10.1.2.3',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      '::ffff:10.0.0.1',
      'not-an-ip',
    ]) {
      expect(isPublicAddress(address), address).toBe(false);
    }
  });

  it('accepts public host names only, never addresses or local names', () => {
    expect(isAcceptableHostName('imap.example.com')).toBe(true);
    expect(isAcceptableHostName('hooks.pos-vendor.io.')).toBe(true);
    for (const host of [
      '127.0.0.1',
      '[::1]',
      'localhost',
      'printer.local',
      'db.internal',
      'intranet',
      'bad_name.com',
      '',
    ]) {
      expect(isAcceptableHostName(host), host).toBe(false);
    }
  });
});

describe('trusting a mailbox sender', () => {
  it('trusts DMARC pass for the From domain', () => {
    expect(
      senderVerified(
        ['mx.example.net; dmarc=pass (p=none) header.from=shop.example.org'],
        'owner@shop.example.org',
      ),
    ).toBe(true);
  });

  it('trusts aligned DKIM, including a parent domain', () => {
    expect(
      senderVerified(
        ['mx.example.net; dkim=pass header.d=example.org header.s=s1'],
        'a@mail.example.org',
      ),
    ).toBe(true);
  });

  it('refuses unaligned or failed results, and anything below the top header', () => {
    expect(senderVerified(['mx; dkim=pass header.d=attacker.example'], 'a@bank.example.org')).toBe(
      false,
    );
    expect(senderVerified(['mx; dmarc=fail header.from=example.org'], 'a@example.org')).toBe(false);
    expect(senderVerified(['mx; dkim=pass header.d=org'], 'a@example.org')).toBe(false);
    expect(
      senderVerified(
        ['mx; spf=pass', 'forged; dmarc=pass header.from=example.org'],
        'a@example.org',
      ),
    ).toBe(false);
    expect(
      senderVerified(['mx; (dmarc=pass header.from=example.org) spf=none'], 'a@example.org'),
    ).toBe(false);
  });
});

describe('inbound webhook payloads', () => {
  it('accepts a day of sales with amounts as numbers or strings', () => {
    const parsed = inboundPosSaleSchema.parse({
      id: 'z-2026-12-19',
      date: '2026-12-19',
      gross: 1234.5,
      tax: '112.23',
      card: 1000,
      transactions: 87,
    });
    expect(parsed.gross).toBe('1234.50');
    expect(parsed.tax).toBe('112.23');
  });

  it('refuses tax above gross, bad amounts and bad dates', () => {
    expect(
      inboundPosSaleSchema.safeParse({ id: 'a', date: '2026-12-19', gross: '10', tax: '11' })
        .success,
    ).toBe(false);
    expect(
      inboundPosSaleSchema.safeParse({ id: 'a', date: '2026-12-19', gross: '-5' }).success,
    ).toBe(false);
    expect(
      inboundPosSaleSchema.safeParse({ id: 'a', date: '19/12/2026', gross: '5' }).success,
    ).toBe(false);
  });

  it('accepts invoice numbers as INV-0042 or 42, and only paid or void', () => {
    expect(
      inboundInvoiceStatusSchema.safeParse({ id: '1', invoice: 'INV-0042', status: 'paid' })
        .success,
    ).toBe(true);
    expect(
      inboundInvoiceStatusSchema.safeParse({ id: '1', invoice: 42, status: 'void' }).success,
    ).toBe(true);
    expect(
      inboundInvoiceStatusSchema.safeParse({ id: '1', invoice: 'x', status: 'paid' }).success,
    ).toBe(false);
    expect(
      inboundInvoiceStatusSchema.safeParse({ id: '1', invoice: 42, status: 'draft' }).success,
    ).toBe(false);
  });

  it('needs https endpoints and known events', () => {
    const base = { name: 'Accounts', events: ['contact.created'] };
    expect(
      webhookEndpointSchema.safeParse({ ...base, url: 'https://hooks.example.com/x' }).success,
    ).toBe(true);
    expect(
      webhookEndpointSchema.safeParse({ ...base, url: 'http://hooks.example.com/x' }).success,
    ).toBe(false);
    expect(
      webhookEndpointSchema.safeParse({
        ...base,
        url: 'https://a.example.com',
        events: ['users.deleted'],
      }).success,
    ).toBe(false);
  });

  it('labels every event, and the test ping', () => {
    for (const event of WEBHOOK_EVENTS) expect(webhookEventLabel(event.key)).toBe(event.label);
    expect(webhookEventLabel('ping')).toBe('Test');
  });
});

describe('mailbox settings', () => {
  const valid = {
    name: 'Support',
    address: 'Help@Example.com',
    imapHost: 'imap.example.com',
    imapPort: '993',
    smtpHost: 'smtp.example.com',
    smtpPort: '465',
    username: 'help@example.com',
    password: 'app-password',
  };

  it('accepts the encrypted ports only', () => {
    const parsed = mailboxConnectSchema.parse(valid);
    expect(parsed.address).toBe('help@example.com');
    expect(parsed.imapPort).toBe(993);
    expect(mailboxConnectSchema.safeParse({ ...valid, imapPort: '110' }).success).toBe(false);
    expect(mailboxConnectSchema.safeParse({ ...valid, smtpPort: '25' }).success).toBe(false);
  });

  it('needs a server name, not an address', () => {
    expect(mailboxConnectSchema.safeParse({ ...valid, imapHost: '10.0.0.5' }).success).toBe(false);
    expect(mailboxConnectSchema.safeParse({ ...valid, smtpHost: 'localhost' }).success).toBe(false);
  });

  it('keeps the password when a change leaves it empty', () => {
    const parsed = mailboxUpdateSchema.parse({
      ...valid,
      accountId: '7b0a3c39-6a0c-4f6e-9a55-4cf0f2a2d0b1',
      password: '',
    });
    expect(parsed.password).toBeNull();
  });
});

describe('IPv4 written as IPv6', () => {
  it('is judged as the IPv4 address it is, in either form', () => {
    expect(isPublicAddress('::ffff:7f00:1')).toBe(false);
    expect(isPublicAddress('::ffff:93.184.216.34')).toBe(true);
    expect(isPublicAddress('::ffff:5db8:d822')).toBe(true);
  });
});
