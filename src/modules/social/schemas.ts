import { z } from 'zod';

import { emailDocDraftSchema, emailDocSchema } from './email-doc';
import { OAUTH_PROVIDERS } from './oauth-state-keys';
import { SOCIAL_PLATFORMS } from './providers/types';

export const INBOX_VIEWS = ['open', 'mine', 'unread', 'snoozed', 'done', 'all'] as const;

/**
 * The Email area's folders (ADR-073, ADR-089): threads linked to a contact; people who are not
 * contacts yet; machines' mail and senders marked "Not a customer"; and emails the business
 * started that nobody has answered yet.
 */
export const EMAIL_FOLDERS = [
  'customers',
  'review',
  'important',
  'filtered',
  'sent',
  'bin',
] as const;
export type EmailFolder = (typeof EMAIL_FOLDERS)[number];

export const inboxFiltersSchema = z.object({
  view: z.enum(INBOX_VIEWS).optional().catch(undefined),
  /** Email only; Customers when left out. */
  folder: z.enum(EMAIL_FOLDERS).optional().catch(undefined),
  platform: z.enum(SOCIAL_PLATFORMS).optional().catch(undefined),
  /** Part of the customer's name, handle or number, or of something said (ADR-067). */
  q: z
    .string()
    .trim()
    .max(100)
    .transform((value) => value || undefined)
    .optional()
    .catch(undefined),
  cursor: z.string().max(300).optional().catch(undefined),
});
export type InboxFilters = z.output<typeof inboxFiltersSchema>;

export const startConnectSchema = z.object({ provider: z.enum(OAUTH_PROVIDERS) });

export const accountIdSchema = z.object({ accountId: z.uuid() });

export const conversationIdSchema = z.object({ conversationId: z.uuid() });

/** The longest any provider accepts (TikTok); each platform's own limit is checked when sending. */
export const replySchema = z.object({
  conversationId: z.uuid(),
  body: z.string().trim().min(1, 'Write a reply first').max(6000, 'That reply is too long'),
});
export type ReplyInput = z.output<typeof replySchema>;

/** One email address as typed: trimmed and in lower case. */
const emailAddress = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'That address is too long')
  .pipe(z.email('Enter each email address like name@example.com'));

/** Recipients one email can have, To, Cc and Bcc together (Resend takes up to 50 in each). */
export const MAX_EMAIL_RECIPIENTS = 50;
/** Files one composed email can carry, and their total size. */
export const MAX_COMPOSE_FILES = 10;
export const MAX_COMPOSE_BYTES = 25 * 1024 * 1024;
/** The files Compose takes, as email replies do (MEDIA_RULES.email): up to 10 MB each. */
export const COMPOSE_FILE_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
] as const;
export const MAX_COMPOSE_FILE_BYTES = 10 * 1024 * 1024;

/**
 * An email written in Compose (ADR-089, ADR-090), from one of the business's inbox addresses to
 * anyone. The first To address is the thread's person: their reply comes back to the thread.
 * Everyone else gets the email too, and their replies start threads of their own (ADR-070: a
 * message joins a thread only from that thread's person).
 */
export const composeEmailSchema = z
  .object({
    accountId: z.uuid(),
    /** The draft this email was written in: deleted once it is sent (ADR-091). */
    draftId: z.uuid().optional(),
    to: z.array(emailAddress).min(1, 'Add someone to send it to').max(MAX_EMAIL_RECIPIENTS),
    cc: z.array(emailAddress).max(MAX_EMAIL_RECIPIENTS).default([]),
    bcc: z.array(emailAddress).max(MAX_EMAIL_RECIPIENTS).default([]),
    subject: z.string().trim().min(1, 'Add a subject').max(200, 'That subject is too long'),
    doc: emailDocSchema,
    attachments: z
      .array(
        z.object({
          path: z.string().min(1).max(500),
          fileName: z.string().trim().min(1).max(200),
          mimeType: z.string().max(200),
        }),
      )
      .max(MAX_COMPOSE_FILES, `Attach at most ${MAX_COMPOSE_FILES} files`)
      .default([]),
  })
  .refine(
    (value) => new Set([...value.to, ...value.cc, ...value.bcc]).size <= MAX_EMAIL_RECIPIENTS,
    {
      message: `An email can go to at most ${MAX_EMAIL_RECIPIENTS} people`,
      path: ['to'],
    },
  );
export type ComposeEmailInput = z.output<typeof composeEmailSchema>;

/** A file chosen in Compose, before the email exists: checked again when it is sent. */
export const composeUploadSchema = z.object({
  accountId: z.uuid(),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().max(200),
  size: z.number().int().positive().max(MAX_COMPOSE_BYTES, 'That file is too large'),
});

export const composeUploadPathSchema = z.object({ path: z.string().min(1).max(500) });

export const composeUploadCheckSchema = z.object({
  path: z.string().min(1).max(500),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().max(200),
});

export const messageIdSchema = z.object({ messageId: z.uuid() });

export const linkContactSchema = z.object({
  conversationId: z.uuid(),
  contactId: z.uuid().nullable(),
});

export const conversationStatusSchema = z.object({
  conversationId: z.uuid(),
  status: z.enum(['open', 'done']),
});

/**
 * A value for a template placeholder. WhatsApp refuses line breaks, tabs and more than four
 * spaces in a row in a value (error 132018), so they are refused here first.
 */
const templateValue = z
  .string()
  .trim()
  .min(1, 'Fill in every value')
  .max(500, 'That value is too long')
  .refine((value) => !/[\n\r\t]/.test(value) && !/ {5,}/.test(value), {
    message: 'Values cannot have line breaks, tabs or long runs of spaces',
  });

export const templateReplySchema = z.object({
  conversationId: z.uuid(),
  templateId: z.uuid(),
  values: z.array(templateValue).max(20),
});
export type TemplateReplyInput = z.output<typeof templateReplySchema>;

/**
 * What the page reports when Embedded Signup finishes. The ids come from the browser, so the
 * service trusts them only after the business's own token finds that number in that account.
 */
export const connectWhatsAppSchema = z.object({
  code: z.string().min(1).max(2048),
  wabaId: z.string().regex(/^\d{5,30}$/),
  phoneNumberId: z.string().regex(/^\d{5,30}$/),
  coexistence: z.boolean(),
});
export type ConnectWhatsAppInput = z.output<typeof connectWhatsAppSchema>;

/** Languages offered for a new template; Meta supports more, added as businesses need them. */
export const TEMPLATE_LANGUAGES = {
  en: 'English',
  en_GB: 'English (UK)',
  en_US: 'English (US)',
  zh_CN: 'Chinese (simplified)',
  zh_HK: 'Chinese (Hong Kong)',
  zh_TW: 'Chinese (traditional)',
  vi: 'Vietnamese',
  ko: 'Korean',
  ja: 'Japanese',
  th: 'Thai',
  id: 'Indonesian',
  ms: 'Malay',
  fil: 'Filipino',
  hi: 'Hindi',
  pa: 'Punjabi',
  bn: 'Bengali',
  ur: 'Urdu',
  ta: 'Tamil',
  ar: 'Arabic',
  es: 'Spanish',
  it: 'Italian',
  el: 'Greek',
  de: 'German',
  fr: 'French',
  pt_BR: 'Portuguese (Brazil)',
} as const;

const noPlaceholder = (value: string | undefined) => !value || !value.includes('{{');

/**
 * A new WhatsApp template for Meta's review. Placeholders are numbered {{1}}, {{2}}… in order,
 * each with an example (Meta reviews with them), and the body may not start or end with one
 * (Meta refuses those).
 */
export const createTemplateSchema = z
  .object({
    accountId: z.uuid(),
    name: z
      .string()
      .trim()
      .regex(/^[a-z0-9_]{1,100}$/, 'Use lower-case letters, numbers and underscores only'),
    category: z.enum(['utility', 'marketing']),
    language: z.enum(Object.keys(TEMPLATE_LANGUAGES) as [keyof typeof TEMPLATE_LANGUAGES]),
    body: z.string().trim().min(1, 'Write the message').max(1024, 'At most 1024 characters'),
    examples: z.array(z.string().trim().min(1, 'Give an example').max(200)).max(20),
    headerText: z
      .string()
      .trim()
      .max(60, 'At most 60 characters')
      .refine(noPlaceholder, 'The heading cannot have placeholders')
      .optional()
      .transform((value) => value || null),
    footerText: z
      .string()
      .trim()
      .max(60, 'At most 60 characters')
      .refine(noPlaceholder, 'The footer cannot have placeholders')
      .optional()
      .transform((value) => value || null),
  })
  .superRefine((input, issues) => {
    const found = [...input.body.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].map((match) => match[1]);
    const distinct = [...new Set(found)];
    const expected = distinct.map((_, index) => String(index + 1));
    if (distinct.some((name, index) => name !== expected[index])) {
      issues.addIssue({
        code: 'custom',
        path: ['body'],
        message: 'Number the placeholders {{1}}, {{2}}… in the order they appear',
      });
      return;
    }
    if (/^\s*\{\{/.test(input.body) || /\}\}\s*$/.test(input.body)) {
      issues.addIssue({
        code: 'custom',
        path: ['body'],
        message: 'The message cannot start or end with a placeholder',
      });
    }
    if (input.examples.length !== distinct.length) {
      issues.addIssue({
        code: 'custom',
        path: ['examples'],
        message: 'Give one example for each placeholder',
      });
    }
  });
export type CreateTemplateInput = z.output<typeof createTemplateSchema>;

export const templateIdSchema = z.object({ templateId: z.uuid() });

/** Who looks after a conversation; null hands it back to the whole team (ADR-067). */
export const assignSchema = z.object({
  conversationId: z.uuid(),
  userId: z.uuid().nullable(),
});
export type AssignInput = z.output<typeof assignSchema>;

/** Set a conversation aside until a time; a customer writing again brings it back at once. */
export const snoozeSchema = z.object({
  conversationId: z.uuid(),
  until: z.iso.datetime({ offset: true }),
});
export type SnoozeInput = z.output<typeof snoozeSchema>;

/** The largest file a reply may carry on any platform; each platform's own limit is lower. */
export const MAX_REPLY_FILE_BYTES = 16 * 1024 * 1024;

/** Asking to upload a reply's attachment; the server chooses where it goes. */
export const mediaUploadSchema = z.object({
  conversationId: z.uuid(),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().min(3).max(120),
  size: z.number().int().positive().max(MAX_REPLY_FILE_BYTES, 'Files can be up to 16 MB'),
});

/** Sending the uploaded attachment; on WhatsApp the caption goes with it. */
export const mediaReplySchema = z.object({
  conversationId: z.uuid(),
  path: z.string().min(10).max(400),
  mimeType: z.string().trim().min(3).max(120),
  fileName: z.string().trim().min(1).max(200),
  caption: z
    .string()
    .trim()
    .max(1024, 'At most 1024 characters with a file')
    .optional()
    .transform((value) => value || null),
});
export type MediaReplyInput = z.output<typeof mediaReplySchema>;

/** How an account treats senders who match no contact (ADR-068). */
export const accountSettingsInputSchema = z.object({
  accountId: z.uuid(),
  createLeadForUnknown: z.boolean(),
  leadSourceId: z.uuid().nullable(),
  /** Open a helpdesk ticket for each conversation without one (ADR-069). */
  autoTicket: z.boolean().optional(),
  autoTicketPriority: z.enum(['low', 'normal', 'high', 'urgent']).optional(),
});
/** The auto-ticket fields may be left out: they then stay as they are. */
export type AccountSettingsInput = z.input<typeof accountSettingsInputSchema>;

/** A private note for colleagues in a conversation; never sent to the customer (ADR-068). */
export const noteSchema = z.object({
  conversationId: z.uuid(),
  body: z.string().trim().min(1, 'Write the note first').max(4000, 'That note is too long'),
});
export type NoteInput = z.output<typeof noteSchema>;

/** A saved reply: shared with the team, or the person's own. */
export const cannedResponseSchema = z.object({
  id: z.uuid().optional(),
  title: z
    .string()
    .trim()
    .min(1, 'Give it a title')
    .max(120, 'Keep the title under 120 characters'),
  shortcut: z
    .string()
    .trim()
    .toLowerCase()
    .max(32, 'Keep the shortcut under 32 characters')
    .regex(
      /^([a-z0-9][a-z0-9-]*)?$/,
      'Use letters, numbers and dashes, starting with a letter or number',
    )
    .transform((value) => value || null),
  body: z.string().trim().min(1, 'Write the reply').max(4096, 'That reply is too long'),
  shared: z.boolean(),
});
export type CannedResponseInput = z.output<typeof cannedResponseSchema>;

export const cannedResponseIdSchema = z.object({ id: z.uuid() });

/** A new email inbox (ADR-070): its name and the address's local part at the platform's domain. */
export const emailInboxSchema = z.object({
  name: z.string().trim().min(2, 'Give it a name').max(80, 'Keep the name under 80 characters'),
  localPart: z
    .string()
    .trim()
    .toLowerCase()
    .regex(
      /^[a-z0-9](?:[a-z0-9.-]{1,38}[a-z0-9])$/,
      'Use 3 to 40 letters, numbers, dots or dashes, starting and ending with a letter or number',
    ),
  createLeadForUnknown: z.boolean().default(true),
});
export type EmailInboxInput = z.output<typeof emailInboxSchema>;

const hostName = z
  .string()
  .trim()
  .toLowerCase()
  .max(253, 'That server name is too long')
  .regex(
    /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/,
    'Enter the server name, such as imap.example.com',
  );

/**
 * A business's own mailbox (ADR-117): read over IMAP, replies sent over SMTP, signed in with an
 * app password. Only the encrypted ports are offered (993/465, or 143/587 with STARTTLS).
 */
const mailboxServerFields = {
  imapHost: hostName,
  imapPort: z.coerce.number().refine((port) => port === 993 || port === 143, 'Use port 993 or 143'),
  smtpHost: hostName,
  smtpPort: z.coerce.number().refine((port) => port === 465 || port === 587, 'Use port 465 or 587'),
  username: z.string().trim().min(1, 'Enter the sign-in name').max(254, 'That name is too long'),
};

export const mailboxConnectSchema = z.object({
  name: z.string().trim().min(2, 'Give it a name').max(80, 'Keep the name under 80 characters'),
  address: z.string().trim().toLowerCase().pipe(z.email('Enter the email address').max(254)),
  ...mailboxServerFields,
  password: z.string().min(1, 'Enter the app password').max(500, 'That password is too long'),
  createLeadForUnknown: z.boolean().default(true),
});
export type MailboxConnectInput = z.output<typeof mailboxConnectSchema>;

/** New server settings for a mailbox; the password is kept when left empty. */
export const mailboxUpdateSchema = z.object({
  accountId: z.uuid(),
  ...mailboxServerFields,
  password: z
    .string()
    .max(500, 'That password is too long')
    .optional()
    .transform((value) => value || null),
});
export type MailboxUpdateInput = z.output<typeof mailboxUpdateSchema>;

export const mailboxIdSchema = z.object({ accountId: z.uuid() });

/** Marking an email thread's sender "Not a customer", or moving them back (ADR-073). */
export const senderRuleSchema = z.object({ conversationId: z.uuid() });

/** A file or picture on a draft, as Compose holds it. */
const draftFile = z.object({
  path: z.string().min(1).max(500),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().max(200),
  size: z.number().int().min(0).max(MAX_COMPOSE_BYTES),
});

/**
 * An email being written, saved as a draft (ADR-091). Lenient where writing is unfinished: the
 * addresses are kept as typed and the text may be empty. Sending checks it all properly.
 */
export const emailDraftSchema = z.object({
  id: z.uuid().optional(),
  accountId: z.uuid(),
  to: z.array(z.string().trim().max(254)).max(MAX_EMAIL_RECIPIENTS).default([]),
  cc: z.array(z.string().trim().max(254)).max(MAX_EMAIL_RECIPIENTS).default([]),
  bcc: z.array(z.string().trim().max(254)).max(MAX_EMAIL_RECIPIENTS).default([]),
  subject: z.string().max(200).default(''),
  doc: emailDocDraftSchema.default([]),
  attachments: z.array(draftFile).max(MAX_COMPOSE_FILES).default([]),
});
export type EmailDraftInput = z.output<typeof emailDraftSchema>;

export const draftIdSchema = z.object({ id: z.uuid() });

/** A person's own email signature (ADR-091); an empty document removes it. */
export const emailSignatureSchema = z.object({
  doc: emailDocDraftSchema,
  useOnNew: z.boolean(),
  useOnReplies: z.boolean(),
});
export type EmailSignatureInput = z.output<typeof emailSignatureSchema>;

/** What is being typed in To, Cc or Bcc, for address suggestions (ADR-091). */
export const addressQuerySchema = z.object({ q: z.string().trim().max(100) });

/**
 * A formatted email reply on a thread (ADR-091): to the thread's person, with Cc and Bcc, text
 * and files as Compose writes them.
 */
export const emailReplySchema = z.object({
  conversationId: z.uuid(),
  cc: z.array(emailAddress).max(MAX_EMAIL_RECIPIENTS).default([]),
  bcc: z.array(emailAddress).max(MAX_EMAIL_RECIPIENTS).default([]),
  doc: emailDocSchema,
  attachments: z
    .array(
      z.object({
        path: z.string().min(1).max(500),
        fileName: z.string().trim().min(1).max(200),
        mimeType: z.string().max(200),
      }),
    )
    .max(MAX_COMPOSE_FILES)
    .default([]),
});
export type EmailReplyInput = z.output<typeof emailReplySchema>;

/* ------------------------------------------------------------- Bin and Important (ADR-093) */

/** How long an email thread stays in the Bin before it is deleted for good. */
export const EMAIL_BIN_DAYS = 30;

/** One or more email threads, as chosen in the list. */
export const emailThreadsSchema = z.object({
  conversationIds: z.array(z.uuid()).min(1, 'Choose an email first').max(100),
});
export type EmailThreadsInput = z.output<typeof emailThreadsSchema>;

export const emailImportantSchema = z.object({
  conversationIds: z.array(z.uuid()).min(1).max(100),
  important: z.boolean(),
});
export type EmailImportantInput = z.output<typeof emailImportantSchema>;
