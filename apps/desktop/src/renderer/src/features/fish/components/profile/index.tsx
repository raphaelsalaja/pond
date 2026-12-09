import { IconPlus, IconTag } from "@pond/icons";
import { Button, Switch } from "@pond/ui";
import type {
  FishLearn,
  FishRoutine,
  FishSummary,
} from "@shared/fish-contracts";
import { useEffect, useId, useRef, useState } from "react";
import { InspectorTextField } from "@/shared/components/inspector-text-field";
import type { InspectorDrafts } from "@/shared/components/inspector-text-field";
import { FolderIcon } from "@/shared/lib/folder-icons";
import { updateFish } from "../../lib/menu";
import { fish as fishStore, useFish, useFishEditingId } from "../../state/fish";
import { FishAppearance } from "./appearance";
import { FishPane } from "./pane";
import { RoutineList } from "./routine-list";
import { FishSelect } from "./select";
import styles from "./styles.module.css";

export interface FishProfileFolder {
  id: string;
  name: string;
  parentId?: string | null;
  color?: string | null;
}

interface FishProfileProps {
  fishId: string;
  folders: ReadonlyArray<FishProfileFolder>;
  tagNames: ReadonlyArray<string>;
  onClose: () => void;
  onNewRoutine?: () => void;
  onEditRoutine?: (routine: FishRoutine) => void;
}

export function FishProfile({
  fishId,
  folders,
  tagNames,
  onClose,
  onNewRoutine,
  onEditRoutine,
}: FishProfileProps) {
  const target = useFish(fishId);
  const [drafts] = useState<InspectorDrafts>(() => new Map());
  const editingId = useFishEditingId();
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editingId !== fishId) return;
    const frame = requestAnimationFrame(() => {
      nameRef.current?.focus();
      nameRef.current?.select();
      fishStore.finishEditing();
    });
    return () => cancelAnimationFrame(frame);
  }, [editingId, fishId]);

  if (!target) return null;
  return (
    <section className={styles.root} aria-label={target.name}>
      <FishPane.Header onClose={onClose} />
      <FishPane.Body>
        <div className={styles.hero}>
          <FishAppearance fish={target} />
          <InspectorTextField
            className={styles.name}
            inputRef={nameRef}
            drafts={drafts}
            cacheKey={`${target.id}:name`}
            label="Name"
            value={target.name}
            variant="borderless"
            appearance="bare"
            size="md"
            maxLength={40}
            commit={async (value) => {
              const name = value.trim();
              if (!name) throw new Error("Give this fish a name.");
              await fishStore.update(target.id, { name });
            }}
          />
        </div>
        <Details
          fish={target}
          drafts={drafts}
          onNewRoutine={onNewRoutine}
          onEditRoutine={onEditRoutine}
        />
        <Scope fish={target} folders={folders} tagNames={tagNames} />
        <Learning fish={target} />
      </FishPane.Body>
    </section>
  );
}

function Details({
  fish,
  drafts,
  onNewRoutine,
  onEditRoutine,
}: {
  fish: FishSummary;
  drafts: InspectorDrafts;
  onNewRoutine?: () => void;
  onEditRoutine?: (routine: FishRoutine) => void;
}) {
  const instructionsId = useId();
  const routinesId = useId();
  return (
    <>
      <section className={styles.note} aria-labelledby={instructionsId}>
        <h3 id={instructionsId} className={styles["note-title"]}>
          Instructions
        </h3>
        <InspectorTextField
          className={styles["note-field"]}
          drafts={drafts}
          cacheKey={`${fish.id}:instructions`}
          label="Instructions"
          value={fish.instructions}
          multiline
          variant="raised"
          padding="compact"
          maxLength={8000}
          placeholder="How it talks, what it cares about, and what it should never touch."
          commit={async (value) => {
            await fishStore.update(fish.id, { instructions: value.trim() });
          }}
        />
      </section>
      <section className={styles.note} aria-labelledby={routinesId}>
        <div className={styles["section-header"]}>
          <h3 id={routinesId} className={styles["note-title"]}>
            Routines
          </h3>
          {onNewRoutine ? (
            <Button
              icon
              variant="ghost"
              size="xs"
              aria-label="New Routine"
              onClick={onNewRoutine}
            >
              <IconPlus />
            </Button>
          ) : null}
        </div>
        <RoutineList fish={fish} onEditRoutine={onEditRoutine} />
      </section>
    </>
  );
}

function Scope({
  fish,
  folders,
  tagNames,
}: {
  fish: FishSummary;
  folders: ReadonlyArray<FishProfileFolder>;
  tagNames: ReadonlyArray<string>;
}) {
  const { folderIds, tags } = fish.scope;
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const folderItems = folders.map((folder) => ({
    value: folder.id,
    label: folder.name,
    crumb: folder.parentId ? byId.get(folder.parentId)?.name : undefined,
    icon: <FolderIcon color={folder.color} />,
  }));
  const tagItems = [...new Set([...tagNames, ...tags])].map((tag) => ({
    value: tag,
    label: tag,
    icon: <IconTag />,
  }));

  return (
    <>
      <FishSelect.Field
        noun="Folder"
        value={folderIds}
        items={folderItems}
        onChange={(next) =>
          updateFish(fish, { scope: { folderIds: next, tags } })
        }
      />
      <FishSelect.Field
        noun="Tag"
        value={tags}
        items={tagItems}
        onChange={(next) =>
          updateFish(fish, { scope: { folderIds, tags: next } })
        }
      />
    </>
  );
}

function LearnSwitch({
  label,
  description,
  checked,
  disabled,
  onCheckedChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  const descriptionId = useId();
  return (
    <div className={styles["learn-row"]}>
      <label className={styles["learn-text"]} htmlFor={id}>
        <span className={styles["learn-label"]}>{label}</span>
        <span id={descriptionId} className={styles["learn-description"]}>
          {description}
        </span>
      </label>
      <Switch.Root
        id={id}
        aria-describedby={descriptionId}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
      />
    </div>
  );
}

/** Off until the person turns it on. Learning from Saves needs a folder or tag, so it never reads the whole Library. */
function Learning({ fish }: { fish: FishSummary }) {
  const id = useId();
  const learn: FishLearn = fish.learn ?? { saves: false, chats: false };
  const scoped = fish.scope.folderIds.length > 0 || fish.scope.tags.length > 0;
  const set = (next: Partial<FishLearn>) =>
    updateFish(fish, { learn: { ...learn, ...next } });
  return (
    <section className={styles.note} aria-labelledby={id}>
      <h3 id={id} className={styles["note-title"]}>
        Memory
      </h3>
      <div className={styles.learn}>
        <LearnSwitch
          label="Learn from Saves"
          description={
            scoped
              ? "Keeps facts from Saves in its folders and tags."
              : "Choose a folder or tag first."
          }
          checked={learn.saves && scoped}
          disabled={!scoped}
          onCheckedChange={(saves) => set({ saves })}
        />
        <LearnSwitch
          label="Learn from Chats"
          description="Keeps facts from what you tell it."
          checked={learn.chats}
          onCheckedChange={(chats) => set({ chats })}
        />
      </div>
    </section>
  );
}
