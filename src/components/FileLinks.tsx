import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Extension } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion, { exitSuggestion, type SuggestionProps } from "@tiptap/suggestion";
import FileIcon from "./FileIcon.tsx";
import { allFiles, fileType, store } from "../lib/library.ts";
import { linkLabel, relativeLink } from "../lib/links.ts";

type File = ReturnType<typeof allFiles>[number];
type Menu = { items: File[]; index: number; x: number; y: number; above: boolean; run: (file: File) => void };

const key = new PluginKey("fileLinks");
const LIMIT = 30;

function matchFiles(query: string, current: string) {
  const q = query.toLowerCase();
  const { library, recent } = store.get();
  const rank = (path: string) => (recent.includes(path) ? recent.indexOf(path) : recent.length);
  return allFiles(library)
    .filter((file) => file.path !== current && `${file.folder}/${file.name}`.toLowerCase().includes(q))
    .sort((a, b) => rank(a.path) - rank(b.path) || Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)))
    .slice(0, LIMIT);
}

export function useFileLinks(path: string | undefined) {
  const [menu, setMenuState] = useState<Menu | null>(null);
  const menuRef = useRef(menu);
  const element = useRef<HTMLDivElement>(null);
  const setMenu = (next: Menu | null) => {
    menuRef.current = next;
    setMenuState(next);
  };
  const latest = useRef(path);
  latest.current = path;

  useEffect(() => {
    element.current?.querySelector(".selected")?.scrollIntoView({ block: "nearest" });
  }, [menu?.index]);

  function show(props: SuggestionProps<File, File>) {
    const rect = props.clientRect?.();
    if (!rect) return setMenu(null);
    const above = rect.bottom + 320 > window.innerHeight;
    setMenu({
      items: props.items,
      index: 0,
      x: rect.left,
      y: above ? window.innerHeight - rect.top + 6 : rect.bottom + 6,
      above,
      run: props.command,
    });
  }

  const extension = Extension.create({
    name: "fileLinks",
    addProseMirrorPlugins() {
      return [
        Suggestion<File, File>({
          editor: this.editor,
          pluginKey: key,
          char: "[[",
          allowSpaces: true,
          allow: ({ state, range }) =>
            !!latest.current && !state.doc.resolve(range.from).parent.type.spec.code && !state.doc.textBetween(range.from, range.to).includes("]"),
          items: ({ query }) => (latest.current ? matchFiles(query, latest.current) : []),
          command: ({ editor, range, props: file }) => {
            const href = relativeLink(latest.current!, file.path);
            editor
              .chain()
              .focus()
              .deleteRange(range)
              .insertContent([
                { type: "text", text: linkLabel(file.name), marks: [{ type: "link", attrs: { href } }] },
                { type: "text", text: " " },
              ])
              .run();
          },
          render: () => ({
            onStart: show,
            onUpdate: show,
            onExit: () => setMenu(null),
            onKeyDown: ({ event, view }) => {
              const menu = menuRef.current;
              if (!menu) return false;
              const { items, index } = menu;
              if (event.key === "Escape") exitSuggestion(view, key);
              else if (!items.length) return false;
              else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                const step = event.key === "ArrowDown" ? 1 : -1;
                setMenu({ ...menu, index: (index + step + items.length) % items.length });
              } else if (event.key === "Enter" || event.key === "Tab") menu.run(items[index]);
              else return false;
              return true;
            },
          }),
        }),
      ];
    },
  });

  const rendered =
    menu &&
    createPortal(
      <div
        className="slash-menu file-menu"
        role="listbox"
        ref={element}
        style={{ left: menu.x, top: menu.above ? undefined : menu.y, bottom: menu.above ? menu.y : undefined }}
      >
        <div className="menu-heading">Link to File</div>
        {!menu.items.length && <div className="menu-empty">No files found</div>}
        {menu.items.map((file, i) => (
          <button
            key={file.path}
            role="option"
            aria-selected={i === menu.index}
            className={i === menu.index ? "selected" : undefined}
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => i !== menu.index && setMenu({ ...menu, index: i })}
            onClick={() => menu.run(file)}
          >
            <span className="block-icon">
              <FileIcon type={fileType(file.path)} />
            </span>
            <span className="file-name">{linkLabel(file.name)}</span>
            <span className="hint">{file.folder}</span>
          </button>
        ))}
      </div>,
      document.body,
    );

  return { extension, menu: rendered };
}
