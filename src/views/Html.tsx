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
        // Sites it opens in a new tab aren't sandboxed; the library's own pages still are, by the server.
        sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals"
        src={src}
      ></iframe>
    </div>
  );
}
