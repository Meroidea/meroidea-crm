'use client';

import { Pointer, X } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentProps } from 'react';

import { MeroOrb, type MeroOrbState } from '@/components/motion/mero-orb';
import { cn } from '@/lib/utils';

/** Seen once per browser: the launcher introduces itself the first time, then stays quiet. */
const GREETED_KEY = 'meroai-launcher-greeted';
/** Once someone has opened MeroAI they know it can be pressed, so the tapping hint stops. */
const OPENED_KEY = 'meroai-launcher-opened';
const GREETING_DELAY_MS = 2500;
const GREETING_SHOWN_MS = 9000;
/** How far, in pixels, the character's eyes follow the pointer. */
const LOOK = 1.6;
/** How far, in degrees, the character's head turns towards the pointer. */
const TURN = 7;
/** Within this many pixels of the launcher, the character brightens up. */
const NEAR = 170;
/** With nobody at the screen for this long, the character dozes off. */
const SLEEP_AFTER_MS = 30_000;
/** What the character says on hover, in turn, after a greeting for the time of day. */
const LINES = [
  'Need a hand?',
  'Ask me anything.',
  'I can draft that for you.',
  'Stuck? Let’s work it out.',
  'What are we working on?',
];

const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const wasOpened = () => window.localStorage.getItem(OPENED_KEY) !== null;
const noSubscribe = () => () => {};

type Ripple = { id: number; x: number; y: number };

/** A gradient stop in one of the character's colours, all set in `globals.css` from the theme. */
function Stop({ offset, colour }: { offset: number; colour: string }) {
  return <stop offset={offset} style={{ stopColor: `var(--mc-${colour})` }} />;
}

/**
 * The MeroAI character: an original cartoon person drawn in a soft 3D style. They have swept brown
 * hair, big hazel eyes and an open smile, and wear a sky-blue polo. They climb out of the launcher's
 * glass circle, gripping its rim; the circle hides whatever of them is inside it, so they can duck
 * into it and pop back out. Shaded SVG moved by CSS: they breathe, sway and blink, and a 16-second
 * routine runs through it (wave, peekaboo, look around, wink, open their arms in welcome). The
 * launcher below makes them react to the person at the screen.
 */
function MeroCharacter() {
  return (
    <svg viewBox="0 -8 64 66" aria-hidden className="mc">
      <defs>
        <radialGradient id="mc-skin" cx="0.4" cy="0.32" r="0.78">
          <Stop offset={0} colour="skin-hi" />
          <Stop offset={0.55} colour="skin" />
          <Stop offset={1} colour="skin-lo" />
        </radialGradient>
        <radialGradient id="mc-shirt" cx="0.38" cy="0.1" r="1">
          <Stop offset={0} colour="shirt-hi" />
          <Stop offset={0.55} colour="shirt" />
          <Stop offset={1} colour="shirt-lo" />
        </radialGradient>
        <linearGradient id="mc-hair" x1="0" y1="0" x2="0.3" y2="1">
          <Stop offset={0} colour="hair-hi" />
          <Stop offset={0.55} colour="hair" />
          <Stop offset={1} colour="hair-lo" />
        </linearGradient>
        <radialGradient id="mc-iris" cx="0.45" cy="0.4" r="0.6">
          <Stop offset={0} colour="iris-hi" />
          <Stop offset={1} colour="iris" />
        </radialGradient>
      </defs>
      <g className="mc-peek">
        <g className="mc-react">
          <g className="mc-rise">
            <g className="mc-breathe">
              {/* A sky-blue polo, with its collar and placket. */}
              <path
                d="M13 62 V41.8 C13 35.6 20.5 31.6 32 31.6 C43.5 31.6 51 35.6 51 41.8 V62 Z"
                fill="url(#mc-shirt)"
              />
              <rect x="28.8" y="28.4" width="6.4" height="5.6" rx="2.6" fill="url(#mc-skin)" />
              <path
                d="M28.6 31.8 Q32 35 35.4 31.8 L32 36.4 Z"
                fill="var(--mc-skin-lo)"
                opacity="0.55"
              />
              <path
                d="M32 35.2 L26.2 31.6 Q25.4 34 27 36.2 Z M32 35.2 L37.8 31.6 Q38.6 34 37 36.2 Z"
                fill="var(--mc-shirt-hi)"
                stroke="var(--mc-shirt-lo)"
                strokeWidth="0.45"
                strokeLinejoin="round"
              />
              <path d="M32 35.4 V40.4" stroke="var(--mc-shirt-lo)" strokeWidth="0.6" />
              <circle cx="32" cy="37.8" r="0.5" fill="var(--mc-shirt-lo)" />
              <g className="mc-turn">
                <g className="mc-head">
                  <circle cx="19.6" cy="21.2" r="2.7" fill="url(#mc-skin)" />
                  <circle cx="44.4" cy="21.2" r="2.7" fill="url(#mc-skin)" />
                  <path
                    d="M19.4 20 Q18.6 21.4 19.8 22.6 M44.6 20 Q45.4 21.4 44.2 22.6"
                    fill="none"
                    stroke="var(--mc-skin-lo)"
                    strokeWidth="0.6"
                    strokeLinecap="round"
                  />
                  <path
                    d="M19.6 19.4 C19.6 11.6 25 7.4 32 7.4 C39 7.4 44.4 11.6 44.4 19.4 C44.4 27 39.2 32 32 32 C24.8 32 19.6 27 19.6 19.4 Z"
                    fill="url(#mc-skin)"
                  />
                  <g className="mc-cheeks" fill="var(--mc-cheek)">
                    <ellipse cx="24.6" cy="25" rx="2.3" ry="1.3" />
                    <ellipse cx="39.4" cy="25" rx="2.3" ry="1.3" />
                  </g>
                  <ellipse
                    cx="32"
                    cy="23.4"
                    rx="1.6"
                    ry="1.2"
                    fill="var(--mc-skin-lo)"
                    opacity="0.4"
                  />
                  <circle cx="31.5" cy="22.9" r="0.45" fill="var(--mc-light)" opacity="0.7" />
                  <g className="mc-face">
                    <g
                      className="mc-brows"
                      fill="none"
                      stroke="var(--mc-hair)"
                      strokeLinecap="round"
                    >
                      <path
                        className="mc-brow-l"
                        d="M24.2 15.9 Q27.2 13.9 30 15.3"
                        strokeWidth="1.6"
                      />
                      <path
                        className="mc-brow-r"
                        d="M34 15.3 Q36.8 13.9 39.8 15.9"
                        strokeWidth="1.6"
                      />
                    </g>
                    <g className="mc-eyes">
                      <g className="mc-wink">
                        <g className="mc-eye">
                          <ellipse cx="27.3" cy="19.9" rx="2.7" ry="2.9" fill="var(--mc-light)" />
                          <g className="mc-look">
                            <g className="mc-gaze">
                              <circle cx="27.5" cy="20.1" r="1.75" fill="url(#mc-iris)" />
                              <circle cx="27.5" cy="20.1" r="0.85" fill="var(--mc-feature)" />
                              <circle cx="28.1" cy="19.4" r="0.5" fill="var(--mc-light)" />
                            </g>
                          </g>
                          <path
                            d="M24.5 19.2 Q27.3 16.4 30.1 19.2"
                            fill="none"
                            stroke="var(--mc-feature)"
                            strokeWidth="0.6"
                            strokeLinecap="round"
                          />
                        </g>
                      </g>
                      <g className="mc-eye">
                        <ellipse cx="36.7" cy="19.9" rx="2.7" ry="2.9" fill="var(--mc-light)" />
                        <g className="mc-look">
                          <g className="mc-gaze">
                            <circle cx="36.5" cy="20.1" r="1.75" fill="url(#mc-iris)" />
                            <circle cx="36.5" cy="20.1" r="0.85" fill="var(--mc-feature)" />
                            <circle cx="37.1" cy="19.4" r="0.5" fill="var(--mc-light)" />
                          </g>
                        </g>
                        <path
                          d="M33.9 19.2 Q36.7 16.4 39.5 19.2"
                          fill="none"
                          stroke="var(--mc-feature)"
                          strokeWidth="0.6"
                          strokeLinecap="round"
                        />
                      </g>
                    </g>
                    {/* At rest an open smile; a wider grin when happy; pursed while thinking. */}
                    <g className="mc-smile">
                      <path
                        d="M28.6 26 Q32 30.4 35.4 26 Q32 27.2 28.6 26 Z"
                        fill="var(--mc-mouth)"
                      />
                      <path
                        d="M29.4 26.3 Q32 27.3 34.6 26.3 L34.2 27.1 Q32 27.8 29.8 27.1 Z"
                        fill="var(--mc-light)"
                      />
                    </g>
                    <g className="mc-grin">
                      <path
                        d="M27.8 25.5 Q32 32.4 36.2 25.5 Q32 27 27.8 25.5 Z"
                        fill="var(--mc-mouth)"
                      />
                      <path
                        d="M28.8 25.9 Q32 27.1 35.2 25.9 L34.7 27 Q32 27.8 29.3 27 Z"
                        fill="var(--mc-light)"
                      />
                      <path
                        d="M30.2 29.6 Q32 28.4 33.8 29.6 Q32 30.9 30.2 29.6 Z"
                        fill="var(--mc-cheek)"
                      />
                    </g>
                    <path
                      className="mc-hmm"
                      d="M30.3 27.6 Q32.2 26.9 33.8 27.8"
                      fill="none"
                      stroke="var(--mc-mouth)"
                      strokeWidth="1.1"
                      strokeLinecap="round"
                    />
                  </g>
                  {/* Swept brown hair. */}
                  <path
                    d="M19.4 20.6 C18.2 12.8 22.4 6.8 29.8 5.8 C33.4 3.8 39.2 3.6 42.4 6.6 C44 8.2 44.4 10.2 43.8 12 C45.4 14.4 45.6 17.6 44.6 20.8 C43.8 17.4 42.4 15.2 40.6 14 C37.4 14.8 33.4 13.8 30.6 11.8 C28.4 13.8 25 14.6 22.4 14.4 C21 16 20 18.2 19.4 20.6 Z"
                    fill="url(#mc-hair)"
                  />
                  <path
                    d="M24 10 Q28 7.2 33.4 7.4"
                    fill="none"
                    stroke="var(--mc-hair-hi)"
                    strokeWidth="1"
                    strokeLinecap="round"
                    opacity="0.8"
                  />
                </g>
              </g>
              {/* Thinking: three dots rise beside the head. */}
              <g className="mc-thought">
                <circle cx="47.6" cy="13" r="1.3" fill="var(--mc-dot-1)" />
                <circle cx="51.6" cy="8.8" r="1.6" fill="var(--mc-dot-2)" />
                <circle cx="56.2" cy="4.4" r="1.9" fill="var(--mc-dot-3)" />
              </g>
              {/* Dozing: z's drift up from the head. */}
              <g
                className="mc-zzz"
                fill="none"
                stroke="var(--mc-light)"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M45.5 12.5 h2.2 l-2.2 2.6 h2.2" strokeWidth="0.8" />
                <path d="M49 7.6 h2.8 l-2.8 3.2 h2.8" strokeWidth="0.9" />
                <path d="M53 2 h3.4 l-3.4 3.8 h3.4" strokeWidth="1" />
              </g>
            </g>
          </g>
          <g className="mc-hand-l">
            <rect x="18" y="36.4" width="5.2" height="7" rx="2.6" fill="url(#mc-skin)" />
            <rect x="16.4" y="33.8" width="8.4" height="4.6" rx="2.3" fill="url(#mc-shirt)" />
            <ellipse cx="20.6" cy="43.5" rx="3.2" ry="2.5" fill="url(#mc-skin)" />
            <path
              d="M19.4 42.6 v1.5 M21.6 42.6 v1.5"
              stroke="var(--mc-skin-lo)"
              strokeWidth="0.5"
              strokeLinecap="round"
            />
          </g>
          <g className="mc-arm">
            <g className="mc-hand-r">
              <rect x="40.8" y="36.4" width="5.2" height="7" rx="2.6" fill="url(#mc-skin)" />
              <rect x="39.2" y="33.8" width="8.4" height="4.6" rx="2.3" fill="url(#mc-shirt)" />
              <ellipse cx="43.4" cy="43.5" rx="3.2" ry="2.5" fill="url(#mc-skin)" />
              <path
                d="M42.2 42.6 v1.5 M44.4 42.6 v1.5"
                stroke="var(--mc-skin-lo)"
                strokeWidth="0.5"
                strokeLinecap="round"
              />
            </g>
          </g>
          {/* Raised to wave: the arm lifts beside the head, palm open, and swings. */}
          <g className="mc-wave-arm">
            <path
              d="M46 36 Q50.4 31.6 50.8 25.6"
              fill="none"
              stroke="url(#mc-skin)"
              strokeWidth="4.6"
              strokeLinecap="round"
            />
            <ellipse cx="45.6" cy="36" rx="4" ry="3" fill="url(#mc-shirt)" />
            <ellipse cx="51" cy="22.6" rx="2.9" ry="3.3" fill="url(#mc-skin)" />
            <ellipse
              cx="48.5"
              cy="23.9"
              rx="1"
              ry="1.7"
              transform="rotate(-35 48.5 23.9)"
              fill="url(#mc-skin)"
            />
            <path
              d="M50 20.4 v1.6 M52 20.4 v1.6"
              stroke="var(--mc-skin-lo)"
              strokeWidth="0.5"
              strokeLinecap="round"
            />
          </g>
        </g>
      </g>
    </svg>
  );
}

/**
 * MeroAI's launcher (ADR-107): a small glass circle in the brand's colours at the bottom right,
 * holding the MeroAI mark (dots that become Meroidea's ribbons) over its name, with the character climbing out of it. They react to
 * the person at the screen:
 * - they turn their head and eyes towards the mouse, and brighten up as it comes near;
 * - they glance the way the page scrolls;
 * - on hover they wave and say something;
 * - after a while with nobody there they doze off, and they wake with a start.
 * A small pointer taps the launcher until the person has opened MeroAI once. Every motion stops
 * under `prefers-reduced-motion`.
 *
 * While the chat window is open it is the window's close button: the mark turns into a cross and the
 * window's tail points at it (ADR-147).
 *
 * Rendered inside a `Dialog.Trigger asChild`, so the trigger's props land on the button itself.
 */
export function MeroAiLauncher({
  state,
  attention,
  open,
  shortcut,
  className,
  onClick,
  onPointerEnter,
  onPointerLeave,
  ref,
  ...props
}: ComponentProps<'button'> & {
  state: MeroOrbState;
  /** An answer is waiting that the person has not seen. */
  attention: boolean;
  open: boolean;
  shortcut: string;
}) {
  const mac = useSyncExternalStore(noSubscribe, isMac, () => false);
  // On the server, and until the browser says otherwise, assume it was opened: no hint flashes.
  const openedBefore = useSyncExternalStore(noSubscribe, wasOpened, () => true);
  const keys = mac ? `⌘ ${shortcut}` : `Ctrl ${shortcut}`;
  const button = useRef<HTMLButtonElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const [greeting, setGreeting] = useState(false);
  const [openedNow, setOpenedNow] = useState(false);
  const [saying, setSaying] = useState<string | null>(null);
  const [asleep, setAsleep] = useState(false);
  const [waking, setWaking] = useState(false);
  const rippleId = useRef(0);
  const lineIndex = useRef(0);
  const busy = open || attention || state !== 'idle';
  const hint = !openedBefore && !openedNow && !busy && !asleep;

  useEffect(() => {
    if (window.localStorage.getItem(GREETED_KEY)) return;
    // Counted as seen only once it is on screen, so leaving the page first does not use it up.
    const show = window.setTimeout(() => {
      window.localStorage.setItem(GREETED_KEY, '1');
      setGreeting(true);
    }, GREETING_DELAY_MS);
    const hide = window.setTimeout(() => setGreeting(false), GREETING_DELAY_MS + GREETING_SHOWN_MS);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(hide);
    };
  }, []);

  // Following the person: the head and eyes turn towards the mouse anywhere on the page, the
  // character brightens up as it comes near, and glances the way the page scrolls.
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    let settle = 0;
    let look = { x: 0, y: 0, turn: 0 };
    const lastScroll = new WeakMap<Element, number>();
    const apply = (x: number, y: number, turn: number) => {
      const element = button.current;
      if (!element) return;
      element.style.setProperty('--mc-look-x', `${x.toFixed(2)}px`);
      element.style.setProperty('--mc-look-y', `${y.toFixed(2)}px`);
      element.style.setProperty('--mc-turn', `${turn.toFixed(1)}deg`);
    };
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        const element = button.current;
        if (!element) return;
        const box = element.getBoundingClientRect();
        const dx = event.clientX - (box.left + box.width / 2);
        const dy = event.clientY - (box.top + box.height / 2);
        const distance = Math.hypot(dx, dy) || 1;
        const reach = Math.min(1, distance / 240);
        look = {
          x: (dx / distance) * reach * LOOK,
          y: (dy / distance) * reach * LOOK,
          turn: Math.max(-1, Math.min(1, dx / 420)) * TURN,
        };
        if (!settle) apply(look.x, look.y, look.turn);
        dock.current?.toggleAttribute('data-near', distance < NEAR);
      });
    };
    const onScroll = (event: Event) => {
      const target = event.target === document ? document.scrollingElement : event.target;
      if (!(target instanceof Element)) return;
      const previous = lastScroll.get(target) ?? target.scrollTop;
      lastScroll.set(target, target.scrollTop);
      if (target.scrollTop === previous) return;
      apply(0, target.scrollTop > previous ? LOOK : -LOOK, look.turn);
      window.clearTimeout(settle);
      settle = window.setTimeout(() => {
        settle = 0;
        apply(look.x, look.y, look.turn);
      }, 450);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('scroll', onScroll, { capture: true });
      if (frame) window.cancelAnimationFrame(frame);
      window.clearTimeout(settle);
    };
  }, []);

  // Dozing: with nobody moving the mouse, typing, touching or scrolling for a while, the character
  // falls asleep, and the next sign of life wakes them with a start. Never while MeroAI is busy.
  useEffect(() => {
    if (busy) return;
    let last = Date.now();
    let sleeping = false;
    let wake = 0;
    const onActivity = () => {
      last = Date.now();
      if (!sleeping) return;
      sleeping = false;
      setAsleep(false);
      setWaking(true);
      window.clearTimeout(wake);
      wake = window.setTimeout(() => setWaking(false), 1100);
    };
    const check = window.setInterval(() => {
      if (!sleeping && Date.now() - last > SLEEP_AFTER_MS) {
        sleeping = true;
        setAsleep(true);
      }
    }, 2000);
    const events = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    for (const name of events) window.addEventListener(name, onActivity, { passive: true });
    document.addEventListener('scroll', onActivity, { capture: true, passive: true });
    return () => {
      window.clearInterval(check);
      window.clearTimeout(wake);
      for (const name of events) window.removeEventListener(name, onActivity);
      document.removeEventListener('scroll', onActivity, { capture: true });
      setAsleep(false);
      setWaking(false);
    };
  }, [busy]);

  const say = () => {
    const hour = new Date().getHours();
    const daytime = hour < 12 ? 'Good morning!' : hour < 18 ? 'Good afternoon!' : 'Good evening!';
    const lines = [daytime, ...LINES];
    setSaying(lines[lineIndex.current % lines.length] ?? null);
    lineIndex.current += 1;
  };

  return (
    <div
      ref={dock}
      className={cn('meroai-dock print:hidden', className)}
      data-open={open || undefined}
      data-mood={state}
      data-asleep={asleep || undefined}
      data-waking={waking || undefined}
    >
      {greeting && !open && (
        <div role="status" className="meroai-greeting">
          <span aria-hidden className="meroai-typing">
            <span />
            <span />
            <span />
          </span>
          <span className="meroai-greeting-body">
            <span>
              Hi, I’m <strong className="font-semibold">MeroAI</strong>. Ask me anything about your
              work.
            </span>
            <kbd className="meroai-kbd">{keys}</kbd>
          </span>
          <button
            type="button"
            aria-label="Dismiss"
            className="meroai-greeting-close"
            onClick={() => setGreeting(false)}
          >
            <X aria-hidden className="size-3.5" />
          </button>
        </div>
      )}
      <button
        ref={(element) => {
          button.current = element;
          if (typeof ref === 'function') ref(element);
          else if (ref) ref.current = element;
        }}
        type="button"
        aria-label={open ? 'Close MeroAI' : attention ? 'Ask MeroAI, new answer' : 'Ask MeroAI'}
        title={`${open ? 'Close' : 'Ask'} MeroAI (${keys})`}
        aria-keyshortcuts={mac ? `Meta+${shortcut}` : `Control+${shortcut}`}
        className="meroai-launcher"
        data-attention={attention || undefined}
        data-hint={hint || undefined}
        onPointerEnter={(event) => {
          if (event.pointerType === 'mouse' && !greeting && !busy && !open) say();
          onPointerEnter?.(event);
        }}
        onPointerLeave={(event) => {
          setSaying(null);
          onPointerLeave?.(event);
        }}
        onClick={(event) => {
          setGreeting(false);
          setSaying(null);
          if (!openedNow) {
            window.localStorage.setItem(OPENED_KEY, '1');
            setOpenedNow(true);
          }
          const box = event.currentTarget.getBoundingClientRect();
          const id = rippleId.current++;
          // A keyboard press has no position: the ripple starts from the middle.
          const x = event.clientX ? event.clientX - box.left : box.width / 2;
          const y = event.clientY ? event.clientY - box.top : box.height / 2;
          setRipples((current) => [...current, { id, x, y }]);
          window.setTimeout(
            () => setRipples((current) => current.filter((ripple) => ripple.id !== id)),
            700,
          );
          onClick?.(event);
        }}
        {...props}
      >
        <span className="meroai-glass">
          <span aria-hidden className="meroai-glass-shine" />
          <MeroOrb size={21} state={state} />
          <span aria-hidden className="meroai-glass-name">
            MeroAI
          </span>
          <span aria-hidden className="meroai-glass-close">
            <X className="size-6" />
          </span>
          {ripples.map((ripple) => (
            <span
              key={ripple.id}
              aria-hidden
              className="meroai-launcher-ripple"
              style={{ left: ripple.x, top: ripple.y }}
            />
          ))}
        </span>
        <MeroCharacter />
        {saying && !open && (
          <span aria-hidden className="meroai-say">
            {saying}
          </span>
        )}
        {attention && <span aria-hidden className="meroai-launcher-dot" />}
        {hint && (
          <span aria-hidden className="meroai-hint">
            <span className="meroai-hint-tap" />
            <Pointer className="meroai-hint-hand" strokeWidth={1.6} />
          </span>
        )}
      </button>
    </div>
  );
}
