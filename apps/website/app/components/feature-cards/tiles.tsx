"use client";

import {
  IconBrandArena,
  IconBrandCosmos,
  IconBrandSavee,
  IconBrandSubstack,
  IconInstagram,
  IconPinterest,
  IconXTwitter,
} from "@pond/icons/social-media";
import { BrandTile } from "@pond/ui";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { TextMorph } from "torph/react";
import { Thumb } from "../tiles/thumb";
import { useLoop } from "../tiles/use-loop";
import { SAVES } from "./art/saves";
import type { DemoSave } from "./art/saves";
import ui from "../tiles/ui.module.css";
import styles from "./tiles.module.css";

function save(id: string): DemoSave {
  const found = SAVES.find((item) => item.id === id);
  if (!found) throw new Error(`No demo Save ${id}`);
  return found;
}

/**
 * Processing: Pond reading one Save's image. A scan line sweeps down the photo, and each thing
 * it recognises pins to its spot as the line passes; then the Save's name turns from the file's
 * name to the title Pond wrote, and its tags arrive.
 */
const CABIN = {
  file: "IMG_2041.jpg",
  title: "Kiladalen cabin",
  tags: ["cabins", "wood", "bedrooms"],
  /** What Pond reads in the photo, at where it is, as shares of the photo's width and height. */
  marks: [
    { label: "Oval opening", x: 41, y: 16 },
    { label: "Spruce wall", x: 12, y: 38 },
    { label: "Lamp", x: 46, y: 54 },
    { label: "Lake", x: 93, y: 55 },
    { label: "Bed", x: 86, y: 90 },
  ],
};
/** Resting on the plain photo, scanning it, then showing what came of it. */
const PROCESSING_HOLDS = [900, 2200, 3600];

interface MarkVars extends CSSProperties {
  "--x": string;
  "--y": string;
  "--at": string;
}

function mark(x: number, y: number): MarkVars {
  return { "--x": `${x}%`, "--y": `${y}%`, "--at": `${y / 100}` };
}

export function ProcessingTile() {
  const { ref, step, still } = useLoop(PROCESSING_HOLDS);
  const cabin = save("kiladalen-cabin");
  const read = step >= 2;
  return (
    <div
      ref={ref}
      className={styles.reading}
      data-still={still || undefined}
      data-step={step}
    >
      <div className={styles.photo}>
        <Image
          className={styles.photoImage}
          src={cabin.image}
          alt=""
          sizes="360px"
        />
        <span className={styles.scan} />
        {CABIN.marks.map((item) => (
          <span
            key={item.label}
            className={styles.mark}
            data-flip={item.x > 65 || undefined}
            style={mark(item.x, item.y)}
          >
            <span className={styles.markDot} />
            <span className={styles.markLabel}>{item.label}</span>
          </span>
        ))}
      </div>
      <div className={styles.readOut}>
        <div className={styles.readHead}>
          <span data-reading={step === 1 || undefined}>
            <TextMorph as="span" className={styles.readTitle} duration={380}>
              {step === 0
                ? CABIN.file
                : step === 1
                  ? "Reading image…"
                  : CABIN.title}
            </TextMorph>
          </span>
          <span
            className={`${styles.chips} ${ui.swap}`}
            data-state={read ? "on" : "before"}
          >
            {CABIN.tags.map((tag) => (
              <span key={tag} className={styles.chip}>
                {tag}
              </span>
            ))}
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * Inbox, as a stack of Saves drawn like notifications: the one to review in front, its image
 * with its Source on the corner, its name and how long ago; the next two peek out below it.
 * A key is pressed and shown below, and the front Save leaves the way its action goes: kept to
 * the right, filed to the left, trashed down, snoozed up. Then the next one steps forward.
 */
type Exit = "right" | "left" | "down" | "up";

const INBOX: Array<{
  id: string;
  /** What Pond read in the image, as the card's subtitle. */
  caption: string;
  key?: string;
  action?: string;
  exit?: Exit;
}> = [
  {
    id: "leather-lounge-chair",
    caption: "Puffy leather on a steel frame",
    key: "K",
    action: "Keep",
    exit: "right",
  },
  {
    id: "uh-oh",
    caption: "A receipt printer, mid-print",
    key: "T",
    action: "Trash",
    exit: "down",
  },
  {
    id: "black-wool-coat",
    caption: "Belted black coat, wide trousers",
    key: "F",
    action: "File to Fashion",
    exit: "left",
  },
  {
    id: "cortado",
    caption: "A cortado in a white cup",
    key: "S",
    action: "Snooze until tomorrow",
    exit: "up",
  },
  {
    id: "platform-at-dusk",
    caption: "A man on a concrete platform",
  },
  { id: "james-turrell", caption: "People in pink and blue light" },
];

/** A demo Save's date, as "2026/11/18 20:40", shown short: Nov 18. */
function day(date: string): string {
  const [year, month, dayOfMonth] = date.slice(0, 10).split("/").map(Number);
  return new Date(
    Date.UTC(year ?? 2026, (month ?? 1) - 1, dayOfMonth ?? 1),
  ).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** The Inbox's keys, as the app's footer lists them. */
const KEYS = [
  { key: "K", label: "Keep", tone: "keep" },
  { key: "T", label: "Trash", tone: "trash" },
  { key: "F", label: "File", tone: "file" },
  { key: "S", label: "Snooze", tone: "snooze" },
];

/** Each Save handled takes three beats: in front, its key pressed, then sent on its way. */
const PHASES = ["front", "press", "gone"] as const;
const PHASE_HOLDS = { front: 900, press: 650, gone: 700 };
const HANDLED = INBOX.filter((entry) => entry.key).length;
const INBOX_HOLDS = [
  80,
  ...Array.from({ length: HANDLED }, () =>
    PHASES.map((phase) => PHASE_HOLDS[phase]),
  ).flat(),
  700,
];

export function InboxTile() {
  const { ref, step, still } = useLoop(INBOX_HOLDS);
  // Beat 0 puts the stack back without animating; the last beat rests on what's left.
  const beat = Math.min(Math.max(step - 1, 0), HANDLED * PHASES.length);
  const current = Math.floor(beat / PHASES.length);
  const phase =
    step === 0 ? "front" : (PHASES[beat % PHASES.length] ?? "front");
  const handled = current + (phase === "gone" ? 1 : 0);
  const entry = INBOX[current];
  const showing = phase !== "front" && entry?.key;
  return (
    <div
      ref={ref}
      className={styles.inbox}
      data-still={still || undefined}
      data-reset={step === 0 || undefined}
    >
      <div className={styles.stack}>
        {INBOX.map((item, index) => {
          const depth = index - handled;
          const shown = save(item.id);
          const Mark = MARKS[shown.source];
          return (
            <div
              key={item.id}
              className={`${ui.card} ${styles.save}`}
              data-depth={depth < 0 ? "gone" : Math.min(depth, 3)}
              data-exit={item.exit}
              style={{ zIndex: 10 - Math.max(depth, -1) }}
            >
              <span className={styles.saveFace}>
                <span className={styles.saveIcon}>
                  <Thumb src={shown.image} size={48} />
                  <span className={styles.saveSource}>
                    <BrandTile size={16}>
                      <Mark width={16} height={16} />
                    </BrandTile>
                  </span>
                </span>
                <span className={styles.saveWords}>
                  <span className={styles.saveTitle}>{shown.title}</span>
                  <span className={styles.saveCaption}>{item.caption}</span>
                </span>
                <span className={styles.saveAge}>{day(shown.date)}</span>
              </span>
            </div>
          );
        })}
      </div>
      <span className={styles.keys}>
        {KEYS.map((item) => {
          const active = showing && entry?.key === item.key;
          return (
            <span
              key={item.key}
              className={styles.key}
              data-active={active || undefined}
              data-tone={item.tone}
            >
              <span
                className={styles.keycap}
                data-pressed={(active && phase === "press") || undefined}
              >
                {item.key}
              </span>
              {item.label}
            </span>
          );
        })}
      </span>
    </div>
  );
}

const MARKS: Record<DemoSave["source"], typeof IconPinterest> = {
  arena: IconBrandArena,
  cosmos: IconBrandCosmos,
  instagram: IconInstagram,
  pinterest: IconPinterest,
  savee: IconBrandSavee,
  substack: IconBrandSubstack,
  twitter: IconXTwitter,
};

type Status = "progress" | "retrying" | "waiting" | "complete" | "failed";

/** The app's progress ring, filled to the download's share. */
function ProgressRing({
  progress,
  turning = false,
}: {
  progress: number;
  turning?: boolean;
}) {
  return (
    <svg
      className={styles.ring}
      data-turning={turning || undefined}
      width="16"
      height="16"
      viewBox="0 0 16 16"
    >
      <circle
        className={styles.track}
        cx="8"
        cy="8"
        r="6"
        fill="none"
        strokeWidth="2"
      />
      <circle
        className={styles.value}
        cx="8"
        cy="8"
        r="6"
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={`${progress} 100`}
        pathLength={100}
        transform="rotate(-90 8 8)"
      />
    </svg>
  );
}

/**
 * Downloads, as a close-up of the app's table running live: two downloads climb at once, each
 * at its own uneven pace; one fails partway, waits, and retries; finished ones fold away and a
 * new Save joins at the bottom. Each Save's image fills in from the top as it downloads, over a
 * faint ghost of itself. The table starts inside the cell and fades off its bottom edge.
 */
const QUEUE: Array<{ id: string; failsAt?: number }> = [
  { id: "pink-lake-between-dunes" },
  { id: "lemaire-aw25-look-28" },
  { id: "save-gt3", failsAt: 46 },
  { id: "kiladalen-cabin" },
  { id: "black-wool-coat" },
  { id: "zweifel-studio" },
  { id: "natural-selection" },
  { id: "herren-outfit" },
  { id: "light-study" },
];

/** Steps a running download takes each tick, so it climbs unevenly, as a real transfer does. */
const PACE = [7, 14, 5, 18, 11, 9, 20, 7, 16, 12, 5, 13];
/** Slow enough that each number finishes morphing before the next one lands. */
const TICK_MS = 320;
const DONE_MS = 900;
const FAILED_MS = 1400;
const RETRY_MS = 2400;
/** Long enough for a leaving row to fade out, then close the gap it leaves. */
const FOLD_MS = 560;
const SHOWN = 6;
const RUNNING = 2;

interface Download {
  key: number;
  id: string;
  failsAt?: number;
  status: Status;
  progress: number;
  /** When the current status, or the fold, ends. */
  until: number;
  retried: boolean;
  /** Folding in, open, or folding out. */
  fold: "in" | "open" | "out";
}

function enqueue(index: number, fold: Download["fold"] = "open"): Download {
  const item = QUEUE[index % QUEUE.length] ?? QUEUE[0];
  return {
    key: index,
    id: item?.id ?? "",
    failsAt: item?.failsAt,
    status: "waiting",
    progress: 0,
    until: 0,
    retried: false,
    fold,
  };
}

interface Queue {
  rows: Array<Download>;
  next: number;
  tick: number;
}

function startQueue(): Queue {
  const rows = Array.from({ length: SHOWN }, (_, index) => enqueue(index));
  if (rows[0]) Object.assign(rows[0], { status: "progress", progress: 59 });
  if (rows[1]) Object.assign(rows[1], { status: "progress", progress: 12 });
  return { rows, next: SHOWN, tick: 0 };
}

/**
 * One tick: running rows climb; one fails partway, then retries after a countdown; finished
 * rows hold, then fold away while a new Save folds in at the bottom; waiting rows start while
 * fewer than two run.
 */
function advance(queue: Queue, now: number): Queue {
  const tick = queue.tick + 1;
  let next = queue.next;
  const rows: Array<Download> = [];
  const joining: Array<Download> = [];
  for (const row of queue.rows) {
    if (row.fold === "out") {
      if (now < row.until) rows.push(row);
      continue;
    }
    const open = row.fold === "in" ? { ...row, fold: "open" as const } : row;
    if (open.status === "progress") {
      const progress = Math.min(
        100,
        open.progress + (PACE[(tick + open.key * 5) % PACE.length] ?? 4),
      );
      if (
        open.failsAt !== undefined &&
        !open.retried &&
        progress >= open.failsAt
      ) {
        rows.push({
          ...open,
          progress: open.failsAt,
          status: "failed",
          until: now + FAILED_MS,
        });
      } else if (progress === 100) {
        rows.push({
          ...open,
          progress,
          status: "complete",
          until: now + DONE_MS,
        });
      } else {
        rows.push({ ...open, progress });
      }
    } else if (open.status === "failed" && now >= open.until) {
      rows.push({
        ...open,
        status: "retrying",
        until: now + RETRY_MS,
        retried: true,
      });
    } else if (open.status === "retrying" && now >= open.until) {
      rows.push({ ...open, status: "progress" });
    } else if (open.status === "complete" && now >= open.until) {
      rows.push({ ...open, fold: "out", until: now + FOLD_MS });
      joining.push(enqueue(next, "in"));
      next += 1;
    } else {
      rows.push(open);
    }
  }
  const all = [...rows, ...joining];
  let running = all.filter(
    (row) =>
      row.fold !== "out" &&
      ["progress", "failed", "retrying"].includes(row.status),
  ).length;
  const started = all.map((row) => {
    if (row.fold !== "out" && row.status === "waiting" && running < RUNNING) {
      running += 1;
      return { ...row, status: "progress" as const };
    }
    return row;
  });
  return { rows: started, next, tick };
}

/** Runs the queue while the table is on screen; with reduced motion it stays as it starts. */
function useQueue() {
  const ref = useRef<HTMLDivElement>(null);
  const [queue, setQueue] = useState<Queue>(startQueue);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let timer = 0;
    const observer = new IntersectionObserver(([entry]) => {
      window.clearInterval(timer);
      if (entry?.isIntersecting) {
        timer = window.setInterval(() => {
          setQueue((current) => advance(current, performance.now()));
        }, TICK_MS);
      }
    });
    if (ref.current) observer.observe(ref.current);
    return () => {
      observer.disconnect();
      window.clearInterval(timer);
    };
  }, []);
  return { ref, rows: queue.rows };
}

interface RevealVars extends CSSProperties {
  "--shown": string;
}

/** How much of a Save's image has come in: the download's share, from the top down. */
function revealed(progress: number): RevealVars {
  return { "--shown": `${progress}%` };
}

/**
 * A row's progress as words: a number changes in place, with no animation, and only a switch
 * between a number and words (62% to Failed, Retrying back to a number) morphs.
 */
function Metric({ value }: { value: string }) {
  // The value before this one, kept in state so a change can be compared with it as it lands.
  const [previous, setPrevious] = useState(value);
  const [morph, setMorph] = useState(false);
  if (value !== previous) {
    setPrevious(value);
    setMorph(!(isNumber(value) && isNumber(previous)));
  }
  return (
    <TextMorph
      as="span"
      className={styles.metric}
      duration={220}
      scale={false}
      disabled={!morph}
    >
      {value}
    </TextMorph>
  );
}

function isNumber(value: string): boolean {
  return /^\d+%$/.test(value);
}

export function DownloadsTile() {
  const { ref, rows } = useQueue();
  return (
    <div ref={ref} className={styles.closeup}>
      <div className={`${ui.card} ${styles.table}`}>
        {rows.map((row) => {
          const entry = save(row.id);
          const Mark = MARKS[entry.source];
          return (
            <div key={row.key} className={styles.queued} data-fold={row.fold}>
              <div className={styles.queueFold}>
                <div className={styles.tableRow} data-status={row.status}>
                  <span className={styles.name}>
                    <span
                      className={styles.reveal}
                      style={revealed(row.progress)}
                    >
                      <Image
                        className={styles.ghost}
                        src={entry.image}
                        alt=""
                        sizes="64px"
                      />
                      <Image
                        className={styles.filled}
                        src={entry.image}
                        alt=""
                        sizes="64px"
                      />
                    </span>
                    <span className={styles.title}>{entry.title}</span>
                    <BrandTile size={14}>
                      <Mark width={14} height={14} />
                    </BrandTile>
                  </span>
                  <span className={styles.progress}>
                    <Metric
                      value={
                        row.status === "retrying"
                          ? "Retrying"
                          : row.status === "failed"
                            ? "Failed"
                            : `${row.progress}%`
                      }
                    />
                    <ProgressRing
                      progress={row.status === "retrying" ? 30 : row.progress}
                      turning={row.status === "retrying"}
                    />
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Canvases, built in front of you: two Saves already on the board, then a cursor drags a third in
 * and drops it, draws a connector to it from the cabin, and places a note that types itself.
 */
const PLACED = [
  { id: "kiladalen-cabin", x: 22, y: 26, width: 104, turn: -3 },
  { id: "light-study", x: 148, y: 14, width: 76, turn: 2 },
];
const NOTE = "Warm wood, round openings";

/** The beats: where the cursor is, where the dragged Save is, and what's on the board. */
const CANVAS_STEPS: Array<{
  hold: number;
  cursor: [number, number];
  pressed?: boolean;
  save: [number, number, number];
  lifted: boolean;
  wire: boolean;
  note: boolean;
}> = [
  {
    hold: 80,
    cursor: [328, 104],
    save: [298, 72, 6],
    lifted: true,
    wire: false,
    note: false,
  },
  {
    hold: 500,
    cursor: [328, 104],
    pressed: true,
    save: [298, 72, 6],
    lifted: true,
    wire: false,
    note: false,
  },
  {
    hold: 1000,
    cursor: [274, 92],
    pressed: true,
    save: [244, 60, -1.5],
    lifted: true,
    wire: false,
    note: false,
  },
  {
    hold: 600,
    cursor: [274, 92],
    save: [244, 60, -1.5],
    lifted: false,
    wire: false,
    note: false,
  },
  {
    hold: 700,
    cursor: [122, 112],
    save: [244, 60, -1.5],
    lifted: false,
    wire: false,
    note: false,
  },
  {
    hold: 1100,
    cursor: [246, 112],
    pressed: true,
    save: [244, 60, -1.5],
    lifted: false,
    wire: true,
    note: false,
  },
  {
    hold: 700,
    cursor: [70, 168],
    save: [244, 60, -1.5],
    lifted: false,
    wire: true,
    note: false,
  },
  {
    hold: 2400,
    cursor: [168, 196],
    save: [244, 60, -1.5],
    lifted: false,
    wire: true,
    note: true,
  },
];
const CANVAS_HOLDS = CANVAS_STEPS.map((beat) => beat.hold);

interface TypeVars extends CSSProperties {
  "--i": number;
}

/** A letter's place in the note, so it types in after the ones before it. */
function typed(index: number): TypeVars {
  return { "--i": index };
}

export function CanvasesTile() {
  const { ref, step, still } = useLoop(CANVAS_HOLDS);
  const beat = CANVAS_STEPS[step] ?? CANVAS_STEPS.at(-1);
  if (!beat) return null;
  const [saveX, saveY, saveTurn] = beat.save;
  return (
    <div
      ref={ref}
      className={`${ui.card} ${styles.board}`}
      data-still={still || undefined}
      data-reset={step === 0 || undefined}
    >
      <svg className={styles.wire} viewBox="0 0 360 210" aria-hidden>
        <path
          d="M 120 110 C 170 140, 205 140, 246 110"
          pathLength={1}
          data-drawn={beat.wire || undefined}
        />
      </svg>
      {PLACED.map((item) => (
        <Image
          key={item.id}
          className={styles.placed}
          src={save(item.id).image}
          alt=""
          sizes="120px"
          style={{
            left: item.x,
            top: item.y,
            width: item.width,
            rotate: `${item.turn}deg`,
          }}
        />
      ))}
      <Image
        className={styles.placed}
        data-lifted={beat.lifted || undefined}
        src={save("desk-at-night").image}
        alt=""
        sizes="120px"
        style={{ left: saveX, top: saveY, width: 92, rotate: `${saveTurn}deg` }}
      />
      <span className={styles.note} data-shown={beat.note || undefined}>
        {Array.from(NOTE).map((letter, index) => (
          <span
            // Letters repeat, so their place in the note is what tells them apart.
            // oxlint-disable-next-line react/no-array-index-key
            key={index}
            className={styles.letter}
            style={typed(index)}
          >
            {letter}
          </span>
        ))}
      </span>
      <svg
        className={styles.cursor}
        data-pressed={beat.pressed || undefined}
        style={{ left: beat.cursor[0], top: beat.cursor[1] }}
        width="18"
        height="18"
        viewBox="0 0 18 18"
        aria-hidden
      >
        <path
          d="M3 2.2v12.4c0 .5.6.7.9.3l2.9-3.3 2.2 4.7c.2.4.6.5 1 .3l1.3-.6c.4-.2.5-.6.3-1L9.4 10.4h4.3c.5 0 .7-.6.4-.9L3.9 1.9c-.3-.3-.9-.1-.9.3Z"
          fill="#1b1b1b"
          stroke="#fff"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}
