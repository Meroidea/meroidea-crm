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

const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const wasOpened = () => window.localStorage.getItem(OPENED_KEY) !== null;
const noSubscribe = () => () => {};

type Ripple = { id: number; x: number; y: number };

/** A gradient stop in one of the character's colours, all set in `globals.css` from the theme. */
function Stop({ offset, colour }: { offset: number; colour: string }) {
  return <stop offset={offset} style={{ stopColor: `var(--mc-${colour})` }} />;
}

/**
 * The MeroAI character: a cartoon person in the brand's indigo hoodie, resting their arms on a
 * ledge. Shaded SVG moved by CSS. They breathe, sway, blink, and follow the pointer with their
 * eyes. A 16-second routine runs through it: they wave, look around, wink and drum their fingers.
 * On hover they peek up, grin and wave. While MeroAI works they tilt their head, think and drum.
 * When an answer is waiting they hop.
 */
function MeroCharacter() {
  return (
    <svg viewBox="0 0 64 50" aria-hidden className="mc">
      <defs>
        <radialGradient id="mc-skin" cx="0.38" cy="0.32" r="0.75">
          <Stop offset={0} colour="skin-hi" />
          <Stop offset={0.55} colour="skin" />
          <Stop offset={1} colour="skin-lo" />
        </radialGradient>
        <radialGradient id="mc-suit" cx="0.35" cy="0.12" r="1">
          <Stop offset={0} colour="suit-hi" />
          <Stop offset={0.55} colour="suit" />
          <Stop offset={1} colour="suit-lo" />
        </radialGradient>
        <linearGradient id="mc-hair" x1="0" y1="0" x2="0" y2="1">
          <Stop offset={0} colour="hair-hi" />
          <Stop offset={0.7} colour="hair" />
        </linearGradient>
        <linearGradient id="mc-ledge" x1="0" y1="0" x2="0" y2="1">
          <Stop offset={0} colour="ledge-hi" />
          <Stop offset={0.45} colour="ledge" />
          <Stop offset={1} colour="ledge-lo" />
        </linearGradient>
      </defs>
      <g className="mc-react">
        <g className="mc-rise">
          <g className="mc-breathe">
            {/* A hoodie in the brand's indigo, with sky-blue drawstrings. */}
            <path
              d="M13.5 44.6 V41.5 C13.5 35.2 21 31.4 32 31.4 C43 31.4 50.5 35.2 50.5 41.5 V44.6 Z"
              fill="url(#mc-suit)"
            />
            <path
              d="M27.2 31.8 Q32 35.4 36.8 31.8"
              fill="none"
              stroke="var(--mc-suit-lo)"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            <path
              d="M29.4 34 L29 38.6 M34.6 34 L35 38.6"
              stroke="var(--mc-trim)"
              strokeWidth="0.9"
              strokeLinecap="round"
            />
            <circle cx="29" cy="39.2" r="0.85" fill="var(--mc-trim)" />
            <circle cx="35" cy="39.2" r="0.85" fill="var(--mc-trim)" />
            <g className="mc-head">
              <circle cx="19.9" cy="20.6" r="2.5" fill="url(#mc-skin)" />
              <circle cx="44.1" cy="20.6" r="2.5" fill="url(#mc-skin)" />
              <ellipse cx="32" cy="19.2" rx="12.1" ry="12.5" fill="url(#mc-skin)" />
              <g className="mc-cheeks" fill="var(--mc-cheek)">
                <ellipse cx="25" cy="24.5" rx="2.3" ry="1.4" />
                <ellipse cx="39" cy="24.5" rx="2.3" ry="1.4" />
              </g>
              <path
                d="M31.5 22.3 Q32.9 23.5 31.6 24.3"
                fill="none"
                stroke="var(--mc-skin-lo)"
                strokeWidth="0.9"
                strokeLinecap="round"
              />
              <g className="mc-face">
                <g
                  className="mc-brows"
                  fill="none"
                  stroke="var(--mc-hair)"
                  strokeWidth="1.15"
                  strokeLinecap="round"
                >
                  <path className="mc-brow-l" d="M24.8 16 Q27.2 14.6 29.6 15.6" />
                  <path className="mc-brow-r" d="M34.4 15.6 Q36.8 14.6 39.2 16" />
                </g>
                <g className="mc-eyes">
                  <g className="mc-wink">
                    <g className="mc-eye">
                      <g className="mc-gaze">
                        <ellipse cx="27.3" cy="20" rx="1.55" ry="2.05" fill="var(--mc-feature)" />
                        <circle cx="27.8" cy="19.2" r="0.55" fill="var(--mc-light)" />
                      </g>
                    </g>
                  </g>
                  <g className="mc-eye">
                    <g className="mc-gaze">
                      <ellipse cx="36.7" cy="20" rx="1.55" ry="2.05" fill="var(--mc-feature)" />
                      <circle cx="37.2" cy="19.2" r="0.55" fill="var(--mc-light)" />
                    </g>
                  </g>
                </g>
                <path
                  className="mc-smile"
                  d="M28.9 26.3 Q32 28.9 35.1 26.3"
                  fill="none"
                  stroke="var(--mc-feature)"
                  strokeWidth="1.2"
                  strokeLinecap="round"
                />
                <g className="mc-grin">
                  <path
                    d="M28.3 25.9 Q32 31.4 35.7 25.9 Z"
                    fill="var(--mc-mouth)"
                    stroke="var(--mc-mouth)"
                    strokeWidth="0.7"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M30.2 28.8 Q32 27.7 33.8 28.8 Q32 30.2 30.2 28.8 Z"
                    fill="var(--mc-cheek)"
                  />
                </g>
                <path
                  className="mc-hmm"
                  d="M30.2 27.3 Q32.2 26.5 34 27.5"
                  fill="none"
                  stroke="var(--mc-feature)"
                  strokeWidth="1.1"
                  strokeLinecap="round"
                />
              </g>
              {/* Side-swept hair, with a curl on top that springs as they move. */}
              <path
                d="M19.4 19.8 C18.6 10.8 24.4 5.6 32.4 5.6 C40.8 5.6 46 11.2 44.8 20 C43.6 15.8 41 13 37.2 12.1 C34.8 14.8 30 16.2 25.4 15 C23 16 20.8 17.8 19.4 19.8 Z"
                fill="url(#mc-hair)"
              />
              <path
                d="M25.6 9 Q29.6 6.9 34.4 7.6"
                fill="none"
                stroke="var(--mc-hair-shine)"
                strokeWidth="1"
                strokeLinecap="round"
                opacity="0.6"
              />
              <path
                className="mc-curl"
                d="M32.6 6 C31.4 3 33.6 1.1 36 2.1"
                fill="none"
                stroke="var(--mc-hair)"
                strokeWidth="1.7"
                strokeLinecap="round"
              />
            </g>
            {/* Thinking: three dots in the brand's colours rise beside the head. */}
            <g className="mc-thought">
              <circle cx="47.4" cy="13" r="1.3" fill="var(--mc-suit-hi)" />
              <circle cx="51.4" cy="8.8" r="1.6" fill="var(--mc-trim)" />
              <circle cx="56" cy="4.4" r="1.9" fill="var(--mc-suit)" />
            </g>
          </g>
        </g>
        <rect x="6" y="42.4" width="52" height="4.2" rx="2.1" fill="url(#mc-ledge)" />
        <rect
          x="9"
          y="42.9"
          width="40"
          height="0.8"
          rx="0.4"
          fill="var(--mc-light)"
          opacity="0.5"
        />
        <g className="mc-hand-l">
          <rect x="17.4" y="35.4" width="6.4" height="8" rx="3.2" fill="var(--mc-suit-lo)" />
          <ellipse cx="20.6" cy="43.5" rx="3.3" ry="2.6" fill="url(#mc-skin)" />
          <path
            d="M19.4 42.6 v1.5 M21.6 42.6 v1.5"
            stroke="var(--mc-skin-lo)"
            strokeWidth="0.5"
            strokeLinecap="round"
          />
        </g>
        <g className="mc-arm">
          <g className="mc-hand-r">
            <rect x="40.2" y="35.4" width="6.4" height="8" rx="3.2" fill="var(--mc-suit-lo)" />
            <ellipse cx="43.4" cy="43.5" rx="3.3" ry="2.6" fill="url(#mc-skin)" />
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
            d="M45.2 38 Q50.4 32 50.8 25.6"
            fill="none"
            stroke="var(--mc-suit-lo)"
            strokeWidth="5.6"
            strokeLinecap="round"
          />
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
    </svg>
  );
}

/**
 * MeroAI's launcher (ADR-107): the character above the MeroAI word, whose dots still transform,
 * in a borderless glass circle at the bottom left. A small pointer taps it every few seconds
 * until the person has opened MeroAI once. Every motion stops under `prefers-reduced-motion`.
 *
 * Rendered inside a `SheetTrigger asChild`, so the trigger's props land on the button itself.
 */
export function MeroAiLauncher({
  state,
  attention,
  open,
  shortcut,
  className,
  onClick,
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
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const [greeting, setGreeting] = useState(false);
  const [openedNow, setOpenedNow] = useState(false);
  const rippleId = useRef(0);
  const hint = !openedBefore && !openedNow && !open && !attention && state === 'idle';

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

  // The character's eyes follow the mouse anywhere on the page, a little.
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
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
        element.style.setProperty(
          '--mc-look-x',
          `${((dx / distance) * reach * LOOK).toFixed(2)}px`,
        );
        element.style.setProperty(
          '--mc-look-y',
          `${((dy / distance) * reach * LOOK).toFixed(2)}px`,
        );
      });
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <div
      className={cn('meroai-dock print:hidden', className)}
      data-open={open || undefined}
      data-mood={state}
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
        aria-label={attention ? 'Ask MeroAI, new answer' : 'Ask MeroAI'}
        title={`Ask MeroAI (${keys})`}
        aria-keyshortcuts={mac ? `Meta+${shortcut}` : `Control+${shortcut}`}
        className="meroai-launcher"
        data-attention={attention || undefined}
        data-hint={hint || undefined}
        onClick={(event) => {
          setGreeting(false);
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
          <span className="meroai-figure">
            <MeroCharacter />
            <MeroOrb size={21} state={state} />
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
