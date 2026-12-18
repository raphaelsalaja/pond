import { useMemo } from "react";
import type { ReactNode } from "react";
import { SavePackedGrid } from "@/features/library/components/layouts/packed-grid";
import { packJustified } from "@/features/library/components/layouts/packing";
import { useLibrarySaveGap } from "@/features/library/components/layouts/save-gap";
import { useGridMin } from "@/features/library/hooks/use-grid-min";
import { chromeHeightFor } from "@/features/library/lib/library-chrome";
import { useDeferredGridWidth } from "@/features/library/state/shell-state";
import {
  useDisplayPrefs,
  useItemInfo,
  useMediaPickOptions,
} from "@/features/saves";
import { layoutAspectFor, useAspectVersion } from "@/features/saves/media";
import type { Save } from "@/features/saves/types";

interface JustifiedViewProps {
  saves: ReadonlyArray<Save>;
  lead?: ReadonlyArray<Save>;
  divider?: ReactNode;
  related?: ReadonlyArray<Save>;
  remaining?: number;
  onEndReached?: (jumped: boolean) => void;
}

export function JustifiedView({
  saves,
  lead,
  divider,
  related,
  remaining,
  onEndReached,
}: JustifiedViewProps) {
  const width = useDeferredGridWidth();
  const targetHeight = useGridMin();
  const gap = useLibrarySaveGap();
  const prefs = useDisplayPrefs();
  const itemInfo = useItemInfo();
  const chromeHeight = chromeHeightFor(prefs, itemInfo.visible);
  const aspectVersion = useAspectVersion();
  const pickOpts = useMediaPickOptions();

  const packs = useMemo(() => {
    void aspectVersion;
    const pack = (list: ReadonlyArray<Save>) =>
      packJustified(
        list.map((save) => ({
          id: save.id,
          aspect: layoutAspectFor(save, pickOpts),
        })),
        width,
        targetHeight,
        gap,
        chromeHeight,
      );
    return {
      rest: pack(saves),
      lead: lead?.length ? pack(lead) : undefined,
      related: related?.length ? pack(related) : undefined,
    };
  }, [
    saves,
    lead,
    related,
    width,
    targetHeight,
    gap,
    chromeHeight,
    aspectVersion,
    pickOpts,
  ]);

  return (
    <SavePackedGrid
      layout="justified"
      items={packs.rest.items}
      totalHeight={packs.rest.totalHeight}
      lead={packs.lead}
      divider={divider}
      related={packs.related}
      remaining={remaining}
      onEndReached={onEndReached}
    />
  );
}
