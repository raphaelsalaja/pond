import { errorCopy } from "@/shared/lib/error-copy";
import { notify } from "@/shared/lib/toast";

/** Copies setup text, and says so with a toast when the clipboard refuses it. */
export async function copySetupText(
  text: string,
  failure: string,
): Promise<boolean> {
  let description: string;
  try {
    const result = await window.pond.query("clipboard.writeText", { text });
    if (result.ok) return true;
    description = result.error;
  } catch (error) {
    description = errorCopy(error, "Try again.");
  }
  notify({ id: "mcp-copy", title: failure, description });
  return false;
}
