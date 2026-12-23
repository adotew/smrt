import "./bridge.ts";
import "pdfjs-dist/web/pdf_viewer.css";
import "streamdown/styles.css";
import "../styles/tailwind.css";
import { lazy, Suspense, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";

const App = lazy(() => import("../App.tsx"));
const Phone = lazy(() => import("./Web.tsx"));

window.addEventListener("vite:preloadError", () => location.reload());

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
