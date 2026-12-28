import { mainEmbedsSaveText } from "@shared/text-embedding-host";
import { loadAppInfo } from "@/shared/lib/app-info";

let inMain: boolean | null = null;

/** Asks once which process builds Save text vectors on this computer. */
export async function loadTextEmbeddingHost(): Promise<boolean> {
  if (inMain !== null) return inMain;
  const { platform, arch } = await loadAppInfo();
  inMain = mainEmbedsSaveText(platform, arch);
  return inMain;
}

/** False until asked, so a window that hasn't heard yet builds nothing twice: the sweep asks before its first scan. */
export function mainEmbedsText(): boolean {
  return inMain === true;
}
