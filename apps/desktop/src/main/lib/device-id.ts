import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const DEVICE_FILE = "device.json";

const DeviceSchema = z.object({ id: z.string().regex(/^[A-Za-z0-9-]{8,64}$/) });

const cached = new Map<string, string>();

/** A random id for this computer's app data. Files a Library keeps per computer use it as their name. */
export function readOrCreateDeviceId(appData: string): string {
  const known = cached.get(appData);
  if (known) return known;
  const file = join(appData, DEVICE_FILE);
  let id = readDeviceId(file);
  if (!id) {
    id = randomUUID();
    mkdirSync(appData, { recursive: true });
    writeFileSync(file, JSON.stringify({ id }));
  }
  cached.set(appData, id);
  return id;
}

function readDeviceId(file: string): string | null {
  let contents: string;
  try {
    contents = readFileSync(file, "utf8");
  } catch {
    return null;
  }
  try {
    return DeviceSchema.safeParse(JSON.parse(contents)).data?.id ?? null;
  } catch {
    return null;
  }
}
