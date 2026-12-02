import type { Metadata } from 'next';
import Link from 'next/link';

import { LegalContact, operatorName } from '@/components/marketing/legal-contact';
import { LegalList, LegalPage, type LegalSection } from '@/components/marketing/legal-page';

/*
 * Terms of use (ADR-108): the public terms TikTok's app review asks for, covering the website and
 * everyone who signs in. A business's own contract is its service agreement (ADR-047), which
 * prevails. Kept short and fair on purpose: standard-form contracts with small businesses are
 * subject to the unfair contract terms law, and the Australian Consumer Law's guarantees cannot be
 * excluded. A draft for legal review: docs/legal-review.md.
 */

export const metadata: Metadata = {
  title: 'Terms of Use',
  description: 'The terms for using the Meroidea website and platform.',
};

const UPDATED = '2 December 2026';

const link = 'text-primary underline-offset-4 hover:underline';

export default function TermsPage() {
  const name = operatorName();
  const sections: LegalSection[] = [
    {
      id: 'about',
      title: 'About these terms',
      body: (
        <>
          <p>
            {name} (&ldquo;we&rdquo;, &ldquo;us&rdquo;) runs Meroidea. These terms apply to everyone
            who visits our website or signs in to Meroidea. By using either, you agree to them.
          </p>
          <p>
            Businesses use Meroidea under a service agreement with us. If anything in these terms
            conflicts with a business&rsquo;s service agreement, the service agreement applies.
          </p>
        </>
      ),
    },
    {
      id: 'accounts',
      title: 'Your login',
      body: (
        <LegalList
          items={[
            'Logins are created by a business’s administrator, for people that business authorises. Use Meroidea only for the business that gave you access, and only as your role allows.',
            'Keep your password to yourself and tell your administrator straight away if you think someone else has used your login.',
            'Your administrator can change your access or close your login at any time.',
          ]}
        />
      ),
    },
    {
      id: 'use',
      title: 'Using Meroidea properly',
      body: (
        <>
          <p>When you use Meroidea, you must not:</p>
          <LegalList
            items={[
              'break the law, including privacy, spam, anti-discrimination and consumer laws;',
              'enter or send information you have no right to use, or that is misleading, abusive or harmful;',
              'send messages to people who have not agreed to hear from the business, or who have asked it to stop;',
              'try to access another business’s information, get around security or permissions, or disrupt the service;',
              'copy, resell or reverse engineer Meroidea, except as the law allows.',
            ]}
          />
        </>
      ),
    },
    {
      id: 'platforms',
      title: 'Facebook, Instagram, WhatsApp and TikTok',
      body: (
        <>
          <p>
            A business that connects a social media account to Meroidea must have the right to do
            so, and must also follow that platform&rsquo;s own terms and policies, including
            Meta&rsquo;s terms for Facebook, Instagram and the WhatsApp Business Platform, the
            WhatsApp Business Messaging Policy (for example, only messaging people who have opted
            in) and TikTok&rsquo;s terms.
          </p>
          <p>
            These platforms decide what can be sent and when, such as reply time limits and approved
            message templates, and they may change or stop their services. Meroidea follows their
            rules and cannot override them. A business&rsquo;s fees to those platforms, such as
            WhatsApp message charges, are between the business and the platform.
          </p>
        </>
      ),
    },
    {
      id: 'ai',
      title: 'MeroAI',
      body: (
        <p>
          MeroAI&rsquo;s drafts and suggestions can be wrong or incomplete. Review them before you
          approve them: nothing is saved or sent until you do, and you are responsible for what you
          approve. Do not rely on MeroAI for legal, tax, financial or medical advice.
        </p>
      ),
    },
    {
      id: 'data',
      title: 'Your business’s information',
      body: (
        <>
          <p>
            Information a business puts into Meroidea belongs to that business. We use it only to
            provide Meroidea to the business, as our{' '}
            <Link href="/privacy" className={link}>
              Privacy Policy
            </Link>{' '}
            explains. The business is responsible for having the right to collect and use it, and
            for answering its own customers&rsquo; and staff&rsquo;s privacy requests; we help it do
            so.
          </p>
          <p>
            Meroidea itself, including its software, design and content, belongs to us. We give each
            business the right to use it under its service agreement.
          </p>
        </>
      ),
    },
    {
      id: 'service',
      title: 'Availability and changes',
      body: (
        <p>
          We work to keep Meroidea available and secure, but it may sometimes be unavailable, for
          example for maintenance or because a provider we rely on has a problem. We may improve or
          change Meroidea over time. We will tell businesses in advance about changes that
          significantly reduce what they can do.
        </p>
      ),
    },
    {
      id: 'suspension',
      title: 'Suspending access',
      body: (
        <p>
          We may suspend a login or a business&rsquo;s access if we reasonably believe it is being
          used in breach of these terms or the law, or to protect Meroidea, its users or the people
          whose information it holds. Where we can, we will tell the business first and give it a
          chance to fix the problem.
        </p>
      ),
    },
    {
      id: 'liability',
      title: 'Our responsibility to you',
      body: (
        <>
          <p>
            Nothing in these terms excludes, restricts or changes any right or remedy you have under
            the Australian Consumer Law or any other law that cannot be excluded.
          </p>
          <p>
            Apart from those rights, and to the extent the law allows, our responsibility to a
            business for Meroidea is as set out in its service agreement, and we are not responsible
            for loss caused by a third-party platform, by information a business or its people
            enter, or by something outside our reasonable control.
          </p>
        </>
      ),
    },
    {
      id: 'changes',
      title: 'Changes to these terms',
      body: (
        <p>
          We may update these terms. We will change the date at the top and tell businesses about
          significant changes before they take effect.
        </p>
      ),
    },
    {
      id: 'law',
      title: 'Governing law',
      body: (
        <p>
          These terms are governed by the law of New South Wales, Australia, and the courts of New
          South Wales have jurisdiction.
        </p>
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
      title="Terms of Use"
      updated={UPDATED}
      intro={
        <p>
          These terms explain the rules for using the Meroidea website and platform. Please read
          them with our{' '}
          <Link href="/privacy" className={link}>
            Privacy Policy
          </Link>
          .
        </p>
      }
      sections={sections}
    />
  );
}
