import { sql } from "drizzle-orm";
import { saves } from "../../db";
import { defineField } from "./descriptor";

/** The text a Save arrived with, whether or not it also has a note. */
export const description = defineField({
  id: "description",
  type: "optional",
  label: "Description",
  group: "content",
  project: (s) => (s.description ?? "").trim().toLowerCase() || null,
  sqlProjection: () =>
    sql`nullif(trim(coalesce(${saves.description}, '')), '')`,
});
