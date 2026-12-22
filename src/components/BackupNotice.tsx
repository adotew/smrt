import { useEffect, useState } from "react";
import type { BackupState } from "../../electron/backup.ts";
import Icon from "./Icon.tsx";

const day = (date: string) => new Date(date).toLocaleDateString("en-GB", { day: "numeric", month: "long" });

/** Says when the web app's server has stopped backing up the library, as nobody would notice until they need one. */
export default function BackupNotice() {
  const [backup, setBackup] = useState<BackupState | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    // Saves report a server that can't be reached.
    const check = () => window.smrt.readBackup?.().then(setBackup, () => {});
    check();
    const timer = setInterval(check, 60 * 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  if (!backup?.overdue || dismissed) return null;
  return (
    <div className="backup-notice floating" role="status">
      {backup.last ? `Smrt hasn’t been backed up since ${day(backup.last)}` : "Smrt hasn’t been backed up yet"}
      <button type="button" aria-label="Dismiss" onClick={() => setDismissed(true)}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
