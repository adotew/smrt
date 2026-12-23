import { useState } from "react";
import { useFileChange } from "../lib/library.ts";

export default function Html({ path }: { path: string }) {
  const src = `${window.smrt.fileBase}library/${path.split(/[\\/]/).filter(Boolean).map(encodeURIComponent).join("/")}`;
  const [version, setVersion] = useState(0);
  useFileChange([path], () => setVersion((n) => n + 1));
  return (
    <div className="markdown">
      <iframe
        key={version}
        className="html-page"
        title={path.split(/[\\/]/).pop()}
        sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals"
        src={src}
      ></iframe>
    </div>
  );
}
