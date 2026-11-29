import type { Metadata } from "next";
import { getLatestRelease } from "@/lib/release";
import { getMerges, getRepoStats } from "@/lib/repo";
import { scriptJson, softwareApplication } from "@/lib/structured-data";
import { Ai } from "./components/ai";
import { Closing } from "./components/closing";
import { Community } from "./components/community";
import { FeatureCards } from "./components/feature-cards";
import { Footer } from "./components/footer";
import { Hero } from "./components/hero";
import { SiteNav } from "./components/site-nav";
import { Sounds } from "./components/sounds";
import { Sources } from "./components/sources";
import { Splash } from "./components/splash";
import { UsedBy } from "./components/used-by";
import styles from "./styles.module.css";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

/** An empty band between two sections, ruled at the top, as Firecrawl spaces theirs. */
function Gap() {
  return <div className={`${styles.gap} ruled`} aria-hidden />;
}

export default async function Page() {
  const [release, stats, merges] = await Promise.all([
    getLatestRelease(),
    getRepoStats(),
    getMerges(),
  ]);
  return (
    <>
      <script
        type="application/ld+json"
        // oxlint-disable-next-line react/no-danger -- JSON-LD from our own data, `<` escaped
        dangerouslySetInnerHTML={{
          __html: scriptJson(softwareApplication(release)),
        }}
      />
      <Splash />
      <Sounds />
      <SiteNav release={release} />
      <div className="framed">
        <main id="content" className={styles.page}>
          <Hero release={release} />
          <UsedBy />
          <div className={styles.sections}>
            <Gap />
            <FeatureCards />
            <Gap />
            <Sources />
            <Gap />
            <Ai />
            <Gap />
            <Community stats={stats} merges={merges} />
            <Gap />
            <Closing release={release} />
          </div>
        </main>
        <Footer />
      </div>
    </>
  );
}
