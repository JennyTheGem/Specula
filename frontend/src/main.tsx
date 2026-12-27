import "./components/beyond/index.css";
import "./app.css";
import "./i18n";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";

import App from "./App";

// App has the routes. This router can hold a page back that has unsaved changes.
const router = createBrowserRouter([{ path: "*", element: <App /> }]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {/* A new page and a new session then show in one go. */}
    <RouterProvider router={router} useTransitions={false} />
  </StrictMode>,
);
