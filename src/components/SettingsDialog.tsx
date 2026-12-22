import { useEffect, useRef } from "react";
import { SettingsFields } from "../views/Settings.tsx";
import { Button } from "./ui/button.tsx";

/** Settings on the web, where they can't have a window of their own. */
export default function SettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) dialog.current!.showModal();
  }, [open]);
  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
    >
      <form method="dialog">
        <h2>Settings</h2>
        <div className="mb-5 flex flex-col gap-4 text-[13px]">{open && <SettingsFields />}</div>
        <div className="buttons">
          <Button type="submit" size="sm">
            Done
          </Button>
        </div>
      </form>
    </dialog>
  );
}
