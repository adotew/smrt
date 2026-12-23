import { useEffect, useRef, useState } from "react";
import { Switch } from "@/components/ui/switch";
import { Button } from "./ui/button.tsx";

const api = window.smrt;

function SettingsFields() {
  const [invertPDFs, setInvertPDFs] = useState<boolean | null>(null);
  useEffect(() => {
    api.readInvertPDFs().then(setInvertPDFs);
  }, []);
  return (
    <label className="flex items-center justify-between gap-6">
      <span>Invert PDFs in Dark Mode</span>
      {invertPDFs !== null && (
        <Switch
          checked={invertPDFs}
          onCheckedChange={(checked) => {
            setInvertPDFs(checked);
            api.setInvertPDFs(checked);
          }}
        />
      )}
    </label>
  );
}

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
