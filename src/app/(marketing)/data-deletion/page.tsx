import type { Metadata } from 'next';
import Link from 'next/link';

import { LegalContact } from '@/components/marketing/legal-contact';
import {
  LegalList,
  LegalPage,
  LegalSteps,
  type LegalSection,
} from '@/components/marketing/legal-page';

/*
 * Data deletion instructions (ADR-108): the "Data Deletion Instructions URL" of Meta's App
 * Dashboard, and the deletion right that Meta's Platform Terms (3.d, 4.b) and TikTok's Developer
 * Terms ask for. Every step names a real control: Disconnect and "Delete its data" on Connected
 * accounts, and "Delete conversation" in a conversation's details (app.social_purge_account,
 * app.social_purge_conversation). Change this page whenever those change.
 */

export const metadata: Metadata = {
  title: 'Delete your data',
  description:
    'How to delete the data Meroidea holds from Facebook, Instagram, WhatsApp, TikTok and email, and how to ask us to delete your personal information.',
};

const UPDATED = '2 December 2026';

const link = 'text-primary underline-offset-4 hover:underline';

export default function DataDeletionPage() {
  const sections: LegalSection[] = [
    {
      id: 'business',
      title: 'If your business connected Facebook, Instagram, WhatsApp or TikTok',
      body: (
        <>
          <p>
            An administrator of your business (anyone whose role has the &ldquo;Connect and
            disconnect social media accounts&rdquo; permission) can delete everything Meroidea
            received from an account, straight away, without contacting us:
          </p>
          <LegalSteps
            items={[
              <>
                Sign in to Meroidea and open{' '}
                <strong>Communication → Social inbox → Settings → Connected accounts</strong>.
              </>,
              <>
                Choose <strong>Disconnect</strong> next to the account. Its access token is deleted
                at once, and no new messages arrive.
              </>,
              <>
                Under <strong>Disconnected</strong>, choose <strong>Delete its data</strong> next to
                the account and confirm. Every conversation from that account, with its messages,
                private notes, photos and files, its message templates and the account itself are
                deleted from Meroidea immediately.
              </>,
            ]}
          />
          <p>
            You can also remove Meroidea&rsquo;s access on the platform itself, in the business
            integrations or connected apps settings of Facebook, Instagram, WhatsApp Manager or
            TikTok. That stops new messages; to delete what Meroidea already holds, follow the steps
            above or contact us.
          </p>
        </>
      ),
    },
    {
      id: 'conversation',
      title: 'Deleting one customer’s conversation',
      body: (
        <>
          <p>
            When a customer asks a business to erase their messages, an administrator of the
            business can delete that one conversation:
          </p>
          <LegalSteps
            items={[
              'Open the conversation in the Social inbox.',
              <>
                In its details, under <strong>Privacy</strong>, choose{' '}
                <strong>Delete conversation</strong> and confirm.
              </>,
            ]}
          />
          <p>
            The conversation, its messages, private notes, photos and files are deleted from
            Meroidea immediately. Emails are deleted from the Email area: deleted emails go to the
            Bin and are erased for good after 30 days, or at once with{' '}
            <strong>Delete forever</strong>.
          </p>
        </>
      ),
    },
    {
      id: 'customer',
      title: 'If you messaged a business that uses Meroidea',
      body: (
        <>
          <p>
            The business you wrote to decides what happens to your conversation, so please ask it
            directly to delete your messages; it can do so in a few clicks. If you would rather,
            contact us with the name of the business and the platform you used (for example
            Instagram or WhatsApp), and we will pass your request on and help the business carry it
            out.
          </p>
          <p>
            Deleting your conversation in Meroidea does not delete it from Facebook, Instagram,
            WhatsApp or TikTok, where your own copy stays. You can delete it there in that app.
          </p>
        </>
      ),
    },
    {
      id: 'ask-us',
      title: 'Asking us to delete your information',
      body: (
        <>
          <p>
            Anyone can ask us to delete personal information we hold about them, including people
            who have a Meroidea login or who contacted us. Write to us using the details below and
            tell us:
          </p>
          <LegalList
            items={[
              'your name and how to contact you;',
              'what you would like deleted (for example, your enquiry, your login, or the data from a Facebook Page or TikTok account), and for a connected account its name;',
              'for a business account, that you are authorised to act for the business.',
            ]}
          />
          <p>
            We will confirm who you are, carry out the deletion or pass it to the business that
            controls the information, and reply to confirm what was deleted, usually within 30 days.
            If something cannot be deleted, we will explain why.
          </p>
        </>
      ),
    },
    {
      id: 'kept',
      title: 'What is kept after deletion',
      body: (
        <LegalList
          items={[
            'A record that a deletion happened, who made it and when, but never the content of what was deleted.',
            'A helpdesk ticket made from a deleted conversation stays, without the conversation, until the business deletes it.',
            'Records the law requires a business to keep, such as tax and employment records.',
            'Copies in our database provider’s backups, until those backups are overwritten.',
          ]}
        />
      ),
    },
    {
      id: 'contact',
      title: 'Contact us',
      body: <LegalContact />,
    },
  ];

  return (
    <LegalPage
      title="Delete your data"
      updated={UPDATED}
      intro={
        <p>
          This page explains how to delete the information Meroidea holds from Facebook, Instagram,
          WhatsApp, TikTok and email, and how to ask us to delete any personal information about
          you. Our{' '}
          <Link href="/privacy" className={link}>
            Privacy Policy
          </Link>{' '}
          explains what we hold and why.
        </p>
      }
      sections={sections}
    />
  );
}
