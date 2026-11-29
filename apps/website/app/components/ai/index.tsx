import { AI } from "../../content/home";
import { SectionHeading } from "../section-heading";
import { Tile, Tiles } from "../tiles";
import { ChatTile, CliTile, FishTile, McpTile } from "./tiles";
import styles from "./styles.module.css";

/**
 * AI in Pond, as four cells under one heading: a fish's proposal, a chat with your Library,
 * your agent calling Pond over MCP, and the same search from the CLI.
 */
export function Ai() {
  return (
    <section className={`${styles.section} ruled`} aria-labelledby="ai-title">
      <SectionHeading
        id="ai-title"
        label="Artificial Intelligence"
        {...AI.heading}
      />
      <Tiles>
        <Tile art={<FishTile />} {...AI.fish} />
        <Tile art={<ChatTile />} {...AI.chat} />
        <Tile art={<McpTile />} {...AI.mcp} />
        <Tile art={<CliTile />} {...AI.cli} />
      </Tiles>
    </section>
  );
}
