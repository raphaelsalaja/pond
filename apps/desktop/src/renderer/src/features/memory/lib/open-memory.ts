import { getAppHistory } from "@/shared/lib/app-router";

export function openMemory(): void {
  getAppHistory()?.push("/memory");
}
