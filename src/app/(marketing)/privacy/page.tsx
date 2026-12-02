import type { Metadata } from 'next';
import Link from 'next/link';

import { LegalContact, operatorName } from '@/components/marketing/legal-contact';
import {
  LegalList,
  LegalPage,
  LegalTable,
  type LegalSection,
} from '@/components/marketing/legal-page';

/*
 * Meroidea's privacy policy (ADR-108). Written against the Privacy Act 1988 (Cth) and its
 * Australian Privacy Principles: APP 1.4 (what a policy must contain), APP 1.7 to 1.9 (automated
 * decisions, from 10 December 2026), APP 8 (overseas disclosure), APP 12 and 13 (access and
 * correction), the Notifiable Data Breaches scheme and the Privacy (Tax File Number) Rule 2015;
 * and against Meta's Platform Terms (section 4), the WhatsApp Business Messaging Policy and
 * TikTok's Developer Terms. A draft for legal review: docs/legal-review.md lists what to check.
 * Every statement here must stay true of the code; change both together.
 */

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description:
    'How Meroidea collects, uses, stores and discloses personal information, and how to access, correct or delete it.',
};

const UPDATED = '2 December 2026';

const link = 'text-primary underline-offset-4 hover:underline';

export default function PrivacyPage() {
  const name = operatorName();
  const sections: LegalSection[] = [
    {
      id: 'scope',
      title: 'Who we are and what this policy covers',
      body: (
        <>
          <p>
            {name} (&ldquo;we&rdquo;, &ldquo;us&rdquo;) runs Meroidea, a customer relationship and
            business management platform that we set up and run for businesses in Australia. This
            policy explains how we handle personal information under the Privacy Act 1988 (Cth) and
            the Australian Privacy Principles.
          </p>
          <p>We handle personal information in two different ways:</p>
          <LegalList
            items={[
              <>
                <strong>As ourselves.</strong> Information about people who visit our website or
                contact us, the businesses we serve and their representatives, and the people who
                sign in to Meroidea. We decide how this information is used.
              </>,
              <>
                <strong>On behalf of the businesses that use Meroidea.</strong> Each business stores
                information about its own customers, contacts, staff and job applicants in its own
                workspace, and connects its own social media and email accounts. That business
                decides what it collects and why, and its own privacy policy applies to it. We hold
                and process that information only to provide Meroidea to the business, following its
                instructions, and we never use it for our own purposes.
              </>,
            ]}
          />
          <p>
            If you are a customer, employee or applicant of a business that uses Meroidea, please
            contact that business first about your information. We will help them respond, and if
            you contact us instead we will pass your request on to them.
          </p>
        </>
      ),
    },
    {
      id: 'collect',
      title: 'The personal information we collect and hold',
      body: (
        <>
          <p>
            <strong>When you contact us</strong> through our website: your name, email address, and,
            if you give them, your phone number, business name, type of business, team size and your
            message.
          </p>
          <p>
            <strong>When we set up a business</strong>: the business&rsquo;s name, legal name, ABN,
            location and primary contact, and the name and email address of its first administrator.
            When the administrator accepts our service agreement, we record when it was accepted,
            from which internet (IP) address and with which browser.
          </p>
          <p>
            <strong>When you have a Meroidea login</strong>: your name, email address, the business
            you belong to, your role and permissions, and records of what you do in Meroidea (for
            example, who changed a record and when) so the business can see its history and we can
            keep the service secure.
          </p>
          <p>
            <strong>Information businesses store in Meroidea</strong> (held on their behalf). This
            depends on the features a business uses, and can include:
          </p>
          <LegalList
            items={[
              'customers and contacts: names, contact details, dates of birth, notes, opportunities, tasks and the documents a business keeps about them (which can include identity documents such as passports);',
              'staff: employment details, rosters, timesheets, leave, pay, payslips, superannuation, and, in encrypted form, tax file numbers and bank and superannuation account numbers. When staff clock in, Meroidea stores only how far they were from the workplace, never their location;',
              'job applicants: application details and résumés;',
              'electronic signatures: the signer’s name, email address, signature, and the time, internet (IP) address and browser of signing;',
              'helpdesk tickets, customer reviews, live chat conversations on the business’s website, and which help articles a known customer opened from a link the business sent.',
            ]}
          />
          <p>
            <strong>Social media and messaging.</strong> When a business connects its Facebook Page,
            Instagram professional account, TikTok business account or WhatsApp number to Meroidea,
            we receive and store, for that business:
          </p>
          <LegalList
            items={[
              'the account’s name and identifier on the platform, and an access token, kept encrypted, that lets Meroidea receive and send messages for it;',
              'messages that customers send to the business, and the business’s replies, with photos, videos, voice notes and files, and whether a reply was delivered and read;',
              'the customer’s name, username and profile picture on that platform, and for WhatsApp their phone number;',
              'for a WhatsApp number that stays in use in the WhatsApp Business app, the chats of the past 180 days, if the business chooses to connect it that way.',
            ]}
          />
          <p>
            <strong>Email.</strong> When a business uses Meroidea&rsquo;s email inbox, we receive
            and store the emails sent to its inbox addresses, their attachments, and whether the
            sender&rsquo;s address passed email authentication checks.
          </p>
          <p>
            <strong>Cookies.</strong> Meroidea uses only the cookies it needs to work: to keep you
            signed in, to remember which workspace you are using, and to protect sign-in and
            electronic signing steps. A business&rsquo;s live chat window remembers your
            conversation in your browser so you can come back to it. We do not use advertising or
            analytics cookies, and we do not track you across other websites.
          </p>
          <p>
            <strong>Sensitive information.</strong> We do not ask for sensitive information (such as
            health information) for our own purposes. A business may store some in its workspace,
            for example the reason for a staff member&rsquo;s leave; it is responsible for having
            the consent the law requires.
          </p>
          <p>
            You can contact us without giving your real name. We cannot set up a business or a login
            without identifying the people involved.
          </p>
        </>
      ),
    },
    {
      id: 'how',
      title: 'How we collect it',
      body: (
        <LegalList
          items={[
            'from you, when you contact us, sign in or use Meroidea;',
            'from the business you work for or deal with, when its people enter or upload information;',
            'from Meta (Facebook, Instagram and WhatsApp), TikTok and our email provider, when a business has connected an account and a message arrives;',
            'automatically, through the cookies and records described above.',
          ]}
        />
      ),
    },
    {
      id: 'use',
      title: 'Why we collect, use and disclose it',
      body: (
        <>
          <p>We use personal information to:</p>
          <LegalList
            items={[
              'provide, run and support Meroidea for the businesses that use it, including delivering their messages and emails;',
              'reply to enquiries, set up businesses and manage our service agreements;',
              'keep Meroidea secure, prevent misuse and investigate problems;',
              'send service messages, such as sign-in links and notices about your account;',
              'meet our legal obligations.',
            ]}
          />
          <p>We do not:</p>
          <LegalList
            items={[
              'sell, rent or trade personal information;',
              'use it for advertising, or send marketing without consent;',
              'use information from Facebook, Instagram, WhatsApp or TikTok for anything other than showing and answering the business’s messages: never to build profiles of people, to decide their eligibility for anything, or to share with data brokers;',
              'use customers’ messages or a business’s information to train artificial intelligence models.',
            ]}
          />
        </>
      ),
    },
    {
      id: 'ai',
      title: 'Artificial intelligence and automated decisions',
      body: (
        <>
          <p>
            Meroidea includes an optional assistant, MeroAI, which a business can switch on. When a
            person asks it to, it sends the text needed for that request (for example, an email
            thread to summarise or a roster to plan) to Google&rsquo;s Gemini service, which returns
            a draft or suggestion. We use Google&rsquo;s paid service, under which Google does not
            use the requests or answers to improve its products; Google keeps them for a limited
            period only to detect misuse, and may process them outside Australia.
          </p>
          <p>
            MeroAI only prepares drafts. Nothing it suggests is saved, sent or acted on until a
            person reviews and approves it.
          </p>
          <p>
            We do not use computer programs to make decisions about individuals that could
            significantly affect their rights or interests, and none of our own decisions about you
            are made automatically. Some Meroidea features help a business with its own decisions,
            for example working out pay from award rates, routing new enquiries to a salesperson, or
            suggesting a roster. In each case a person at the business makes the decision, and the
            business is responsible for telling its customers and staff about how it makes
            decisions.
          </p>
        </>
      ),
    },
    {
      id: 'disclose',
      title: 'Who we share it with',
      body: (
        <>
          <p>
            We share personal information only with the service providers who help us run Meroidea,
            under contracts that limit what they can do with it, and only as much as each needs:
          </p>
          <LegalTable
            head={['Provider', 'What they do', 'Where']}
            rows={[
              [
                'Supabase',
                'Database, file storage and sign-in. All workspace data and files are stored here.',
                'Sydney, Australia',
              ],
              [
                'Vercel',
                'Runs the Meroidea website and application.',
                'Application runs in Sydney, Australia; Vercel is a United States company',
              ],
              [
                'Resend',
                'Sends emails (such as sign-in links and replies) and receives emails for business inboxes.',
                'United States',
              ],
              [
                'Google (Gemini)',
                'Prepares MeroAI drafts, only when a person asks.',
                'United States and other countries where Google operates',
              ],
              [
                'Meta (Facebook, Instagram, WhatsApp)',
                'Delivers messages between a business and its customers, for businesses that connect these accounts.',
                'United States, Ireland and other countries where Meta operates',
              ],
              [
                'TikTok',
                'Delivers messages between a business and its customers, for businesses that connect TikTok.',
                'Singapore, the United States and other countries where TikTok operates',
              ],
            ]}
          />
          <p>We may also disclose personal information:</p>
          <LegalList
            items={[
              'to the business the information belongs to, and to the people that business gives access to;',
              'to our platform administrators, who can enter a business’s workspace to help it only through access that is recorded and visible to that business;',
              'to our professional advisers, under a duty of confidentiality;',
              'when the law requires or allows it, for example to a court, regulator or law enforcement agency;',
              'to a buyer of our business, who would have to handle it as this policy says.',
            ]}
          />
        </>
      ),
    },
    {
      id: 'overseas',
      title: 'Overseas disclosure',
      body: (
        <>
          <p>
            Meroidea stores its data in Australia. Some of the providers above are based overseas or
            process information overseas, so personal information may be disclosed to recipients in
            the United States, Ireland, Singapore and other countries where those providers operate.
            Messages a business sends or receives through Facebook, Instagram, WhatsApp or TikTok
            pass through those platforms, which are themselves overseas.
          </p>
          <p>
            We choose providers that protect information to a high standard, and we take reasonable
            steps under our contracts to ensure they handle it in line with the Australian Privacy
            Principles.
          </p>
        </>
      ),
    },
    {
      id: 'security',
      title: 'How we store and protect it',
      body: (
        <>
          <LegalList
            items={[
              'Each business’s information is kept separate, and the database itself refuses any request for another business’s records.',
              'People see only what their role and permissions allow, and changes are recorded.',
              'Tax file numbers, bank and superannuation account numbers, and the access tokens for connected accounts are encrypted before they are stored; revealing a tax file number is recorded.',
              'Files are kept in private storage and opened only through short-lived links after a permission check.',
              'Information travels encrypted (HTTPS).',
            ]}
          />
          <p>
            If a data breach is likely to result in serious harm to anyone, we will notify the
            people affected and the Office of the Australian Information Commissioner, as the
            Notifiable Data Breaches scheme requires, and work with the business concerned.
          </p>
        </>
      ),
    },
    {
      id: 'tfn',
      title: 'Tax file numbers',
      body: (
        <p>
          Businesses that run payroll in Meroidea can store their employees&rsquo; tax file numbers.
          We handle them as the Privacy (Tax File Number) Rule 2015 requires: they are used only for
          the tax and superannuation purposes the employer needs them for, kept encrypted, shown
          only to people with the specific permission to see them, and deleted with the
          business&rsquo;s other records when they are no longer needed.
        </p>
      ),
    },
    {
      id: 'retention',
      title: 'How long we keep it',
      body: (
        <>
          <LegalList
            items={[
              'Information a business stores is kept while the business uses Meroidea, until the business deletes it. When a business stops using Meroidea, we delete its workspace and everything in it, after giving the business the chance to export what it needs to keep by law.',
              'When a business disconnects a social media account, its access token is deleted straight away and no new messages arrive. The conversations already received stay until the business deletes them, which it can do at any time.',
              'Emails a business deletes stay in its Bin for 30 days, then are deleted for good.',
              'Enquiries sent through our website are kept while we need them to reply and follow up.',
              'Some records must be kept for set periods by law, such as tax and employment records; the business that keeps them decides how long, within the law.',
            ]}
          />
          <p>
            Deleted information may remain for a short time in backups kept by our database
            provider, until those backups are overwritten.
          </p>
        </>
      ),
    },
    {
      id: 'access',
      title: 'Accessing, correcting and deleting your information',
      body: (
        <>
          <p>
            You can ask us for access to the personal information we hold about you, ask us to
            correct it, or ask us to delete it. Contact us using the details below. We will confirm
            who you are before acting, reply within a reasonable time (usually within 30 days), and
            not charge you for making a request or for a correction.
          </p>
          <p>
            If the information is held for a business that uses Meroidea, that business decides how
            to respond, and we will pass your request on and help it. If we refuse a request, we
            will tell you why and how to complain.
          </p>
          <p>
            For the social media accounts and messages that pass through Meroidea, see{' '}
            <Link href="/data-deletion" className={link}>
              how to delete your data
            </Link>
            .
          </p>
        </>
      ),
    },
    {
      id: 'complaints',
      title: 'Complaints',
      body: (
        <>
          <p>
            If you think we have mishandled your personal information, please contact us first. We
            will acknowledge your complaint, look into it, and give you our answer in writing,
            usually within 30 days.
          </p>
          <p>
            If you are not satisfied with our answer, you can complain to the Office of the
            Australian Information Commissioner (OAIC) at{' '}
            <a href="https://www.oaic.gov.au" className={link} rel="noopener noreferrer">
              www.oaic.gov.au
            </a>{' '}
            or on 1300 363 992.
          </p>
        </>
      ),
    },
    {
      id: 'children',
      title: 'Children',
      body: (
        <p>
          Meroidea is a tool for businesses and is not directed at children. Businesses may hold
          information about young people, such as young employees or customers, and are responsible
          for handling it lawfully.
        </p>
      ),
    },
    {
      id: 'changes',
      title: 'Changes to this policy',
      body: (
        <p>
          We will update this policy when our practices change, and change the date at the top. We
          will tell the businesses that use Meroidea about any significant change before it takes
          effect.
        </p>
      ),
    },
    {
      id: 'contact',
      title: 'Contact us',
      body: (
        <>
          <p>
            For privacy questions, requests and complaints, or to ask for this policy in another
            form:
          </p>
          <LegalContact />
        </>
      ),
    },
  ];

  return (
    <LegalPage
      title="Privacy Policy"
      updated={UPDATED}
      intro={
        <p>
          Meroidea helps businesses keep track of their customers, staff and work, and answer their
          customers&rsquo; messages in one place. This policy explains what personal information we
          handle, why, and the choices you have.
        </p>
      }
      summary={
        <>
          <p>
            We store Meroidea&rsquo;s data in Sydney, Australia. Information a business puts into
            Meroidea belongs to that business: we hold it for them and use it only to provide the
            service.
          </p>
          <p>
            We never sell personal information, never use it for advertising, and never use
            customers&rsquo; messages to train AI. Messages from Facebook, Instagram, WhatsApp and
            TikTok are used only to show and answer them.
          </p>
          <p>
            You can ask for access, correction or deletion at any time, free of charge. See{' '}
            <a href="#access" className={link}>
              your choices
            </a>{' '}
            and{' '}
            <Link href="/data-deletion" className={link}>
              how to delete your data
            </Link>
            .
          </p>
        </>
      }
      sections={sections}
    />
  );
}
