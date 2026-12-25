import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { pino } from 'pino';
import { loadEnv } from '@/config/env.js';
import { parseMessageCentralReceipts, parseMsg91Receipts, smsVar } from '@/modules/notices/rules.js';
import { createNoticeSmsSenders, noticeText } from '@/platform/providers/notice-sms.js';

const silent = pino({ level: 'silent' });

describe('notice SMS rules', () => {
  it('keeps template variables to one line of at most 30 characters', () => {
    assert.equal(smsVar('  Water   off\ntomorrow '), 'Water off tomorrow');
    assert.equal(smsVar('x'.repeat(30)), 'x'.repeat(30));
    const cut = smsVar('Lift maintenance in Block C from 10 am to 4 pm');
    assert.equal(cut.length <= 30, true);
    assert.equal(cut, 'Lift maintenance in Block C...');
  });

  it('fills the message text', () => {
    assert.equal(
      noticeText('Urgent notice from {colony} RWA: {title}.', { colony: 'Sushant Lok', title: 'Water off' }),
      'Urgent notice from Sushant Lok RWA: Water off.',
    );
  });

  it('reads MSG91 reports: one, a list, or wrapped in data; skips non-final ones', () => {
    assert.deepEqual(parseMsg91Receipts({ requestId: 'r1', status: 1 }), [
      { ref: 'r1', status: 'delivered' },
    ]);
    assert.deepEqual(
      parseMsg91Receipts({
        data: [
          { requestId: 'r2', status: '2', failureReason: 'Absent subscriber' },
          { requestId: 'r3', status: 0 },
          { status: 1 },
          'junk',
        ],
      }),
      [{ ref: 'r2', status: 'failed', error: 'msg91 2 Absent subscriber' }],
    );
    assert.deepEqual(parseMsg91Receipts([{ requestId: 'r4', status: 'Rejected' }]), [
      { ref: 'r4', status: 'failed', error: 'msg91 rejected' },
    ]);
    assert.deepEqual(parseMsg91Receipts(null), []);
  });

  it('reads Message Central reports', () => {
    assert.deepEqual(parseMessageCentralReceipts({ messageId: 'm1', status: 'DELIVRD' }), [
      { ref: 'm1', status: 'delivered' },
    ]);
    assert.deepEqual(
      parseMessageCentralReceipts([
        { messageId: 'm2', status: 'UNDELIV', errorCode: '001' },
        { messageId: 'm3', status: 'UNKNOWN' },
      ]),
      [{ ref: 'm2', status: 'failed', error: 'messagecentral UNDELIV 001' }],
    );
  });
});

describe('env: notice SMS', () => {
  const base = {
    DATABASE_URL: 'postgres://x',
    SQS_DEFAULT_QUEUE_URL: 'q',
    SQS_SOS_QUEUE_URL: 'q',
    JWT_PRIVATE_KEY: 'k',
    JWT_PUBLIC_KEY: 'k',
    PHONE_HASH_PEPPER: 'p'.repeat(32),
    OTP_HMAC_SECRET: 's'.repeat(32),
    PII_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
  };

  it('defaults to the console sender with no fallback; an empty fallback counts as none', () => {
    const env = loadEnv({ ...base, SMS_NOTICE_FALLBACK: '' });
    assert.equal(env.SMS_NOTICE_PRIMARY, 'console');
    assert.equal(env.SMS_NOTICE_FALLBACK, undefined);
    assert.equal(env.SMS_RECEIPT_WAIT_S, 20);
    const s = createNoticeSmsSenders(env, silent);
    assert.equal(s.primary.vendor, 'console');
    assert.equal(s.fallback, null);
  });

  it('needs each vendor’s keys, and a fallback different from the primary', () => {
    assert.throws(() => loadEnv({ ...base, SMS_NOTICE_PRIMARY: 'msg91' }), /MSG91_NOTICE_TEMPLATE_ID/);
    assert.throws(
      () => loadEnv({ ...base, SMS_NOTICE_FALLBACK: 'messagecentral', MESSAGECENTRAL_AUTH_TOKEN: 't' }),
      /MESSAGECENTRAL_SENDER_ID/,
    );
    assert.throws(() => loadEnv({ ...base, SMS_NOTICE_FALLBACK: 'console' }), /must differ/);
  });
});

/** Fake vendors on localhost: checks what each sender puts on the wire. */
describe('notice SMS senders', () => {
  let server: http.Server;
  let baseUrl = '';
  const seen: { path: string; query: Record<string, string>; body: string }[] = [];

  before(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const url = new URL(req.url ?? '/', 'http://x');
        seen.push({
          path: url.pathname,
          query: Object.fromEntries(url.searchParams),
          body: Buffer.concat(chunks).toString(),
        });
        const body = url.pathname.endsWith('/flow')
          ? { type: 'success', message: 'req-123' }
          : { responseCode: 200, message: 'SUCCESS', data: { transactionId: 'tx-9', responseCode: '200' } };
        res.writeHead(200).end(JSON.stringify(body));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => new Promise<void>((r) => server.close(() => r())));

  const env = () =>
    loadEnv({
      DATABASE_URL: 'postgres://x',
      SQS_DEFAULT_QUEUE_URL: 'q',
      SQS_SOS_QUEUE_URL: 'q',
      JWT_PRIVATE_KEY: 'k',
      JWT_PUBLIC_KEY: 'k',
      PHONE_HASH_PEPPER: 'p'.repeat(32),
      OTP_HMAC_SECRET: 's'.repeat(32),
      PII_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
      SMS_NOTICE_PRIMARY: 'msg91',
      SMS_NOTICE_FALLBACK: 'messagecentral',
      MSG91_AUTH_KEY: 'k',
      MSG91_NOTICE_TEMPLATE_ID: 'tpl-en',
      MSG91_BASE_URL: baseUrl,
      MESSAGECENTRAL_AUTH_TOKEN: 't',
      MESSAGECENTRAL_BASE_URL: baseUrl,
      MESSAGECENTRAL_SENDER_ID: 'PADOSI',
      MESSAGECENTRAL_ENTITY_ID: 'ent-1',
      MESSAGECENTRAL_NOTICE_TEMPLATE_ID: 'dlt-en',
    });

  it('MSG91 sends the flow with colony and title; Hindi falls back to English without a Hindi template', async () => {
    const { primary } = createNoticeSmsSenders(env(), silent);
    assert.equal(primary.hindi, false);
    const ref = await primary.send({
      to: '+919812345678',
      hindi: true,
      colony: 'Sushant Lok',
      title: 'Water off',
    });
    assert.equal(ref, 'req-123');
    const last = seen.at(-1)!;
    assert.equal(last.path, '/flow');
    assert.deepEqual(JSON.parse(last.body), {
      template_id: 'tpl-en',
      short_url: '0',
      recipients: [{ mobiles: '919812345678', colony: 'Sushant Lok', title: 'Water off' }],
    });
  });

  it('Message Central sends the whole text with the DLT ids and returns the transaction id', async () => {
    const { fallback } = createNoticeSmsSenders(env(), silent);
    const ref = await fallback!.send({
      to: '+919812345678',
      hindi: false,
      colony: 'Sushant Lok',
      title: 'Water off',
    });
    assert.equal(ref, 'tx-9');
    assert.deepEqual(seen.at(-1)!.query, {
      countryCode: '91',
      type: 'SMS',
      flowType: 'SMS',
      mobileNumber: '9812345678',
      senderId: 'PADOSI',
      message: 'Urgent notice from Sushant Lok RWA: Water off. Open the Padosi app to read it.',
      messageType: 'TRANSACTION',
      templateId: 'dlt-en',
      entityId: 'ent-1',
    });
  });
});
