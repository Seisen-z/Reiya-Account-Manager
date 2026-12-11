import React from "react";
import ReactDOM from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import "./index.css";
import App from "./App";
import UpdaterWindow, { type UpdaterInfo } from "./pages/UpdaterWindow";

const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);

// When Reiya is started as the update window (see updater.rs) show only that; otherwise the app.
invoke<UpdaterInfo | null>("updater_mode")
  .catch(() => null)
  .then(info => {
    root.render(
      <React.StrictMode>
        {info ? <UpdaterWindow info={info} /> : <App />}
      </React.StrictMode>,
    );
  });
