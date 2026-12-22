import { useEffect, useState } from "react";
import type { Theme } from "../../electron/main.ts";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

const api = window.smrt;

/** Settings' own window in the desktop app. */
export default function Settings() {
  return (
    <main className="flex flex-1 flex-col justify-center gap-5 px-8 text-(--foreground)">
      <SettingsFields />
    </main>
  );
}

export function SettingsFields() {
  const [theme, setTheme] = useState<Theme | null>(null);
  const [invertPDFs, setInvertPDFs] = useState<boolean | null>(null);

  useEffect(() => {
    (async () => {
      // Browsers set light or dark themselves.
      if (api.desktop) setTheme(await api.readTheme());
      setInvertPDFs(await api.readInvertPDFs());
    })();
  }, []);

  return (
    <>
      {api.desktop && (
        <div className="flex items-center justify-between gap-6">
          <span>Appearance</span>
          {theme && (
            <ToggleGroup
              type="single"
              variant="outline"
              size="sm"
              spacing={0}
              value={theme}
              onValueChange={(value) => {
                if (!value) return;
                setTheme(value as Theme);
                api.setTheme(value as Theme);
              }}
            >
              <ToggleGroupItem value="system">System</ToggleGroupItem>
              <ToggleGroupItem value="light">Light</ToggleGroupItem>
              <ToggleGroupItem value="dark">Dark</ToggleGroupItem>
            </ToggleGroup>
          )}
        </div>
      )}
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
    </>
  );
}
