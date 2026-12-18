import { useEffect } from "react";
import { reloadForInterfaceLocale } from "@/shared/lib/interface-locale";

export function InterfaceLocaleBridge() {
  useEffect(
    () => window.pond.onInterfaceLocaleChange(reloadForInterfaceLocale),
    [],
  );
  return null;
}
