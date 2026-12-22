import type { Metadata } from 'next';
import Link from 'next/link';

import { LegalPage, LegalSection } from '@/components/marketing/legal-page';

export const metadata: Metadata = {
  title: 'Terms of use',
  description: 'The terms for using the Meroidea website and signing in to a workspace.',
};

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of use"
      updated="22 December 2026"
      intro="These terms apply when you use the Meroidea website or sign in to a business’s workspace. By using either, you agree to them."
    >
      <LegalSection title="Customer agreements">
        <p>
          Each business that uses Meroidea accepts a separate service agreement before its workspace
          opens. That agreement covers its services and fees. If it says something different from
          these terms, the service agreement applies.
        </p>
      </LegalSection>

      <LegalSection title="Your account">
        <p>
          Accounts are for one person each. Keep your password to yourself, and tell your
          business&rsquo;s administrator straight away if you think someone else has used your
          account. The business you work for decides what you can see and can remove your access.
        </p>
      </LegalSection>

      <LegalSection title="Acceptable use">
        <p>When you use the website or the system, you must not:</p>
        <ul>
          <li>break the law or infringe someone else&rsquo;s rights;</li>
          <li>try to reach another business&rsquo;s records or get around access limits;</li>
          <li>upload malware or send spam;</li>
          <li>disrupt the service or overload it on purpose;</li>
          <li>record personal information you have no right to hold.</li>
        </ul>
        <p>We may suspend an account that does any of these.</p>
      </LegalSection>

      <LegalSection title="Who owns what">
        <p>
          Businesses own the records and files they put into Meroidea. Meroidea owns the software,
          its design and its name.
        </p>
      </LegalSection>

      <LegalSection title="Information on this website">
        <p>
          The website describes Meroidea in general terms. The names and figures in product pictures
          are made up. Reports and calculations in the system, including pay and tax figures, are
          tools for your records and are not legal, tax or financial advice.
        </p>
      </LegalSection>

      <LegalSection title="Our responsibility">
        <p>
          We work to keep Meroidea available and accurate, but we cannot promise it will never be
          interrupted or contain an error. Nothing in these terms limits rights you have under the
          Australian Consumer Law or any other law that cannot be excluded.
        </p>
      </LegalSection>

      <LegalSection title="Privacy, changes and governing law">
        <p>
          Our <Link href="/privacy">privacy policy</Link> explains how we handle personal
          information. If we change these terms, we will publish the new version here and update the
          date at the top. The laws of New South Wales, Australia apply to these terms.
        </p>
        <p>
          If you have a question, use our <Link href="/#contact">contact form</Link>.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
