import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import { installOverlayScrollbars } from "./utils/overlayScrollbars";
import { installTooltips } from "./utils/tooltips";

installOverlayScrollbars();
installTooltips();

document.addEventListener("contextmenu", event => {
  if (!(event.target instanceof Element && event.target.closest("input, textarea"))) event.preventDefault();
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
