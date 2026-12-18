import { createTagOperations } from "./tag-operations";
import type { TagClient } from "./tag-operations";

const client: TagClient = {
  async create(kind, name) {
    await window.pond.query(
      kind === "group" ? "tagGroups.create" : "tags.create",
      { name },
    );
  },
  async rename(kind, from, to) {
    await window.pond.query(
      kind === "group" ? "tagGroups.rename" : "tags.rename",
      { from, to },
    );
  },
  async deleteTags(name) {
    const result = await window.pond.query("tags.delete", { name });
    if (!result.ok) throw new Error(result.error);
  },
  async merge(from, to) {
    const result = await window.pond.query("tags.merge", { from, to });
    if (!result.ok) throw new Error(result.error);
  },
  async addToGroup(tag, group) {
    await window.pond.query("tagGroups.addTags", { tags: [tag], group });
  },
  async removeFromGroup(tag, group) {
    await window.pond.query("tagGroups.removeTag", { tag, group });
  },
};

export const tagOperations = createTagOperations(client);
