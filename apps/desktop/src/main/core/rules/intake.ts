import type { Source } from "@pond/schema/db";
import type { InboxChannel } from "@pond/schema/inbox";
import type Database from "better-sqlite3";
import log from "electron-log/main.js";
import { getDb } from "../../db";
import { inboxChannelForTrigger } from "../inbox/intake";
import { resolveIncomingOwner } from "../sync/incoming";
import { inheritIntake, recordIntake } from "./ledger";
import type { IntakeEntry } from "./ledger";
import { listRules } from "./store";

export interface NewSaveArrival {
  saveId: string;
  source: Source;
  /** The capture path; Saves made from another Save, like crop copies, have none and never run Rules. */
  channel: InboxChannel | undefined;
  ownerId?: string | null;
}

/** Channels some enabled Rule listens to. */
function listeningChannels(): ReadonlySet<InboxChannel> {
  const channels = new Set<InboxChannel>();
  for (const rule of listRules()) {
    if (rule.enabled && rule.trigger.kind === "newSave") {
      for (const channel of rule.trigger.channels) channels.add(channel);
    }
  }
  return channels;
}

/** Records the arrivals among `saveIds`. A failure is only logged, so Rules can't stop a Save from being added. */
export type RecordArrivals = (
  sqlite: Database.Database,
  saveIds: Iterable<string>,
) => void;

const recordNothing: RecordArrivals = () => {};

/**
 * Works out which new Saves some Rule waits for, and returns what records
 * them until they settle. Call it inside the transaction that inserts the
 * Saves: a drain drops an entry whose Save doesn't exist yet, and quitting
 * between the two writes would lose the entry. Only Saves on a channel some
 * enabled Rule listens to are kept, so turning a Rule on later never picks up
 * Saves already in flight.
 */
export async function prepareArrivals(
  arrivals: ReadonlyArray<NewSaveArrival>,
): Promise<RecordArrivals> {
  try {
    const wanted = arrivals.filter((arrival) => arrival.channel);
    if (!wanted.length) return recordNothing;
    /** Loaded on first use so Rules stay out of the main process startup graph. */
    const { migrateIncomingRules } = await import("./migrate-incoming");
    await migrateIncomingRules();
    const channels = listeningChannels();
    const entries = new Map<string, IntakeEntry>();
    const owners = new Map<string, string | null>();
    for (const arrival of wanted) {
      if (!arrival.channel || !channels.has(arrival.channel)) continue;
      const key = `${arrival.source}\0${arrival.ownerId ?? ""}`;
      if (!owners.has(key)) {
        owners.set(
          key,
          (await resolveIncomingOwner(arrival.ownerId, arrival.source))?.id ??
            null,
        );
      }
      entries.set(arrival.saveId, {
        saveId: arrival.saveId,
        channel: arrival.channel,
        ownerId: owners.get(key) ?? null,
      });
    }
    if (!entries.size) return recordNothing;
    const { scheduleDrain } = await import("./service");
    return (sqlite, saveIds) => {
      const inBatch = sqlite.inTransaction;
      try {
        recordIntake(
          sqlite,
          [...saveIds].flatMap((id) => entries.get(id) ?? []),
        );
        scheduleDrain();
      } catch (error) {
        log.warn("[pond rules] recording new Saves failed", error);
        /** A full disk can end the caller's whole transaction, which has to fail with it. */
        if (inBatch && !sqlite.inTransaction) throw error;
      }
    };
  } catch (error) {
    log.warn("[pond rules] preparing new Saves failed", error);
    return recordNothing;
  }
}

export function prepareEnqueuedArrivals(
  saves: ReadonlyArray<{ id: string; source: Source }>,
  trigger: string | undefined,
  ownerId: string | null | undefined,
): Promise<RecordArrivals> {
  const channel = inboxChannelForTrigger(trigger);
  return prepareArrivals(
    saves.map((save) => ({
      saveId: save.id,
      source: save.source,
      channel,
      ownerId,
    })),
  );
}

/** For a Save that is already in the Library. */
export async function noteExistingSave(arrival: NewSaveArrival): Promise<void> {
  const recordArrivals = await prepareArrivals([arrival]);
  recordArrivals((await getDb()).$raw, [arrival.saveId]);
}

export async function inheritRuleIntake(
  fromSaveId: string,
  saveIds: ReadonlyArray<string>,
): Promise<void> {
  try {
    inheritIntake((await getDb()).$raw, fromSaveId, saveIds);
  } catch (error) {
    log.warn("[pond rules] carrying Rules to split Saves failed", error);
  }
}
