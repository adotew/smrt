import { Fragment, useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { Editor, Extension, isTextSelection, wrappingInputRule, type ChainedCommands } from "@tiptap/core";
import BubbleMenu from "@tiptap/extension-bubble-menu";
import Image from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Markdown as MarkdownExtension } from "@tiptap/markdown";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";
import Suggestion, { exitSuggestion, type SuggestionProps } from "@tiptap/suggestion";
import BlockHandle from "./BlockHandle.tsx";
import Icon, { type IconName } from "./Icon.tsx";
import { useFileLinks } from "./FileLinks.tsx";
import { visualView } from "./visualView.ts";
import LinkCard from "./LinkCard.tsx";
import TableControls, { tableMenu } from "./TableControls.tsx";
import { Callout, type CalloutIcon } from "../lib/callout.ts";
import { CodeBlock } from "../lib/codeBlock.ts";
import { BlockShortcuts, selectBlock } from "../lib/blocks.ts";
import { Details, DetailsContent, DetailsSummary } from "../lib/details.ts";
import { Visual } from "../lib/visual.ts";
import { imageFiles, pickImage, shrinkImage } from "../lib/image.ts";
import { allFiles, store } from "../lib/library.ts";
import { linkLabel, resolveLink } from "../lib/links.ts";
import { Symbols } from "../lib/symbols.ts";
import { TextColorMark, textColors, type TextColor, type TextColorChange } from "../lib/textColor.ts";

interface Block {
  title: string;
  icon: IconName;
  aliases: string;
  apply: (chain: ChainedCommands) => ChainedCommands;
  is?: [name: string, attributes?: Record<string, unknown>];
  picksImage?: boolean;
  hint?: string;
  linksFile?: boolean;
}

function calloutIcon(button: HTMLElement): CalloutIcon {
  const root = createRoot(button);
  return {
    show: (kind) => root.render(<Icon name={kind === "note" ? "info" : kind} size={18} />),
    remove: () => queueMicrotask(() => root.unmount()),
  };
}

const blocks: Block[] = [
  { title: "Text", icon: "text", aliases: "paragraph", apply: (c) => c.setParagraph(), is: ["paragraph"] },
  ...([1, 2, 3] as const).map((level) => ({
    title: `Heading ${level}`,
    icon: `heading${level}` as const,
    aliases: `h${level} title`,
   
    hint: "#".repeat(level),
    apply: (c: ChainedCommands) => c.setHeading({ level }),
    is: ["heading", { level }] as Block["is"],
  })),
  { title: "Bulleted List", icon: "list", aliases: "ul unordered", hint: "-", apply: (c) => c.toggleBulletList(), is: ["bulletList"] },
  {
    title: "Numbered List",
    icon: "numberedList",
    aliases: "ol ordered",
   
    hint: "1.",
    apply: (c) => c.toggleOrderedList(),
    is: ["orderedList"],
  },
  { title: "Checklist", icon: "checklist", aliases: "todo task", hint: "[]", apply: (c) => c.toggleTaskList(), is: ["taskList"] },
  {
    title: "Toggle",
    icon: "chevronRight",
    aliases: "details collapse",
   
    hint: ">",
    apply: (c) => c.setDetails(),
    is: ["detailsSummary", { level: 0 }],
  },
  ...([1, 2, 3] as const).map((level) => ({
    title: `Toggle Heading ${level}`,
    icon: "chevronRight" as const,
    aliases: `h${level} details collapse section`,
   
    hint: `${"#".repeat(level)} >`,
    apply: (c: ChainedCommands) => c.setHeading({ level }).setDetails(),
    is: ["detailsSummary", { level }] as Block["is"],
  })),
  { title: "Quote", icon: "quote", aliases: "blockquote", hint: '"', apply: (c) => c.setBlockquote(), is: ["blockquote"] },
  { title: "Callout", icon: "info", aliases: "note tip warning alert", apply: (c) => c.setCallout(), is: ["callout"] },
  { title: "Code Block", icon: "codeBlock", aliases: "pre", hint: "```", apply: (c) => c.setCodeBlock(), is: ["codeBlock"] },
  { title: "Divider", icon: "divider", aliases: "hr rule line", hint: "---", apply: (c) => c.setHorizontalRule() },
  { title: "Table", icon: "table", aliases: "grid", apply: (c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }) },
  { title: "Image", icon: "photo", aliases: "picture photo", apply: (c) => c, picksImage: true },
  { title: "Link to File", icon: "link", aliases: "page mention wiki", hint: "[[", apply: (c) => c.insertContent("[["), linksFile: true },
];
const turnIntoBlocks = blocks.filter((b) => b.is);

function matchBlocks(query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return blocks;
  const rank = (block: Block) => {
    const title = block.title.toLowerCase();
    if (title.startsWith(q)) return 0;
    if (title.split(" ").some((word) => word.startsWith(q))) return 1;
    if (block.aliases.split(" ").some((word) => word.startsWith(q))) return 2;
    return `${title} ${block.aliases}`.includes(q) ? 3 : -1;
  };
  return blocks
    .map((block) => ({ block, rank: rank(block) }))
    .filter((match) => match.rank >= 0)
    .sort((a, b) => a.rank - b.rank)
    .map((match) => match.block);
}
const slashKey = new PluginKey("slash");

const colorLabel = (name: TextColor | null) => (!name ? "Default" : name === "gray" ? "Grey" : name[0].toUpperCase() + name.slice(1));
const bubbleKey = new PluginKey("bubbleMenu");

type Slash = { items: Block[]; index: number; x: number; y: number; above: boolean; run: (block: Block) => void };

export interface MarkdownHandle {
  undo: () => void;
  redo: () => void;
}

const preventMouseDown = (event: { preventDefault: () => void }) => event.preventDefault();

export default function Markdown({
  ref,
  value,
  onchange,
  editable = true,
  autofocus = false,
  placeholder = "Type / for commands",
  className = "",
  blockHandles = false,
  filePath,
  onOpenFile,
  onerror,
}: {
  ref?: Ref<MarkdownHandle>;
  value: string;
  onchange?: (markdown: string) => void;
  editable?: boolean;
  autofocus?: boolean;
  placeholder?: string;
  className?: string;
  blockHandles?: boolean;
  filePath?: string;
  onOpenFile?: (path: string) => void;
  onerror: (error: unknown) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const [bubble] = useState(() => (editable ? Object.assign(document.createElement("div"), { className: "bubble-menu" }) : null));
  const slashMenu = useRef<HTMLDivElement>(null);
  const [slash, setSlashState] = useState<Slash | null>(null);
  const slashRef = useRef(slash);
  const setSlash = (next: Slash | null) => {
    slashRef.current = next;
    setSlashState(next);
  };
  const [toolbarMenu, setToolbarMenu] = useState<"turnInto" | "link" | "color" | null>(null);
  const [linkHref, setLinkHref] = useState("");
  const selecting = useRef(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const [, setRevision] = useState(0);
  const latest = useRef({ onchange, onerror, filePath, onOpenFile });
  latest.current = { onchange, onerror, filePath, onOpenFile };
  const fileLinks = useFileLinks(filePath);

  useEffect(() => {
    const instance = new Editor({
      element: element.current!,
      editable,
      autofocus,
      extensions: [
        StarterKit.configure({
          underline: false,
          link: { openOnClick: false },
          codeBlock: false,
          dropcursor: { color: false, width: 3, class: "drop-cursor" },
        }),
        TaskList,
        TaskItem.configure({ nested: true }),
        Image.configure({ allowBase64: true }),
        CodeBlock,
        Callout.configure({ icon: calloutIcon }),
        TableKit.configure({ table: { resizable: false } }),
        Details,
        DetailsSummary,
        DetailsContent,
        TextColorMark,
        Symbols,
        Visual.configure({ view: visualView }),
        MarkdownExtension,
        ...(editable
          ? [
              Extension.create({
                name: "placeholder",
                addProseMirrorPlugins: () => [
                  new Plugin({
                    props: {
                      decorations: ({ doc, selection: { $anchor } }) => {
                        const node = $anchor.parent;
                        if (!node.isTextblock || node.type.spec.code || node.childCount > 0 || $anchor.depth === 0) return null;
                        const text =
                          node.type.name === "heading" ? `Heading ${node.attrs.level}`
                          : node.type.name === "detailsSummary" ? (node.attrs.level ? `Toggle Heading ${node.attrs.level}` : "Toggle")
                          : placeholder;
                        return DecorationSet.create(doc, [
                          Decoration.node($anchor.before(), $anchor.after(), { class: "is-empty", "data-placeholder": text }),
                        ]);
                      },
                    },
                  }),
                ],
              }),
              BubbleMenu.configure({
                element: bubble!,
                pluginKey: bubbleKey,
                updateDelay: 0,
                shouldShow: ({ view, state }) => (view.hasFocus() || bubble!.contains(document.activeElement)) && canShowToolbar(state),
                options: { placement: "top-start", onHide: () => setToolbarMenu(null) },
              }),
              SlashCommand,
              fileLinks.extension,
              BlockShortcuts,
              Extension.create({
                name: "quoteShortcut",
                addInputRules() {
                  return [wrappingInputRule({ find: /^"\s$/, type: this.editor.schema.nodes.blockquote })];
                },
              }),
              Extension.create({
                name: "editorShortcuts",
                addKeyboardShortcuts: () => ({
                  "Mod-k": () => openLink(),
                  Escape: ({ editor }) => {
                    const tr = !slashRef.current && selectBlock(editor.state);
                    if (tr) editor.view.dispatch(tr);
                    return !!tr;
                  },
                }),
              }),
            ]
          : []),
      ],
      editorProps: {
        handleDOMEvents: { contextmenu: (_view, event) => !!editorRef.current && tableMenu(editorRef.current, event) },
        handleClick: (_view, _pos, event) => {
          const link = (event.target as HTMLElement).closest("a");
          if (!link || (editable && !event.metaKey)) return false;
          openHref(link.getAttribute("href") ?? "");
          return true;
        },
        ...(editable && {
          handleDrop: (view, event, _slice, moved) => {
            if (moved) return false;
            const files = imageFiles(event.dataTransfer);
            if (!files.length) return false;
            const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
            void insertImages(files, pos);
            return true;
          },
          handlePaste: (_view, event) => {
            const files = imageFiles(event.clipboardData);
            if (!files.length) return false;
            void insertImages(files);
            return true;
          },
        }),
      },
      content: value,
      contentType: "markdown",
      onTransaction: editable ? () => setRevision((n) => n + 1) : undefined,
      onUpdate: ({ editor }) => latest.current.onchange?.(editor.getMarkdown()),
    });
    editorRef.current = instance;
    setEditor(instance);
    return () => {
      instance.destroy();
      editorRef.current = null;
    };
  }, []);

  useImperativeHandle(ref, () => ({
    undo: () => editorRef.current?.commands.undo(),
    redo: () => editorRef.current?.commands.redo(),
  }));

  useEffect(() => {
    if (!editable) return;
    const showToolbarAfterSelecting = () => {
      if (!selecting.current) return;
      selecting.current = false;
      if (editorRef.current && canShowToolbar(editorRef.current.state)) showToolbar();
    };
    window.addEventListener("mouseup", showToolbarAfterSelecting);
    return () => window.removeEventListener("mouseup", showToolbarAfterSelecting);
  }, []);

  useEffect(() => {
    slashMenu.current?.querySelector(".selected")?.scrollIntoView({ block: "nearest" });
  }, [slash?.index]);

  const active = (name: string, attributes?: Record<string, unknown>) => editor?.isActive(name, attributes) ?? false;

  function canShowToolbar(state: EditorState) {
    const { selection, doc } = state;
    return (
      editable &&
      !selecting.current &&
      isTextSelection(selection) &&
      !!doc.textBetween(selection.from, selection.to).length &&
      !selection.$from.parent.type.spec.code
    );
  }

  function showToolbar() {
    const editor = editorRef.current;
    if (!editor) return;
    editor.view.dispatch(editor.state.tr.setMeta(bubbleKey, "show"));
    editor.view.dispatch(editor.state.tr.setMeta(bubbleKey, "updatePosition"));
  }

  const blockType = () => turnIntoBlocks.slice(1).find((b) => b.is && editorRef.current?.isActive(...b.is)) ?? turnIntoBlocks[0];
  const currentBlock = blockType();
  const colorAttributes = editor?.getAttributes("textColor");
  const currentColor = { color: (colorAttributes?.color ?? null) as TextColor | null, bg: (colorAttributes?.bg ?? null) as TextColor | null };

  function setColor(change: TextColorChange) {
    setToolbarMenu(null);
    editorRef.current?.chain().focus().setTextColor(change).run();
  }

  function turnInto(block: Block) {
    setToolbarMenu(null);
    const editor = editorRef.current;
    const current = blockType();
    if (!editor || block === current) return;
    const chain = editor.chain().focus();
    if (current.is?.[0] === "detailsSummary" && block.is?.[0] === "detailsSummary") {
      return void chain.updateAttributes("detailsSummary", block.is[1]!).run();
    }
    block.apply(current.is?.[0] === "detailsSummary" ? chain.unsetDetails() : chain.clearNodes()).run();
  }

  function openLink() {
    const editor = editorRef.current;
    if (!editor || !canShowToolbar(editor.state)) return false;
    setLinkHref(editor.getAttributes("link").href ?? "");
    showToolbar();
    setToolbarMenu("link");
    return true;
  }

  function applyLink(href: string) {
    if (!editor) return;
    const chain = editor.chain().focus().extendMarkRange("link");
    if (href.trim()) chain.setLink({ href: href.trim() }).run();
    else chain.unsetLink().run();
    setToolbarMenu(null);
  }

  function onLinkKeyDown(event: KeyboardEvent) {
    if (event.key === "Enter") applyLink(linkHref);
    else if (event.key === "Escape") {
      setToolbarMenu(null);
      editor?.commands.focus();
    } else return;
    event.preventDefault();
  }

  function showSlash(props: SuggestionProps<Block, Block>) {
    const rect = props.clientRect?.();
    if (!rect) {
      setSlash(null);
      return;
    }
    const above = rect.bottom + 320 > window.innerHeight;
    setSlash({
      items: props.items,
      index: 0,
      x: rect.left,
      y: above ? window.innerHeight - rect.top + 6 : rect.bottom + 6,
      above,
      run: props.command,
    });
  }

  const SlashCommand = Extension.create({
    name: "slashCommand",
    addProseMirrorPlugins() {
      return [
        Suggestion<Block, Block>({
          editor: this.editor,
          pluginKey: slashKey,
          char: "/",
          allow: ({ state, range }) => !state.doc.resolve(range.from).parent.type.spec.code,
          items: ({ query }) => matchBlocks(query).filter((block) => !block.linksFile || latest.current.filePath),
          command: ({ editor, range, props }) => {
            props.apply(editor.chain().focus().deleteRange(range)).run();
            if (props.picksImage) insertImage();
          },
          render: () => ({
            onStart: showSlash,
            onUpdate: showSlash,
            onExit: () => setSlash(null),
            onKeyDown: ({ event, view }) => {
              const slash = slashRef.current;
              if (!slash) return false;
              const { items, index } = slash;
              if (!items.length) {
                if (event.key === "Escape") exitSuggestion(view, slashKey);
                return event.key === "Escape";
              }
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                const step = event.key === "ArrowDown" ? 1 : -1;
                setSlash({ ...slash, index: (index + step + items.length) % items.length });
              } else if (event.key === "Enter" || event.key === "Tab") {
                slash.run(items[index]);
              } else if (event.key === "Escape") {
                exitSuggestion(view, slashKey);
              } else {
                return false;
              }
              return true;
            },
          }),
        }),
      ];
    },
  });

  function openHref(href: string) {
    if (/^https?:/i.test(href)) return void window.open(href, "_blank", "noopener");
    const { filePath, onOpenFile, onerror } = latest.current;
    const target = filePath && resolveLink(filePath, href);
    if (!target || !onOpenFile) return;
    if (allFiles(store.get().library).some((file) => file.path === target)) onOpenFile(target);
    else onerror(new Error(`“${linkLabel(href)}” isn’t in the library. It may have been moved, renamed or deleted.`));
  }

  async function insertImage() {
    const file = await pickImage();
    if (file) await insertImages([file]);
  }

  async function insertImages(files: File[], pos?: number) {
    try {
      const sources = await Promise.all(files.map(async (file) => (await shrinkImage(file)).src));
      const content = sources.map((src) => ({ type: "image", attrs: { src } }));
      const chain = editorRef.current?.chain().focus();
      if (pos === undefined) chain?.insertContent(content).run();
      else chain?.insertContentAt(pos, content).run();
    } catch {
      latest.current.onerror(new Error("This image could not be opened."));
    }
  }

  const button = (name: IconName, title: string, onClick: () => void, pressed: boolean) => (
    <button
      className={`icon-button ${pressed ? "active" : ""}`}
      title={title}
      aria-label={title}
      aria-pressed={pressed}
      onMouseDown={preventMouseDown}
      onClick={onClick}
    >
      <Icon name={name} />
    </button>
  );

  const menuItem = (block: Block, selected: boolean, onClick: () => void, onHover?: () => void, checked = false, hint = !checked) => (
    <button
      key={block.title}
      role="option"
      aria-selected={selected}
      className={selected ? "selected" : undefined}
      onMouseDown={preventMouseDown}
      onMouseMove={onHover}
      onClick={onClick}
    >
      <span className="block-icon">
        <Icon name={block.icon} size={18} />
      </span>
      {block.title}
      {hint && block.hint && <span className="hint">{block.hint}</span>}
      {checked && (
        <span className="check">
          <Icon name="check" size={16} />
        </span>
      )}
    </button>
  );

  return (
    <>
      <div
        className={className}
        ref={element}
        onMouseDown={editable ? (event) => (selecting.current = !!editor?.view.dom.contains(event.target as Node)) : undefined}
      ></div>

      {editable &&
        blockHandles &&
        editor &&
        element.current &&
        createPortal(
          <>
            <BlockHandle editor={editor} container={element.current} types={turnIntoBlocks} current={blockType} turnInto={turnInto} />
            <TableControls editor={editor} container={element.current} />
          </>,
          element.current,
        )}

      {editor && <LinkCard editor={editor} open={openHref} edit={openLink} />}
      {fileLinks.menu}

      {bubble &&
        createPortal(
          <>
            <button
              className="turn-into"
              title="Turn Into"
              aria-expanded={toolbarMenu === "turnInto"}
              onMouseDown={preventMouseDown}
              onClick={() => setToolbarMenu(toolbarMenu === "turnInto" ? null : "turnInto")}
            >
              {currentBlock.title}
              <span className="chevron-down">
                <Icon name="chevronRight" size={12} />
              </span>
            </button>
            <div className="toolbar-separator"></div>
            {button("link", "Link", () => (toolbarMenu === "link" ? setToolbarMenu(null) : openLink()), active("link"))}
            <div className="toolbar-separator"></div>
            {button("bold", "Bold", () => editor?.chain().focus().toggleBold().run(), active("bold"))}
            {button("italic", "Italic", () => editor?.chain().focus().toggleItalic().run(), active("italic"))}
            {button("strike", "Strikethrough", () => editor?.chain().focus().toggleStrike().run(), active("strike"))}
            {button("code", "Code", () => editor?.chain().focus().toggleCode().run(), active("code"))}
            <div className="toolbar-separator"></div>
            <button
              className="icon-button"
              title="Colour"
              aria-label="Colour"
              aria-expanded={toolbarMenu === "color"}
              onMouseDown={preventMouseDown}
              onClick={() => setToolbarMenu(toolbarMenu === "color" ? null : "color")}
            >
              <span className="color-sample" data-color={currentColor.color ?? undefined} data-bg={currentColor.bg ?? undefined}>
                A
              </span>
            </button>

            {toolbarMenu === "color" ? (
              <div className="slash-menu toolbar-dropdown color-menu" role="listbox">
                {(["color", "bg"] as const).map((key) => (
                  <Fragment key={key}>
                    <div className="menu-heading">{key === "color" ? "Text Colour" : "Background Colour"}</div>
                    {[null, ...textColors].map((name) => (
                      <button
                        key={name ?? "default"}
                        role="option"
                        aria-selected={currentColor[key] === name}
                        onMouseDown={preventMouseDown}
                        onClick={() => setColor({ [key]: name })}
                      >
                        <span className="color-sample" {...{ [`data-${key}`]: name ?? undefined }}>
                          A
                        </span>
                        {colorLabel(name)}
                        {currentColor[key] === name && (
                          <span className="check">
                            <Icon name="check" size={16} />
                          </span>
                        )}
                      </button>
                    ))}
                  </Fragment>
                ))}
              </div>
            ) : toolbarMenu === "turnInto" ? (
              <div className="slash-menu toolbar-dropdown" role="listbox">
                {turnIntoBlocks.map((block) => menuItem(block, false, () => turnInto(block), undefined, block === currentBlock, false))}
              </div>
            ) : (
              toolbarMenu === "link" && (
                <div className="slash-menu toolbar-dropdown link-editor">
                  <input placeholder="Paste link" value={linkHref} onChange={(e) => setLinkHref(e.target.value)} onKeyDown={onLinkKeyDown} autoFocus />
                  {active("link") && (
                    <button onMouseDown={preventMouseDown} onClick={() => applyLink("")}>
                      Remove Link
                    </button>
                  )}
                </div>
              )
            )}
          </>,
          bubble,
        )}

      {slash &&
        createPortal(
          <div
            className="slash-menu"
            role="listbox"
            ref={slashMenu}
            style={{ left: slash.x, top: slash.above ? undefined : slash.y, bottom: slash.above ? slash.y : undefined }}
          >
            {!slash.items.length && <div className="menu-empty">No results</div>}
            {slash.items.map((block, i) => (
              <Fragment key={block.title}>
                {menuItem(
                  block,
                  i === slash.index,
                  () => slash.run(block),
                  () => i !== slash.index && setSlash({ ...slash, index: i }),
                )}
              </Fragment>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
