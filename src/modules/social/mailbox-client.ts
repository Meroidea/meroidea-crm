import 'server-only';

import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';

import {
  isAcceptableHostName,
  resolvePublicAddress,
  UnsafeAddressError,
} from '@/server/public-net';

import { ProviderError } from './providers/types';

/*
 * A business's own mailbox (ADR-117): IMAP to read its inbox, SMTP to send as it. Only TLS
 * (993 / 465, or STARTTLS made compulsory on 143 / 587), only hosts on the public internet, and
 * each connection pinned to the address that was checked so DNS cannot move it afterwards. The
 * password is read only to open the connection and never logged or returned.
 */

export type MailboxServer = {
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  username: string;
};

const TIMEOUTS = { connectionTimeout: 15_000, greetingTimeout: 15_000 };

/** A failure in words the business can act on; never the server's own text. */
export class MailboxError extends Error {
  constructor(
    message: string,
    readonly kind: 'address' | 'login' | 'connect',
  ) {
    super(message);
    this.name = 'MailboxError';
  }
}

function explain(error: unknown, server: 'IMAP' | 'SMTP'): MailboxError {
  if (error instanceof MailboxError) return error;
  if (error instanceof UnsafeAddressError) {
    return new MailboxError(`The ${server} server is not on the public internet.`, 'address');
  }
  const record = error as { authenticationFailed?: boolean; code?: string; responseCode?: number };
  if (
    record.authenticationFailed ||
    record.code === 'EAUTH' ||
    record.responseCode === 535 ||
    record.responseCode === 534
  ) {
    return new MailboxError(
      `The ${server} server refused the username or password. Many providers need an app password.`,
      'login',
    );
  }
  return new MailboxError(`Could not connect to the ${server} server.`, 'connect');
}

export async function openImap(server: MailboxServer, password: string): Promise<ImapFlow> {
  if (!isAcceptableHostName(server.imapHost)) {
    throw new MailboxError('The IMAP server is not on the public internet.', 'address');
  }
  try {
    const address = await resolvePublicAddress(server.imapHost);
    const client = new ImapFlow({
      host: address,
      port: server.imapPort,
      secure: server.imapPort === 993,
      doSTARTTLS: server.imapPort === 143 ? true : undefined,
      servername: server.imapHost,
      tls: { servername: server.imapHost, minVersion: 'TLSv1.2', rejectUnauthorized: true },
      auth: { user: server.username, pass: password },
      logger: false,
      disableAutoIdle: true,
      socketTimeout: 60_000,
      ...TIMEOUTS,
    });
    // An error after connecting must not crash the process; the caller sees the failed command.
    client.on('error', () => undefined);
    await client.connect();
    return client;
  } catch (error) {
    throw explain(error, 'IMAP');
  }
}

async function smtpTransport(server: MailboxServer, password: string) {
  if (!isAcceptableHostName(server.smtpHost)) {
    throw new MailboxError('The SMTP server is not on the public internet.', 'address');
  }
  const address = await resolvePublicAddress(server.smtpHost).catch((error) => {
    throw explain(error, 'SMTP');
  });
  return nodemailer.createTransport({
    host: address,
    port: server.smtpPort,
    secure: server.smtpPort === 465,
    requireTLS: server.smtpPort === 587,
    name: server.smtpHost,
    tls: { servername: server.smtpHost, minVersion: 'TLSv1.2', rejectUnauthorized: true },
    auth: { user: server.username, pass: password },
    disableFileAccess: true,
    disableUrlAccess: true,
    socketTimeout: 30_000,
    ...TIMEOUTS,
  });
}

/** Logs in to both servers and out again; throws a MailboxError saying which part failed. */
export async function checkMailbox(server: MailboxServer, password: string): Promise<void> {
  const imap = await openImap(server, password);
  await imap.logout().catch(() => undefined);
  const smtp = await smtpTransport(server, password);
  try {
    await smtp.verify();
  } catch (error) {
    throw explain(error, 'SMTP');
  } finally {
    smtp.close();
  }
}

export type MailboxMessage = {
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  html: string;
  headers: Record<string, string>;
  attachments: { filename: string; content: Uint8Array; contentType: string; cid?: string }[];
};

/** Sends through the business's SMTP server; returns the Message-ID it went out with. */
export async function sendThroughMailbox(
  server: MailboxServer,
  password: string,
  message: MailboxMessage,
): Promise<string> {
  const smtp = await smtpTransport(server, password);
  try {
    const info = await smtp.sendMail({
      from: message.from,
      to: message.to,
      cc: message.cc,
      bcc: message.bcc,
      subject: message.subject,
      text: message.text,
      html: message.html,
      headers: message.headers,
      attachments: message.attachments.map((file) => ({
        filename: file.filename,
        content: Buffer.from(file.content),
        contentType: file.contentType,
        ...(file.cid ? { cid: file.cid } : {}),
      })),
    });
    return String(info.messageId);
  } catch (error) {
    const mapped = explain(error, 'SMTP');
    throw new ProviderError('email', mapped.message, { reconnect: mapped.kind === 'login' });
  } finally {
    smtp.close();
  }
}
