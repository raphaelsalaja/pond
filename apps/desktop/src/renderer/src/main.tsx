import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import "./app/boot-shell";
import { bootFirstPage } from "./features/library/state/first-page";
import { bootPool } from "./features/saves/state/bootstrap";
import "./styles.css";

void bootPool();
bootFirstPage();
if (import.meta.env.DEV) {
  void import("./dev/figma/bridge");
  void import("./dev/react-scan");
}

const root = document.getElementById("root");
if (!root) throw new Error("#root element missing");

createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
