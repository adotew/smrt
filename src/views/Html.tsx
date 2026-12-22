import { useState } from "react";
import { useFileChange } from "../lib/library.ts";

export default function Html({ path }: { path: string }) {
  // Served by the smrt-file protocol in main.ts, or by webServer.ts, so the page's relative links resolve within the library.
  const src = `${window.smrt.fileBase}library/${path.split(/[\\/]/).filter(Boolean).map(encodeURIComponent).join("/")}`;
  // The app never writes pages, so any change is an agent's and the page reloads.
  const [version, setVersion] = useState(0);
  useFileChange([path], () => setVersion((n) => n + 1));
  return (
    <div className="markdown">
      {/* Without allow-same-origin the page can't reach window.smrt in the app. */}
      <iframe
        key={version}
        className="html-page"
        title={path.split(/[\\/]/).pop()}
        sandbox="allow-scripts allow-forms allow-popups allow-modals"
        src={src}
      ></iframe>
    </div>
  );
}
