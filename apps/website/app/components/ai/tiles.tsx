"use client";

import { IconAnthropic } from "@pond/icons/social-media";
import Image from "next/image";
import type { CSSProperties } from "react";
import { SAVES } from "../feature-cards/art/saves";
import type { DemoSave } from "../feature-cards/art/saves";
import { FishMark } from "../fish-mark";
import type { FishTask, Species } from "../fish-mark";
import { Thumb } from "../tiles/thumb";
import { useLoop } from "../tiles/use-loop";
import ui from "../tiles/ui.module.css";
import styles from "./tiles.module.css";

function save(id: string): DemoSave {
  const found = SAVES.find((item) => item.id === id);
  if (!found) throw new Error(`No demo Save ${id}`);
  return found;
}

/** Where a line stands in a loop: not yet shown, showing, or gone up and out. */
function state(step: number, from: number, until = Infinity) {
  if (step < from) return "before";
  return step < until ? "on" : "after";
}

/** Fish: a few of your fish and what each did last. Hover one and it perks up, as in the app. */
const SCHOOL: Array<{
  species: Species;
  color: string;
  name: string;
  status: string;
  task?: FishTask;
}> = [
  {
    species: "koi",
    color: "orange",
    name: "Tidy",
    status: "Tagged 12 new Saves",
  },
  {
    species: "puffer",
    color: "pink",
    name: "Librarian",
    status: "Filed 4 Saves to Interiors",
    task: "pleased",
  },
  {
    species: "anglerfish",
    color: "indigo",
    name: "Night shift",
    status: "Reading 8 new Saves",
    task: "reading",
  },
];

export function FishTile() {
  return (
    <div className={styles.school}>
      {SCHOOL.map((fish) => (
        <div key={fish.name} className={styles.fish} data-fish-host>
          <FishMark
            species={fish.species}
            color={fish.color}
            size={36}
            task={fish.task}
          />
          <span className={ui.lines}>
            <span className={styles.fishName}>{fish.name}</span>
            <span className={styles.fishStatus}>{fish.status}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

/** Chat: you ask in plain words; the fish types, then answers with the Save. */
const CHAT_HOLDS = [900, 1200, 3000];

export function ChatTile() {
  const { ref, step, still } = useLoop(CHAT_HOLDS);
  const chair = save("leather-lounge-chair");
  return (
    <div ref={ref} className={styles.chat} data-still={still || undefined}>
      <div className={styles.mine}>
        <p className={ui.bubble} data-mine>
          What was that chair I saved from Pinterest?
        </p>
        <span className={ui.sub}>10:55 · Read</span>
      </div>
      <div className={styles.theirs}>
        <FishMark species="puffer" color="pink" size={28} />
        <div className={ui.stack}>
          <span
            className={`${ui.bubble} ${styles.typing} ${ui.swap}`}
            data-theirs
            data-state={state(step, 1, 2)}
          >
            <span />
            <span />
            <span />
          </span>
          <div
            className={`${styles.answer} ${ui.swap}`}
            data-state={state(step, 2)}
          >
            <p className={ui.bubble} data-theirs>
              The leather lounge chair, saved to Interiors.
            </p>
            <span className={styles.saveCard}>
              <Thumb src={chair.image} />
              <span className={ui.lines}>
                <span>{chair.title}</span>
                <span className={ui.sub}>
                  Pinterest · {chair.date.slice(0, 10)}
                </span>
              </span>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

/** MCP: your agent calls Pond's search tool and gets your Saves back. */
const CABINS = [
  "kiladalen-cabin",
  "light-study",
  "desk-at-night",
  "zweifel-studio",
];
const MCP_HOLDS = [800, 1300, 2900];

export function McpTile() {
  const { ref, step, still } = useLoop(MCP_HOLDS);
  return (
    <div
      ref={ref}
      className={`${ui.card} ${styles.agent}`}
      data-still={still || undefined}
    >
      <p className={ui.bubble} data-mine>
        Find the cabins I saved in November
      </p>
      <div className={styles.call}>
        <IconAnthropic className={styles.claude} aria-hidden />
        <span className={styles.tool}>pond · search_library</span>
        <span className={ui.pill} data-tone={step >= 2 ? "done" : undefined}>
          {step >= 2 ? (
            "4 Saves"
          ) : (
            <span className={ui.shimmer}>Searching</span>
          )}
        </span>
      </div>
      <div
        className={`${styles.results} ${ui.swap}`}
        data-state={state(step, 2)}
      >
        {CABINS.map((id) => (
          <Image
            key={id}
            className={styles.result}
            src={save(id).image}
            alt=""
            sizes="120px"
          />
        ))}
      </div>
    </div>
  );
}

/** CLI: the same search typed into a light terminal, then the Saves it prints, row by row. */
const COMMAND = "pond saves search cabins";
const ROWS = [
  ["kiladalen-cabin", "Kiladalen cabin", "Pinterest"],
  ["light-study", "Light study", "Are.na"],
  ["desk-at-night", "Desk at night", "X"],
];
const CLI_HOLDS = [800, 1400, 3400];

interface TypeVars extends CSSProperties {
  "--n"?: number;
  "--i"?: number;
}

function chars(count: number): TypeVars {
  return { "--n": count };
}

function nth(index: number): TypeVars {
  return { "--i": index };
}

export function CliTile() {
  const { ref, step, still } = useLoop(CLI_HOLDS);
  return (
    <div
      ref={ref}
      className={styles.terminal}
      data-step={still ? 2 : step}
      data-still={still || undefined}
    >
      <span className={styles.titleBar}>
        <span className={styles.lights}>
          <span />
          <span />
          <span />
        </span>
        <span className={styles.windowTitle}>~ — zsh</span>
      </span>
      <code className={styles.code}>
        <span className={styles.line}>
          <span className={styles.prompt}>~ %</span>
          <span className={styles.command} style={chars(COMMAND.length)}>
            {COMMAND}
          </span>
          <span className={styles.cursor} />
        </span>
        <span className={styles.table}>
          {[["ID", "TITLE", "SOURCE"], ...ROWS].map(
            ([id, title, source], index) => (
              <span
                key={id}
                className={styles.tableRow}
                data-head={index === 0 || undefined}
                style={nth(index)}
              >
                <span>{id}</span>
                <span>{title}</span>
                <span>{source}</span>
              </span>
            ),
          )}
        </span>
      </code>
    </div>
  );
}
