import { Layers, LockKeyhole, MapPin } from 'lucide-react';

import { LogoCloud } from '@/components/marketing/logo-cloud';
import { Reveal } from '@/components/motion/reveal';

const PRINCIPLES = [
  {
    icon: Layers,
    title: 'You can change it yourself',
    body: 'A manager can rename stages, add fields and set staff roles in Settings, without paying a developer.',
  },
  {
    icon: LockKeyhole,
    title: 'You control who sees what',
    body: 'Give each person access to their own records, their team’s, or everyone’s. Important changes are logged with who made them.',
  },
  {
    icon: MapPin,
    title: 'Stored in Sydney',
    body: 'Our database and uploaded files are kept in an Australian data centre.',
  },
];

export function AboutSection() {
  return (
    <section id="about" className="mx-auto w-full max-w-6xl px-4 pb-24 sm:px-8 sm:pb-32">
      <div className="grid gap-12 lg:grid-cols-[0.95fr_1fr] lg:gap-16">
        <Reveal>
          <p className="text-xs font-semibold tracking-[0.18em] text-muted-foreground uppercase">
            About us
          </p>
          <h2 className="mt-3 text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
            We built Meroidea for our own business first
          </h2>
          <div className="mt-5 space-y-4 text-muted-foreground">
            <p>
              We run a consulting business in Sydney. We needed to see which clients were waiting
              for a call, which deals had stopped moving and what each person was working on.
            </p>
            <p>
              We now offer it to other businesses, such as restaurants, shops and consultancies. A
              cafe can use rosters and supplier orders, while a consultancy tracks clients and
              documents.
            </p>
          </div>
        </Reveal>

        <div className="flex flex-col gap-6">
          {PRINCIPLES.map(({ icon: Icon, title, body }, index) => (
            <Reveal
              key={title}
              delay={120 + index * 110}
              className="flex gap-4 border-b pb-6 last:border-b-0 last:pb-0"
            >
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent text-primary">
                <Icon aria-hidden className="size-5" />
              </span>
              <div>
                <h3 className="font-medium">{title}</h3>
                <p className="mt-1.5 text-sm text-muted-foreground">{body}</p>
              </div>
            </Reveal>
          ))}
        </div>
      </div>

      <LogoCloud />
    </section>
  );
}
