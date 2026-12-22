import { describe, expect, it } from 'vitest';

import { referralLabel } from '@/modules/social/channel-conventions';
import { parseMetaChanges, parseMetaWebhook } from '@/modules/social/providers/meta-webhook';
import { emojiOf } from '@/modules/social/providers/types';
import { parseWhatsAppWebhook } from '@/modules/social/providers/whatsapp-webhook';

// What a customer does besides writing (ADR-128), in the shapes Meta documents.

const AT = 1_797_800_000_000;
const meta = (item: Record<string, unknown>, object = 'page') => ({
  object,
  entry: [
    {
      id: 'BIZ',
      messaging: [{ sender: { id: 'C1' }, recipient: { id: 'BIZ' }, timestamp: AT, ...item }],
    },
  ],
});
const whatsapp = (message: Record<string, unknown>, field = 'messages') => ({
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'WABA',
      changes: [
        {
          field,
          value: {
            metadata: { phone_number_id: 'PN1' },
            [field === 'messages' ? 'messages' : 'message_echoes']: [
              { from: '61400000001', id: 'wamid.NEW', timestamp: '1797800000', ...message },
            ],
          },
        },
      ],
    },
  ],
});

describe('Meta', () => {
  it('reads a reaction put on and taken off, whoever made it', () => {
    const [on] = parseMetaChanges(
      meta({ reaction: { mid: 'm1', action: 'react', reaction: 'love', emoji: '❤️' } }),
    );
    expect(on).toMatchObject({
      platform: 'facebook',
      kind: 'reaction',
      reaction: { messageId: 'm1', by: 'customer', emoji: '❤️', at: new Date(AT) },
    });
    const [named] = parseMetaChanges(
      meta({ reaction: { mid: 'm1', action: 'react', reaction: 'laugh' } }, 'instagram'),
    );
    expect(named).toMatchObject({ platform: 'instagram', reaction: { emoji: '😆' } });
    const [off] = parseMetaChanges(meta({ reaction: { mid: 'm1', action: 'unreact' } }));
    expect(off).toMatchObject({ reaction: { emoji: null } });
    const [ours] = parseMetaChanges(
      meta({ sender: { id: 'BIZ' }, reaction: { mid: 'm1', action: 'react', emoji: '👍' } }),
    );
    expect(ours).toMatchObject({ reaction: { by: 'business' } });
  });

  it('reads an unsent message as a change, never as a message', () => {
    const body = meta({ message: { mid: 'm2', is_deleted: true } }, 'instagram');
    expect(parseMetaWebhook(body)).toEqual([]);
    expect(parseMetaChanges(body)).toEqual([
      {
        platform: 'instagram',
        accountExternalId: 'BIZ',
        kind: 'unsent',
        messageId: 'm2',
        at: new Date(AT),
      },
    ]);
  });

  it('keeps a tapped button as what the customer said, with the link that opened the chat', () => {
    const body = meta({
      timestamp: String(AT),
      postback: {
        mid: 'm3',
        title: 'See the menu',
        payload: 'INTERNAL',
        referral: { ref: 'flyer', source: 'SHORTLINK', type: 'OPEN_THREAD' },
      },
    });
    expect(parseMetaWebhook(body)).toMatchObject([
      {
        participantId: 'C1',
        message: {
          externalId: 'm3',
          direction: 'inbound',
          body: 'See the menu',
          sentAt: new Date(AT),
        },
        referral: { kind: 'link', ref: 'flyer' },
      },
    ]);
    expect(parseMetaChanges(body)).toEqual([]);
  });

  it('reads the ad on a message, and a return through an ad without one', () => {
    const referral = {
      ref: 'x',
      ad_id: '99',
      source: 'ADS',
      type: 'OPEN_THREAD',
      ads_context_data: { ad_title: 'Winter lunch' },
    };
    const [message] = parseMetaWebhook(meta({ message: { mid: 'm4', text: 'Hi', referral } }));
    expect(message?.referral).toMatchObject({ kind: 'ad', id: '99', title: 'Winter lunch' });
    expect(parseMetaChanges(meta({ message: { mid: 'm4', text: 'Hi', referral } }))).toEqual([]);
    expect(parseMetaChanges(meta({ referral }))).toMatchObject([
      { kind: 'referral', participantId: 'C1', referral: { kind: 'ad', id: '99' } },
    ]);
  });
});

describe('WhatsApp', () => {
  it('reads a reaction, and one taken off (no emoji)', () => {
    const on = parseWhatsAppWebhook(
      whatsapp({ type: 'reaction', reaction: { message_id: 'wamid.1', emoji: '👍' } }),
    );
    expect(on.messages).toEqual([]);
    expect(on.reactions).toMatchObject([
      { phoneNumberId: 'PN1', reaction: { messageId: 'wamid.1', by: 'customer', emoji: '👍' } },
    ]);
    const off = parseWhatsAppWebhook(
      whatsapp({ type: 'reaction', reaction: { message_id: 'wamid.1' } }),
    );
    expect(off.reactions[0]?.reaction.emoji).toBeNull();
  });

  it('knows whose message was deleted or edited', () => {
    const revoke = { type: 'revoke', revoke: { original_message_id: 'wamid.1' } };
    expect(parseWhatsAppWebhook(whatsapp(revoke)).changes).toMatchObject([
      { kind: 'revoke', direction: 'inbound', originalId: 'wamid.1' },
    ]);
    expect(parseWhatsAppWebhook(whatsapp(revoke, 'smb_message_echoes')).changes).toMatchObject([
      { kind: 'revoke', direction: 'outbound' },
    ]);
  });

  it('reads the ad a message came through, without its tracking id', () => {
    const [event] = parseWhatsAppWebhook(
      whatsapp({
        type: 'text',
        text: { body: 'Is this still on?' },
        referral: {
          source_type: 'ad',
          source_id: '120',
          source_url: 'https://fb.me/abc',
          headline: 'Two for one',
          ctwa_clid: 'SECRET',
        },
      }),
    ).messages;
    expect(event?.referral).toMatchObject({
      kind: 'ad',
      id: '120',
      title: 'Two for one',
      url: 'https://fb.me/abc',
    });
    expect(JSON.stringify(event)).not.toContain('SECRET');
  });
});

describe('what is shown', () => {
  it('accepts emoji only, never words or markup', () => {
    for (const good of ['❤️', '👍🏽', '👨‍👩‍👧', '🇦🇺', '1️⃣']) expect(emojiOf(good)).toBe(good);
    for (const bad of ['', 'love', '<b>👍</b>', '12', null, '👍'.repeat(40)]) {
      expect(emojiOf(bad)).toBeNull();
    }
  });

  it('says where a customer came from, and links only https addresses', () => {
    expect(referralLabel({ kind: 'ad', title: 'Two for one', url: 'https://fb.me/abc' })).toEqual({
      label: 'an ad: “Two for one”',
      url: 'https://fb.me/abc',
    });
    expect(referralLabel({ kind: 'link', ref: 'flyer', url: 'javascript:alert(1)' })).toEqual({
      label: 'your chat link: flyer',
      url: null,
    });
    expect(referralLabel(null)).toBeNull();
  });
});
