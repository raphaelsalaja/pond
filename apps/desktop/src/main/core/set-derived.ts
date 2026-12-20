import { saves } from "@pond/schema/db";
import type { Transaction } from "@pond/schema/tx";
import { inArray } from "drizzle-orm";
import type { SetDerived } from "../../shared/bulk-contracts";
import {
  AGENT_DERIVED_MODEL_PREFIX,
  DERIVED_TEXT_FIELDS,
} from "../../shared/derived-text";
import { getDb } from "../db";
import { PondError } from "../lib/pond-error";
import type { EnrichmentFields } from "./enrichment-fields";
import { executeBatch, withMutationScope } from "./executor";
import { recordBatchForUndo } from "./undo";

export function setDerived(input: SetDerived) {
  return withMutationScope(async () => {
    const db = await getDb();
    const rows = db
      .select({
        id: saves.id,
        deletedAt: saves.deletedAt,
        caption: saves.caption,
        captionModel: saves.captionModel,
        ocrText: saves.ocrText,
        ocrModel: saves.ocrModel,
        transcript: saves.transcript,
        transcriptModel: saves.transcriptModel,
      })
      .from(saves)
      .where(
        inArray(
          saves.id,
          input.items.map(({ id }) => id),
        ),
      )
      .all();
    const byId = new Map(rows.map((row) => [row.id, row]));
    const model = AGENT_DERIVED_MODEL_PREFIX + input.model;
    const transactions: Array<Transaction> = [];
    for (const item of input.items) {
      const row = byId.get(item.id);
      if (!row) {
        throw new PondError(
          "invalid_request",
          "A selected Save is no longer available.",
        );
      }
      if (row.deletedAt) {
        throw new PondError(
          "invalid_request",
          "Restore selected Saves from the Trash before editing them.",
        );
      }
      const before: EnrichmentFields = {};
      const patch: EnrichmentFields = {};
      for (const [textField, modelField] of DERIVED_TEXT_FIELDS) {
        const text = item[textField];
        if (
          text === undefined ||
          (text === row[textField] && model === row[modelField])
        )
          continue;
        before[textField] = row[textField];
        before[modelField] = row[modelField];
        patch[textField] = text;
        patch[modelField] = model;
      }
      if (Object.keys(patch).length > 0) {
        transactions.push({
          kind: "update",
          model: "save",
          id: row.id,
          before,
          patch,
          meta: { actor: "agent", actorReason: "agent:set-derived" },
        });
      }
    }
    await executeBatch(transactions);
    return {
      changed: transactions.length,
      undoId: recordBatchForUndo(transactions),
    };
  });
}
