import { usePrefs } from "@/shared/state/prefs";

/** The page zoom as a factor, so `1` is 100%. */
export function useInterfaceZoom(): number {
  const [{ interfaceZoom }] = usePrefs("window");
  return interfaceZoom / 100;
}
