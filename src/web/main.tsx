// First, so window.smrt exists before the views read it.
import "./bridge.ts";
import "streamdown/styles.css";
import "../styles/tailwind.css";
import { createRoot } from "react-dom/client";
import Web from "./Web.tsx";

createRoot(document.body).render(<Web />);
