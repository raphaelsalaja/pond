import { useMemo } from "react";
import type { ReactNode } from "react";
import { GridView } from "@/features/library/components/layouts/grid-view";
import { JustifiedView } from "@/features/library/components/layouts/justified";
import { ListView } from "@/features/library/components/layouts/list-view";
import { WaterfallView } from "@/features/library/components/layouts/waterfall";
import type { ViewMode } from "@/features/library/types";
import { LibraryGridProvider } from "@/features/saves";
import type { Save } from "@/features/saves/types";

interface LayoutSwitcherProps {
  viewMode: ViewMode;
  saves: ReadonlyArray<Save>;
  /** Packed as their own block above `saves`, in the same collection, with `divider` between the two. */
  lead?: ReadonlyArray<Save>;
  divider?: ReactNode;
  /** Packed last, under a Related heading. */
  related?: ReadonlyArray<Save>;
  multiSelectActive: boolean;
  /** Off in the Trash, where a trashed Save is at home. */
  fadeTrashed: boolean;
  onClick: (id: string, e: React.MouseEvent) => void;
  onPick: (id: string, e: React.MouseEvent) => void;
  onAuxClick: (id: string, e: React.MouseEvent) => void;
  onDoubleClick: (id: string) => void;
  /** Saves in this collection that haven't loaded yet. The grid keeps room for them, so the scrollbar covers the whole list. */
  remaining?: number;
  /** `jumped` is true once the viewport is past every loaded Save. */
  onEndReached?: (jumped: boolean) => void;
}

export function LayoutSwitcher(props: LayoutSwitcherProps) {
  const {
    viewMode,
    saves,
    lead,
    divider,
    related,
    multiSelectActive,
    fadeTrashed,
    onClick,
    onPick,
    onAuxClick,
    onDoubleClick,
    remaining,
    onEndReached,
  } = props;

  const callbacks = useMemo(
    () => ({ onClick, onPick, onAuxClick, onDoubleClick }),
    [onClick, onPick, onAuxClick, onDoubleClick],
  );
  const sections = {
    saves,
    lead,
    divider,
    related,
    remaining,
    onEndReached,
  };

  return (
    <LibraryGridProvider
      callbacks={callbacks}
      multiSelectActive={multiSelectActive}
      fadeTrashed={fadeTrashed}
    >
      {viewMode === "justified" ? (
        <JustifiedView {...sections} />
      ) : viewMode === "waterfall" ? (
        <WaterfallView {...sections} />
      ) : viewMode === "list" ? (
        <ListView {...sections} />
      ) : (
        <GridView {...sections} />
      )}
    </LibraryGridProvider>
  );
}
