'use client';

import { Paperclip } from 'lucide-react';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from 'react';

import { Button } from '@/components/ui/button';

import { MAX_PROMPT_LENGTH } from '../schemas';
import { offered, type Suggestion } from '../suggestions';

const TURN_MS = 4200;
/** How far a finger slides along the suggestion before it is taken. */
const SLIDE_PX = 72;

/**
 * MeroAI's message box (ADR-147). While it is empty, the things MeroAI can do take turns as its
 * placeholder; part-way through a sentence, the rest of a matching one appears in grey. Tab types
 * it; on a touch screen, so does sliding a finger along it, and the letters darken as it goes. Up and Down go through them by hand. Tab still leaves the box whenever
 * there is nothing to offer, and Shift+Tab always does.
 */
export function AssistantComposer({
  prompt,
  onChange,
  onSend,
  onUse,
  onAttach,
  suggestions,
  page,
  pending,
  ref,
}: {
  prompt: string;
  onChange: (text: string) => void;
  onSend: () => void;
  /** A suggestion was taken: put it in the box, and do what it needs. */
  onUse: (suggestion: Suggestion) => void;
  onAttach: () => void;
  suggestions: readonly Suggestion[];
  /** The page on screen: a new one starts again from what fits it best. */
  page: string;
  pending: boolean;
  ref: RefObject<HTMLTextAreaElement | null>;
}) {
  const describedBy = useId();
  const [index, setIndex] = useState(0);
  const [held, setHeld] = useState(false);
  const [seenPage, setSeenPage] = useState(page);
  if (seenPage !== page) {
    setSeenPage(page);
    setIndex(0);
    setHeld(false);
  }

  // A finger on the box: where it landed, and how far along the suggestion it has gone (0 to 1).
  const landed = useRef<{ id: number; x: number; suggestion: Suggestion } | null>(null);
  const [slid, setSlid] = useState(0);

  // One round by itself, then it rests: nothing keeps moving beside someone who is reading.
  const turning = !prompt && !pending && !held && slid === 0 && suggestions.length > 1;
  const resting = index >= suggestions.length;
  useEffect(() => {
    if (!turning || resting) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => setIndex((value) => value + 1), TURN_MS);
    return () => window.clearInterval(timer);
  }, [turning, resting]);

  const suggestion = pending ? null : offered(prompt, suggestions, index);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      onSend();
      return;
    }
    if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Tab' && suggestion) {
      // Part-way through the text, Tab means "leave the box" as usual.
      if (event.currentTarget.selectionStart !== prompt.length) return;
      event.preventDefault();
      onUse(suggestion);
    } else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !prompt && suggestion) {
      event.preventDefault();
      const count = suggestions.length;
      const step = event.key === 'ArrowDown' ? 1 : count - 1;
      setIndex((value) => (value + step) % count);
      setHeld(true);
    }
  };

  const distance = (event: PointerEvent) =>
    landed.current?.id === event.pointerId
      ? Math.min(1, Math.abs(event.clientX - landed.current.x) / SLIDE_PX)
      : 0;
  const lift = () => {
    landed.current = null;
    setSlid(0);
  };

  return (
    <div className="meroai-composer">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="rounded-full"
        aria-label="Attach a document"
        title="Attach a PDF, image or text file (up to 4 MB)"
        onClick={onAttach}
        disabled={pending}
      >
        <Paperclip aria-hidden />
      </Button>
      <div
        className="meroai-type"
        style={{ '--meroai-slid': slid } as CSSProperties}
        onPointerDown={(event) => {
          if (event.pointerType === 'mouse' || !event.isPrimary || !suggestion) return;
          landed.current = { id: event.pointerId, x: event.clientX, suggestion };
        }}
        onPointerMove={(event) => {
          if (landed.current) setSlid(distance(event));
        }}
        onPointerUp={(event) => {
          const taken = distance(event) === 1 ? landed.current?.suggestion : null;
          lift();
          if (taken) onUse(taken);
        }}
        onPointerCancel={lift}
      >
        <textarea
          ref={ref}
          value={prompt}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={suggestion ? undefined : 'Ask MeroAI…'}
          aria-label="Ask MeroAI"
          aria-describedby={suggestion ? describedBy : undefined}
          maxLength={MAX_PROMPT_LENGTH}
          rows={1}
        />
        {suggestion &&
          (prompt ? (
            <span aria-hidden className="meroai-ghost">
              <span className="invisible">{prompt}</span>
              <span className="meroai-ghost-text">
                {suggestion.text.trimEnd().slice(prompt.length)}
              </span>
            </span>
          ) : (
            <span aria-hidden className="meroai-ghost" data-empty>
              <span key={suggestion.key} className="meroai-ghost-text meroai-ghost-turn">
                {suggestion.text.endsWith(' ') ? `${suggestion.text.trimEnd()}…` : suggestion.text}
              </span>
            </span>
          ))}
      </div>
      {suggestion && (
        <>
          <span id={describedBy} className="sr-only">
            Suggestion: {suggestion.text.trimEnd()}. Press Tab to use it.
          </span>
          {/* Never seen: a screen reader on a phone has neither Tab nor the slide. */}
          <button type="button" tabIndex={-1} className="sr-only" onClick={() => onUse(suggestion)}>
            Use the suggestion: {suggestion.text.trimEnd()}
          </button>
        </>
      )}
    </div>
  );
}
