import type { Tag, TagGroupMember } from "@pond/schema/db";
import type { Transaction } from "@pond/schema/tx";

export function planTagCleanup(input: {
  sources: Array<Tag>;
  destination: Tag | undefined;
  targetName: string | undefined;
  saves: Array<{ id: string; tags: Array<string> }>;
  memberships: Array<TagGroupMember>;
  isSource: (name: string) => boolean;
  isTarget: (name: string) => boolean;
}) {
  const {
    sources,
    destination,
    saves,
    memberships,
    targetName,
    isSource,
    isTarget,
  } = input;
  const transactions: Array<Transaction> = [];
  const meta = {
    actor: "user",
    actorReason: targetName ? "tag-merge" : "tag-delete",
  } as const;
  const target = targetName ? (destination ?? sources[0]) : undefined;
  for (const row of saves) {
    let present = row.tags.some(isTarget);
    const tags = row.tags.flatMap((tag) => {
      if (!isSource(tag)) return [tag];
      if (!targetName || present) return [];
      present = true;
      return [targetName];
    });
    transactions.push({
      kind: "update",
      model: "save",
      id: row.id,
      before: { tags: row.tags },
      patch: { tags },
      meta,
    });
  }
  if (target && targetName && !destination) {
    transactions.push({
      kind: "update",
      model: "tag",
      id: target.id,
      patch: { name: targetName },
      before: target,
      meta,
    });
  }
  const removed = sources.filter((tag) => tag.id !== target?.id);
  const removedIds = new Set(removed.map((tag) => tag.id));
  const groups = new Set(
    memberships.flatMap((m) => (m.tagId === target?.id ? [m.groupId] : [])),
  );
  /** SQLite cascades tag deletion. Record memberships first so Undo recreates them after the tags. */
  for (const member of memberships) {
    if (!removedIds.has(member.tagId)) continue;
    transactions.push({
      kind: "delete",
      model: "tag_group_member",
      id: `${member.tagId}:${member.groupId}`,
      before: member,
      meta,
    });
    if (target && !groups.has(member.groupId)) {
      groups.add(member.groupId);
      transactions.push({
        kind: "create",
        model: "tag_group_member",
        id: `${target.id}:${member.groupId}`,
        data: { ...member, tagId: target.id },
        meta,
      });
    }
  }
  for (const tag of removed) {
    transactions.push({
      kind: "delete",
      model: "tag",
      id: tag.id,
      before: tag,
      meta,
    });
  }
  return transactions;
}
