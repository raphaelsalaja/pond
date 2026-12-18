import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { TrayPanel } from "./app/tray-panel";
import "./app/boot-shell";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("#root element missing");
createRoot(root).render(
  <StrictMode>
    <TrayPanel />
  </StrictMode>,
);
