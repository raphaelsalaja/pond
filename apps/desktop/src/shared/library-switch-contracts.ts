export interface LibrarySwitchTarget {
  name: string;
  icon: string | null;
}

export type LibrarySwitchEvent =
  | {
      phase: "opening";
      library: LibrarySwitchTarget;
      waiting: "transfer" | null;
    }
  /** iCloud Drive is still downloading the files the index is built from. */
  | {
      phase: "downloading";
      library: LibrarySwitchTarget;
      downloaded: number;
      total: number;
    }
  | { phase: "failed"; library: LibrarySwitchTarget; error: string };
