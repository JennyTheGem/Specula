import "./components/beyond/index.css";
import "./app.css";
import "./i18n";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";

import App from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {/* A new page and a new session then show in one go. */}
    <BrowserRouter useTransitions={false}>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
