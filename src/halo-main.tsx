import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/theme.css";
import { HaloOverlayApp } from "./components/HaloOverlayApp";

createRoot(document.getElementById("halo-root")!).render(
  <StrictMode>
    <HaloOverlayApp />
  </StrictMode>,
);
