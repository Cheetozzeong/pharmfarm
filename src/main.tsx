import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ToastProvider } from "./Toast";
import "./styles.css";
import "./CmsReadability.css";
import "./CmsDashboard.css";
import "./CmsLists.css";
import "./CmsDetails.css";
import "./CmsReceiptDetail.css";
import "./CmsDetailHierarchy.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ToastProvider>
      <App />
    </ToastProvider>
  </React.StrictMode>,
);
