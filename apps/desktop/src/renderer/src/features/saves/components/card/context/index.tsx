import { createContext, use } from "react";
import type { ReactNode } from "react";

interface LibraryCardCallbacks {
  onClick: (id: string, e: React.MouseEvent) => void;
  onAuxClick: (id: string, e: React.MouseEvent) => void;
  onDoubleClick: (id: string) => void;
  /** Cards show a selection circle only when the collection can select. */
  onPick?: (id: string, e: React.MouseEvent) => void;
}

const CallbacksContext = createContext<LibraryCardCallbacks | null>(null);

export function useLibraryCardCallbacks(): LibraryCardCallbacks {
  const ctx = use(CallbacksContext);
  if (!ctx) {
    throw new Error("SaveCard must be rendered inside <LayoutSwitcher>");
  }
  return ctx;
}

const MultiSelectContext = createContext(false);

export function useMultiSelectActive(): boolean {
  return use(MultiSelectContext);
}

const FadeTrashedContext = createContext(false);

/** Whether a trashed Save is on its way out of this collection, so its card fades. */
export function useFadeTrashed(): boolean {
  return use(FadeTrashedContext);
}

interface ProviderProps {
  callbacks: LibraryCardCallbacks;
  multiSelectActive: boolean;
  fadeTrashed?: boolean;
  children: ReactNode;
}

export function LibraryGridProvider({
  callbacks,
  multiSelectActive,
  fadeTrashed = false,
  children,
}: ProviderProps) {
  return (
    <CallbacksContext value={callbacks}>
      <MultiSelectContext value={multiSelectActive}>
        <FadeTrashedContext value={fadeTrashed}>{children}</FadeTrashedContext>
      </MultiSelectContext>
    </CallbacksContext>
  );
}
