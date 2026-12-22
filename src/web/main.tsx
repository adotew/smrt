// First, so window.smrt exists before the views read it.
import "./bridge.ts";
import "pdfjs-dist/web/pdf_viewer.css";
import "streamdown/styles.css";
import "../styles/tailwind.css";
import { lazy, Suspense, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";

// Loaded as needed, so phones don't wait for the desktop's interface.
const App = lazy(() => import("../App.tsx"));
const Phone = lazy(() => import("./Web.tsx"));

// After an update on the server, a page opened before it asks for files that are gone.
window.addEventListener("vite:preloadError", () => location.reload());

// The height keeps phones held sideways on the phone's interface.
const wide = matchMedia("(min-width: 700px) and (min-height: 500px)");
const subscribe = (listener: () => void) => {
  wide.addEventListener("change", listener);
  return () => wide.removeEventListener("change", listener);
};

function Root() {
  const isWide = useSyncExternalStore(subscribe, () => wide.matches);
  return <Suspense>{isWide ? <App /> : <Phone />}</Suspense>;
}

createRoot(document.body).render(<Root />);
