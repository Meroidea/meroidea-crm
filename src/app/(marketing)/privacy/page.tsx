import type { Metadata } from 'next';
import Link from 'next/link';

import { LegalPage, LegalSection } from '@/components/marketing/legal-page';

export const metadata: Metadata = {
  title: 'Privacy policy',
  description: 'What personal information Meroidea collects, why, and how to ask about yours.',
};

/*
 * Describes what the code does today. Change it in the same change as anything it mentions: the
 * contact form, cookies, or a service that receives personal information (docs/architecture.md §15).
 */
export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      updated="27 December 2026"
      intro="This policy covers the Meroidea website and the Meroidea system that businesses sign in to. It says what personal information we handle, why we have it, and how to ask us about yours."
    >
      <LegalSection title="When you visit our website">
        <p>
          We count visits to this website to see which pages are read and where visitors come from.
          For each page we keep the time, the page, the site or link that led to it, the kind of
          device and the country. We don&rsquo;t keep your network address or anything else that
          identifies you or links one visit to another, and we store nothing on your device for
          this. We delete these counts after about 25 months.
        </p>
        <p>
          We don&rsquo;t count people who are signed in. To stop false counts, we limit how many
          come from the same network address, using a scrambled version of it that we delete after
          about a day.
        </p>
      </LegalSection>

      <LegalSection title="When you contact us">
        <p>
          Our contact form asks for your name, business name, work email and message. Your phone
          number, type of business and team size are optional. We store what you send and email it
          to the people at Meroidea who answer enquiries. We use it to reply to you and to set up
          your account if you become a customer. With your message we also keep which site or link
          brought you to us.
        </p>
        <p>
          To stop spam, we count how many messages come from the same network address. We keep a
          scrambled version of the address for this, not the address itself.
        </p>
      </LegalSection>

      <LegalSection title="When a business uses Meroidea">
        <p>
          Businesses use Meroidea to keep records about their own customers, suppliers and staff.
          The business decides what to record and who on its team can see it. We store and process
          those records for the business.
        </p>
        <p>
          If a business that uses Meroidea holds information about you, contact that business first.
          It can correct, export or erase your record. We help it do so when it asks us.
        </p>
        <p>
          For people who sign in, we also keep account details such as name and email address, and a
          log of important actions, so the business can see who changed what. We count the actions
          in that log for each business, without names or details, to see which businesses may need
          our help.
        </p>
        <p>
          We ask people who sign in for their date of birth once, to check they are old enough.
          Nobody under 16 can use Meroidea, and a business can have a higher minimum age. If someone
          is too young, we can see that, so a mistake can be put right.
        </p>
      </LegalSection>

      <LegalSection title="Cookies">
        <p>
          We use cookies to keep you signed in, to remember which business you opened, and to
          remember small display choices such as whether the menu is open. We do not use advertising
          or analytics cookies.
        </p>
      </LegalSection>

      <LegalSection title="Where information is stored and who receives it">
        <p>
          Our database and uploaded files are stored in Sydney, Australia. We use these kinds of
          companies to run the service:
        </p>
        <ul>
          <li>Supabase provides the database, file storage and sign-in.</li>
          <li>Vercel hosts the website and the system.</li>
          <li>Resend delivers the emails we send.</li>
          <li>
            Google processes the text and files sent to MeroAI, our AI assistant, in businesses that
            have it switched on.
          </li>
          <li>
            Meta, TikTok, Google and email providers exchange messages with a business that connects
            its own accounts to Meroidea.
          </li>
        </ul>
        <p>
          Some of these companies may handle information outside Australia, including in the United
          States. We do not sell personal information.
        </p>
      </LegalSection>

      <LegalSection title="How we protect it">
        <p>
          Each business&rsquo;s records are kept separate from every other business&rsquo;s. Staff
          see only what their role allows. Connections to Meroidea are encrypted. No system is
          completely secure, so if a data breach is likely to cause you serious harm, we will act on
          it and tell the people affected as Australian law requires.
        </p>
      </LegalSection>

      <LegalSection title="How long we keep it">
        <p>
          We keep enquiries while we are talking with you and for as long as we need a record of
          them. We keep a business&rsquo;s records while it is a customer, and after that only as
          its agreement or the law requires.
        </p>
      </LegalSection>

      <LegalSection title="Questions, corrections and complaints">
        <p>
          You can ask for a copy of the information we hold about you, ask us to correct it, or make
          a complaint through our <Link href="/#contact">contact form</Link>. We may need to confirm
          who you are first.
        </p>
        <p>
          If you are not satisfied with our answer, you can complain to the{' '}
          <a href="https://www.oaic.gov.au">Office of the Australian Information Commissioner</a>.
        </p>
      </LegalSection>

      <LegalSection title="Changes to this policy">
        <p>
          When we change this policy we will publish the new version here and update the date at the
          top.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
