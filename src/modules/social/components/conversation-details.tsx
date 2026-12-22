import { Mail, Megaphone, Phone } from 'lucide-react';
import type { ReactNode } from 'react';

import { Badge } from '@/components/ui/badge';

import { AssignSelect, SnoozeControl } from './conversation-controls';
import { CustomerAvatar, PlatformBadge } from './platform-badge';
import { ReplyWindowBadge } from './reply-window';
import { ContactLinker, StatusButton, SuggestedContacts } from './social-tools';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 border-b pb-4 last:border-b-0 last:pb-0">
      <h2 className="text-xs font-medium text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

/**
 * The conversation's third pane (ADR-067): who the customer is on the platform and in the CRM,
 * the reply window, who looks after it, and its status. A server component; the controls in it
 * are client components calling the inbox's actions.
 */
export function ConversationDetails(props: {
  conversationId: string;
  name: string;
  hasPicture: boolean;
  platform: Parameters<typeof PlatformBadge>[0]['platform'];
  handle: string | null;
  phone: string | null;
  /** Email (ADR-070): the customer's address. */
  email?: string | null;
  accountName: string;
  accountBadge: string | null;
  /** The platform's reply windows; null for email, which has none (ADR-070). */
  window: { normal: string | null; human: string | null } | null;
  status: string;
  snoozedLabel: string | null;
  snoozeOptions: { label: string; until: string }[];
  /** The ad or link that brought the customer here (ADR-128). */
  cameFrom?: { label: string; url: string | null } | null;
  assignedUserId: string | null;
  members: { userId: string; fullName: string }[];
  myUserId: string;
  canReply: boolean;
  contact: {
    label: string;
    id: string | null;
    name: string | null;
    email: string | null;
    phone: string | null;
    canLink: boolean;
    /** How the link was made (ADR-068): auto, created, suggested, manual or not looked up. */
    match: string | null;
    /** Contacts sharing the customer's number, when more than one did. */
    suggestions: { id: string; name: string }[];
  };
  /** The helpdesk tickets for this conversation (ADR-069); empty for people who cannot work them. */
  ticket?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4">
      <Section title="Customer">
        <div className="flex items-center gap-3">
          <CustomerAvatar
            conversationId={props.conversationId}
            name={props.name}
            hasPicture={props.hasPicture}
            className="size-10 text-sm"
          />
          <div className="min-w-0">
            <p className="truncate font-medium" data-sensitive>
              {props.name}
            </p>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <PlatformBadge platform={props.platform} />
              {props.handle && <span data-sensitive>@{props.handle}</span>}
            </div>
          </div>
        </div>
        {props.email && (
          <p className="flex items-center gap-1.5 truncate text-sm" data-sensitive>
            <Mail aria-hidden className="size-3.5 shrink-0 text-muted-foreground" /> {props.email}
          </p>
        )}
        {props.phone && (
          <p className="flex items-center gap-1.5 text-sm" data-sensitive>
            <Phone aria-hidden className="size-3.5 text-muted-foreground" /> +{props.phone}
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          Writing to {props.accountName}{' '}
          {props.accountBadge && <Badge variant="destructive">{props.accountBadge}</Badge>}
        </p>
        {props.cameFrom && (
          <p className="flex items-start gap-1.5 text-sm wrap-anywhere">
            <Megaphone aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
            <span>
              Came from{' '}
              {props.cameFrom.url ? (
                <a
                  href={props.cameFrom.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline underline-offset-4"
                >
                  {props.cameFrom.label}
                </a>
              ) : (
                props.cameFrom.label
              )}
            </span>
          </p>
        )}
        {props.window && (
          <ReplyWindowBadge normalEndsAt={props.window.normal} humanEndsAt={props.window.human} />
        )}
      </Section>

      {props.contact.canLink && (
        <Section title={`Linked ${props.contact.label.toLowerCase()}`}>
          <ContactLinker
            conversationId={props.conversationId}
            contactId={props.contact.id}
            contactName={props.contact.name}
            contactLabel={props.contact.label}
          />
          {props.contact.id && props.contact.match === 'auto' && (
            <p className="text-xs text-muted-foreground">
              Found by their {props.email ? 'email address' : 'number'}.
            </p>
          )}
          {props.contact.id && props.contact.match === 'created' && (
            <p className="text-xs text-muted-foreground">
              Made as a new lead from this conversation.
            </p>
          )}
          {!props.contact.id && props.contact.suggestions.length > 0 && (
            <SuggestedContacts
              matchedBy={props.email ? 'email' : 'phone'}
              conversationId={props.conversationId}
              contactLabel={props.contact.label}
              suggestions={props.contact.suggestions}
            />
          )}
          {props.contact.email && (
            <p className="flex items-center gap-1.5 text-sm" data-sensitive>
              <Mail aria-hidden className="size-3.5 text-muted-foreground" /> {props.contact.email}
            </p>
          )}
          {props.contact.phone && (
            <p className="flex items-center gap-1.5 text-sm" data-sensitive>
              <Phone aria-hidden className="size-3.5 text-muted-foreground" /> {props.contact.phone}
            </p>
          )}
        </Section>
      )}

      {props.ticket && <Section title="Helpdesk">{props.ticket}</Section>}

      {props.canReply && (
        <>
          <Section title="Assignment">
            <AssignSelect
              conversationId={props.conversationId}
              assignedUserId={props.assignedUserId}
              members={props.members}
              myUserId={props.myUserId}
            />
          </Section>
          <Section title="Status">
            <StatusButton conversationId={props.conversationId} status={props.status} />
            <SnoozeControl
              conversationId={props.conversationId}
              snoozedLabel={props.snoozedLabel}
              options={props.snoozeOptions}
            />
          </Section>
        </>
      )}
    </div>
  );
}
