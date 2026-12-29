'use client';

import { useEffect, useRef, useState } from 'react';
import styles from './landing.module.css';
import { ArrowUp } from './ui.tsx';

const FIRST = 'Just one, from Harbor & Pine Outfitters';
const SECOND = '58,240';

/** When each thing happens, in milliseconds from the start. */
const KEY_MS = 45;
const FIGURE_MS = 130;
const ASK_1 = 300;
const TYPE_1 = 1800;
const SEND_1 = TYPE_1 + FIRST.length * KEY_MS + 400;
const ROWS_1 = SEND_1 + 450;
const WRITE = SEND_1 + 900;
const ASK_2 = WRITE + 1500;
const TYPE_2 = ASK_2 + 2400;
const SEND_2 = TYPE_2 + SECOND.length * FIGURE_MS + 400;
const ROW_2 = SEND_2 + 450;
const END = ROW_2 + 800;

const TICK = 50;

/** What the message box holds at a given moment. */
function typedAt(time: number): string {
  if (time >= TYPE_1 && time < SEND_1) return FIRST.slice(0, Math.floor((time - TYPE_1) / KEY_MS) + 1);
  if (time >= TYPE_2 && time < SEND_2) return SECOND.slice(0, Math.floor((time - TYPE_2) / FIGURE_MS) + 1);
  return '';
}

/**
 * The example on the landing page: a short exchange beside the record it produces. It plays once
 * when it comes into view, and each answer lands in the record as it is sent.
 *
 * The page is sent with the whole example showing, and it stays that way without JavaScript, with
 * reduced motion and in print. While it plays, parts still to come are transparent rather than
 * missing, so nothing moves and a screen reader always finds the complete text. The message box is
 * a picture of the real one, so it is hidden from screen readers.
 */
export function ExampleChat() {
  const [time, setTime] = useState(END);
  const [state, setState] = useState<'still' | 'playing' | 'paused'>('still');
  /** True once it has been set up to play: only then is there anything to pause or replay. */
  const [playable, setPlayable] = useState(false);
  const talk = useRef<HTMLElement>(null);
  const onScreen = useRef(false);

  // Rewind if the example is still below the window, and start when most of it is in view.
  useEffect(() => {
    const el = talk.current;
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let waiting = el.getBoundingClientRect().top > window.innerHeight;
    if (waiting) setTime(0);
    setPlayable(true);
    const seen = new IntersectionObserver(
      ([entry]) => {
        const ratio = entry?.intersectionRatio ?? 0;
        onScreen.current = ratio > 0;
        if (waiting && ratio >= 0.6) {
          waiting = false;
          setState('playing');
        }
      },
      { threshold: [0, 0.6] },
    );
    seen.observe(el);
    return () => {
      seen.disconnect();
      setTime(END);
      setState('still');
    };
  }, []);

  useEffect(() => {
    if (state !== 'playing') return;
    const timer = setInterval(() => {
      if (onScreen.current && !document.hidden) setTime((t) => Math.min(t + TICK, END));
    }, TICK);
    return () => clearInterval(timer);
  }, [state]);

  const done = time >= END;
  useEffect(() => {
    if (done) setState('still');
  }, [done]);

  const from = (at: number) => (time >= at ? undefined : '');
  const typed = typedAt(time);

  function press() {
    if (state === 'playing') return setState('paused');
    if (done) setTime(0);
    setState('playing');
    // On a phone the button is a screen below the conversation, which only plays while it is in view.
    talk.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  return (
    <>
      <div className={styles.pair}>
        <figure ref={talk} className={styles.talk} data-fade="">
          <figcaption>What you see</figcaption>
          <p className={styles.ask} data-later={from(ASK_1)}>
            How many W-2 forms did you receive for 2025?
          </p>
          <p className={styles.answer} data-later={from(SEND_1)}>
            {FIRST}
          </p>
          <div className={styles.reply}>
            <p className={styles.ask} data-later={from(ASK_2)}>
              What amount is in box 1 of that W-2, &ldquo;Wages, tips, other compensation&rdquo;?
            </p>
            {time >= WRITE && time < ASK_2 ? (
              <p className={styles.writing} aria-hidden="true">
                CPAgent is writing
              </p>
            ) : null}
          </div>
          <p className={styles.answer} data-later={from(SEND_2)}>
            {SECOND}
          </p>
          <div className={styles.box} data-typing={typed ? '' : undefined} aria-hidden="true">
            <span>{typed || 'Type your answer'}</span>
            <span className={styles.arrow}>
              <ArrowUp />
            </span>
          </div>
        </figure>
        <figure className={styles.record} data-fade="">
          <figcaption>What your CPA receives</figcaption>
          <dl>
            <div data-later={from(ROWS_1)}>
              <dt>Number of W-2 forms</dt>
              <dd>1</dd>
              <dd className={styles.source}>You said: &ldquo;{FIRST}&rdquo;</dd>
            </div>
            <div data-later={from(ROWS_1 + 350)}>
              <dt>Employer</dt>
              <dd>Harbor &amp; Pine Outfitters</dd>
              <dd className={styles.source}>You said: &ldquo;{FIRST}&rdquo;</dd>
            </div>
            <div data-later={from(ROW_2)}>
              <dt>Wages, W-2 box 1</dt>
              <dd>$58,240.00</dd>
              <dd className={styles.source}>You said: &ldquo;{SECOND}&rdquo;</dd>
            </div>
          </dl>
        </figure>
      </div>
      <div className={styles.made} data-fade="">
        <p>An example with a made-up person and employer.</p>
        {playable ? (
          <button type="button" className={styles.control} onClick={press}>
            {state === 'playing' ? 'Pause example' : done ? 'Replay example' : 'Play example'}
          </button>
        ) : null}
      </div>
    </>
  );
}
