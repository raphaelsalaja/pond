import { cn, Loader } from "@pond/ui";
import styles from "./styles.module.css";

type UnloadedRoomProps = React.ComponentPropsWithRef<"div">;

/** Fills the room kept for items that haven't loaded yet, so a jump into it reads as loading instead of empty. */
export function UnloadedRoom({ className, ...props }: UnloadedRoomProps) {
  return (
    <div className={cn(styles.room, className)} aria-hidden="true" {...props}>
      <Loader.Spinner className={styles.spinner} />
    </div>
  );
}
