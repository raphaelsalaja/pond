import { McpServer } from "@modelcontextprotocol/server";
import {
  memorySkillFiles,
  SkillsExtension,
} from "@modelcontextprotocol/server/ext/skills";
import type { SkillCatalog } from "@modelcontextprotocol/server/ext/skills";
import { registerExcerptResources, registerExcerptTools } from "./excerpts";
import { registerMemoryResources, registerMemoryTools } from "./memory";
import type { MemoryRoute } from "./memory-client";
import { registerPondPrompts } from "./prompts";
import { registerPondResources } from "./resources";
import { POND_INSTRUCTIONS, POND_SKILL, POND_SKILL_NAME } from "./skill";
import { registerPondTools } from "./tools";

export function loadPondSkills(): Promise<SkillCatalog> {
  return SkillsExtension.load(
    memorySkillFiles({ [`${POND_SKILL_NAME}/SKILL.md`]: POND_SKILL }),
  );
}

export function createPondServer(
  version: string,
  skills?: SkillCatalog,
  /** Where `remember` sends writes; tests pass their own instead of Pond's socket. */
  memoryRoute?: MemoryRoute,
): McpServer {
  const server = new McpServer(
    { name: "pond", title: "Pond", version },
    { instructions: POND_INSTRUCTIONS },
  );
  registerPondTools(server);
  registerMemoryTools(server, memoryRoute);
  registerExcerptTools(server);
  registerPondResources(server);
  registerMemoryResources(server);
  registerExcerptResources(server);
  registerPondPrompts(server);
  skills?.attach(server);
  return server;
}
