import { Rouge_Script } from 'next/font/google';

import { AboutSection } from '@/components/marketing/about-section';
import { ContactSection } from '@/components/marketing/contact-section';
import { FeatureRow } from '@/components/marketing/feature-row';
import { HowItWorks } from '@/components/marketing/how-it-works';
import { HeroCta } from '@/components/marketing/hero-cta';
import { LogoCloud } from '@/components/marketing/logo-cloud';
import { WorkspacePreview } from '@/components/marketing/workspace-preview';
import { Reveal } from '@/components/motion/reveal';
import { WavyBackground } from '@/components/motion/wavy-background';

// Loaded on this page only, for two words of the headline (ADR-126). The font has one weight, so a
// thin outline in the same colour makes it bold.
const rougeScript = Rouge_Script({ weight: '400', subsets: ['latin'] });

export default function HomePage() {
  return (
    <main className="overflow-x-clip">
      <section className="mx-auto w-full max-w-6xl px-4 pt-[max(3rem,calc((100svh-44rem)*0.5))] text-center sm:px-8 sm:pt-8">
        {/* Full-bleed: the waves run edge to edge behind the whole hero, text and calls to action,
            while the content keeps the column width. */}
        <WavyBackground
          containerClassName="left-1/2 w-screen -translate-x-1/2"
          className="mx-auto max-w-6xl px-4 pt-8 pb-4 sm:px-8 sm:pt-10 sm:pb-6"
        >
          <Reveal>
            <h1 className="mx-auto max-w-4xl text-4xl leading-[1.08] font-semibold tracking-[-0.035em] text-primary max-[359px]:text-3xl sm:text-6xl sm:leading-[1.1]">
              One workspace to
              <br />
              run{' '}
              <span
                className={`${rougeScript.className} ml-[0.08em] text-[1.65em] leading-[0.8] tracking-normal whitespace-nowrap text-logo-orange [-webkit-text-stroke:0.025em_currentColor]`}
              >
                your business
              </span>
            </h1>
            <p className="mx-auto mt-6 max-w-xl text-lg text-muted-foreground">
              Keep your customers, sales, staff rosters, stock and invoices in the same system. We
              switch on the parts your business needs and leave out the rest.
            </p>
          </Reveal>
          <Reveal delay={140} className="mt-8">
            <HeroCta />
          </Reveal>
        </WavyBackground>
      </section>

      <WorkspacePreview />
      <AboutSection />
      <LogoCloud />
      <HowItWorks />
      <FeatureRow />
      <ContactSection />
    </main>
  );
}
