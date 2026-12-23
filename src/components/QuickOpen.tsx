import { useEffect, useRef, useState } from "react";
import { defaultFilter } from "cmdk";
import { allFiles, fileType, useLibrary } from "../lib/library.ts";
import FileIcon from "./FileIcon.tsx";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";

const baseName = (name: string) => name.replace(/\.(pdf|md|cards|quiz|html)$/i, "");

export interface PaletteCommand {
  id: string;
  label: string;
  shortcut?: string;
}

const COMMAND_PREFIX = /^>\s*/;

export default function QuickOpen({
  open,
  commands,
  onClose,
  onOpen,
  onRun,
}: {
  open: "files" | "commands" | null;
  commands: PaletteCommand[];
  onClose: () => void;
  onOpen: (path: string) => void;
  onRun: (id: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { library, recent } = useLibrary();
  const [query, setQuery] = useState("");
  const [openedAs, setOpenedAs] = useState(open);
  if (open !== openedAs) {
    setOpenedAs(open);
    setQuery(open === "commands" ? ">" : "");
  }
  const showingCommands = COMMAND_PREFIX.test(query);

  useEffect(() => {
    const element = dialog.current!;
    if (open && !element.open) {
      element.showModal();
      element.querySelector("input")?.focus();
    } else if (!open && element.open) element.close();
  }, [open]);

  const rank = (path: string) => {
    const index = recent.indexOf(path);
    return index < 0 ? Infinity : index;
  };
  const files = showingCommands ? [] : allFiles(library).sort((a, b) => rank(a.path) - rank(b.path));

  function choose(action: () => void) {
    dialog.current!.close();
    action();
  }

  return (
    <dialog
      ref={dialog}
      className="quick-open"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
    >
      {open && (
        <Command
          loop
          label={showingCommands ? "Command Palette" : "Go to File"}
          filter={(value, search, keywords) => {
            const typed = search.replace(COMMAND_PREFIX, "");
            return typed ? defaultFilter(value, typed, keywords) : 1;
          }}
        >
          <CommandInput
            placeholder={showingCommands ? "Run a command…" : "Go to file, or type > for commands…"}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            <CommandEmpty>{showingCommands ? "No matching commands" : "No matching files"}</CommandEmpty>
            {showingCommands
              ? commands.map((command) => (
                  <CommandItem
                    key={command.id}
                    value={command.label}
                    className="rounded-lg data-selected:bg-(--hover)"
                    onSelect={() => choose(() => onRun(command.id))}
                  >
                    <span className="truncate">{command.label}</span>
                    {command.shortcut && <kbd className="shortcut">{command.shortcut}</kbd>}
                  </CommandItem>
                ))
              : files.map((file) => (
                  <CommandItem
                    key={file.path}
                    value={`${file.name} ${file.folder}`}
                    className="rounded-lg data-selected:bg-(--hover)"
                    onSelect={() => choose(() => onOpen(file.path))}
                  >
                    <FileIcon type={fileType(file.path)} size={16} />
                    <span className="truncate">{baseName(file.name)}</span>
                    <span className="ml-auto shrink-0 pl-3 text-xs text-muted-foreground">{file.folder}</span>
                  </CommandItem>
                ))}
          </CommandList>
        </Command>
      )}
    </dialog>
  );
}
