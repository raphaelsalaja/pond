import { FEATURES } from "../../content/home";
import { SectionHeading } from "../section-heading";
import { Tile, Tiles } from "../tiles";
import {
  CanvasesTile,
  DownloadsTile,
  InboxTile,
  ProcessingTile,
} from "./tiles";
import styles from "./styles.module.css";

/** What Pond does, under one heading, as four cells: a small piece of the app over its name and one sentence. */
export function FeatureCards() {
  return (
    <section
      className={`${styles.section} ruled`}
      aria-labelledby="features-title"
    >
      <SectionHeading
        id="features-title"
        label="Your Library"
        {...FEATURES.heading}
      />
      <Tiles>
        <Tile art={<ProcessingTile />} {...FEATURES.processing} />
        <Tile art={<InboxTile />} {...FEATURES.inbox} />
        <Tile art={<DownloadsTile />} {...FEATURES.downloads} />
        <Tile art={<CanvasesTile />} {...FEATURES.canvases} />
      </Tiles>
    </section>
  );
}
