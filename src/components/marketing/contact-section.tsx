import { CalendarCheck, ListChecks, MessagesSquare } from 'lucide-react';

import { Reveal } from '@/components/motion/reveal';
import { ContactForm } from '@/modules/enquiries/components/contact-form';

const STEPS = [
  {
    icon: MessagesSquare,
    title: 'Tell us about your business',
    body: 'Say what you do, what you use now and what you want to fix.',
  },
  {
    icon: CalendarCheck,
    title: 'We call you',
    body: 'We ask about your team and go through the features that would help.',
  },
  {
    icon: ListChecks,
    title: 'We set up your workspace',
    body: 'You receive an email with the service agreement and a link to sign in.',
  },
];

/**
 * Businesses are onboarded by the Meroidea team after a conversation (ADR-029), so the site asks
 * people to get in touch rather than sign up or pick a plan.
 */
export function ContactSection() {
  return (
    <section
      id="contact"
      aria-labelledby="contact-heading"
      className="mx-auto w-full max-w-6xl scroll-mt-24 px-4 pb-24 sm:px-8 sm:pb-32"
    >
      <div className="rounded-3xl border bg-card shadow-sm">
        <div className="grid gap-10 p-6 sm:p-10 lg:grid-cols-[1fr_1.15fr] lg:gap-14 lg:p-14">
          <Reveal>
            <p className="text-xs font-semibold tracking-[0.18em] text-muted-foreground uppercase">
              Contact
            </p>
            <h2
              id="contact-heading"
              className="mt-3 text-3xl font-semibold tracking-tight text-balance text-primary sm:text-4xl"
            >
              Ask us about Meroidea
            </h2>
            <p className="mt-4 max-w-md text-muted-foreground">
              Tell us about your business and we&rsquo;ll reply by email.
            </p>

            <ol className="mt-8 flex flex-col gap-5">
              {STEPS.map((step, index) => (
                <li key={step.title} className="flex gap-4">
                  <span className="relative flex size-10 shrink-0 items-center justify-center rounded-xl bg-logo-orange/10 text-logo-orange">
                    <step.icon aria-hidden className="size-5" />
                    <span className="absolute -top-1.5 -right-1.5 flex size-5 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground">
                      {index + 1}
                    </span>
                  </span>
                  <span>
                    <span className="block font-medium">{step.title}</span>
                    <span className="block text-sm text-muted-foreground">{step.body}</span>
                  </span>
                </li>
              ))}
            </ol>
          </Reveal>

          <Reveal delay={120}>
            <div className="rounded-2xl border bg-background p-5 sm:p-7">
              <ContactForm />
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
