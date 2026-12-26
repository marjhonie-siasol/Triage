import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { App } from "./App";
import { applySettingsToDocument, loadSettings } from "./lib/settings";

if (new URLSearchParams(window.location.search).get("view") === "pill") {
  document.documentElement.dataset.view = "pill";
}
applySettingsToDocument(loadSettings());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
