import { Button, Dialog } from "@pond/ui";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { encode } from "uqr";
import { errorCopy } from "@/shared/lib/error-copy";
import styles from "./styles.module.css";

/** A QR code drawn as one path of its dark modules, `size` modules across. */
interface PairingCode {
  size: number;
  path: string;
}

/** One path of every dark module, so the code stays sharp at any size. */
function modulesPath(link: string): PairingCode {
  const { size, data } = encode(link, { ecc: "M", border: 0 });
  let path = "";
  data.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) path += `M${x} ${y}h1v1h-1z`;
    });
  });
  return { size, path };
}

/**
 * Shows a code the iPhone camera opens Pond with. It holds the bucket's keys and the Library
 * key, so it's fetched when the dialog opens and dropped when it closes.
 */
export function PairDialog({ onClose }: { onClose: () => void }) {
  const pairing = useQuery({
    queryKey: ["library-sync-pairing"],
    queryFn: () => window.pond.query("librarySync.pairing", {}),
    gcTime: 0,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  const link = pairing.data?.ok ? pairing.data.link : null;
  const code = useMemo(() => (link ? modulesPath(link) : null), [link]);

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop />
        <Dialog.Popup>
          <Dialog.Header>
            <Dialog.Title>Add iPhone</Dialog.Title>
          </Dialog.Header>
          <Dialog.Content className={styles.content}>
            <Dialog.Description>
              Point your iPhone&apos;s camera at this code, then tap Open in
              Pond. Anyone who scans it can open this Library, so show it only
              to your own phone.
            </Dialog.Description>
            {code ? (
              <div className={styles.pairing} data-theme="light">
                <svg
                  className={styles.qr}
                  viewBox={`-2 -2 ${code.size + 4} ${code.size + 4}`}
                  role="img"
                  aria-label="Pairing Code"
                >
                  <path d={code.path} />
                </svg>
              </div>
            ) : pairing.isError || pairing.data?.ok === false ? (
              <Dialog.Description role="alert" data-error>
                {pairing.isError
                  ? errorCopy(
                      pairing.error,
                      "Couldn't make the code. Try again.",
                    )
                  : "Turn on sync first, then add your iPhone."}
              </Dialog.Description>
            ) : (
              <div className={styles.pairing} aria-busy="true" />
            )}
          </Dialog.Content>
          <Dialog.Footer>
            <Button type="button" onClick={onClose}>
              Done
            </Button>
          </Dialog.Footer>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
