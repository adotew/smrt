import { Fragment, useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { createPortal } from "react-dom";
import { renderToStaticMarkup } from "react-dom/server";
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
import { Callout } from "../lib/callout.ts";
import { CodeBlock } from "../lib/codeBlock.ts";
import { BlockShortcuts, selectBlock } from "../lib/blocks.ts";
import { Details, DetailsContent, DetailsSummary } from "../lib/details.ts";
import { Visual } from "../lib/visual.ts";
import { imageFiles, pickImage, shrinkImage } from "../lib/image.ts";
import { allFiles, store } from "../lib/library.ts";
import { linkLabel, resolveLink } from "../lib/links.ts";
import { Symbols } from "../lib/symbols.ts";
import { TextColorMark, textColors, type TextColor, type TextColorChange } from "../lib/textColor.ts";

/** A block type offered by the slash menu and, with `is`, by the toolbar's Turn Into menu. */
interface Block {
  title: string;
  icon: IconName;
  /** Extra words the slash menu matches. */
  aliases: string;
  apply: (chain: ChainedCommands) => ChainedCommands;
  /** The node and attributes that mark a block of this type. */
  is?: [name: string, attributes?: Record<string, unknown>];
  /** Asks for an image to insert once applied. */
  picksImage?: boolean;
  /** The markdown shortcut that makes it, shown beside it in the slash menu. */
  hint?: string;
  /** Links to another file, so it is offered only in files. */
  linksFile?: boolean;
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
  // Typing "> " at the start of a heading makes one too, as in Notion.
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

/**
 * The blocks matching what was typed after "/", best first: titles starting with it, then any word of the title, then
 * other names for the block.
 */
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

// Files say "gray", after Notion and CSS, but the interface uses British spelling.
const colorLabel = (name: TextColor | null) => (!name ? "Default" : name === "gray" ? "Grey" : name[0].toUpperCase() + name.slice(1));
const bubbleKey = new PluginKey("bubbleMenu");

/** The open slash menu, placed under the "/" or above it near the bottom of the window. */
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
  /** The initial markdown; later changes to it are ignored. */
  value: string;
  onchange?: (markdown: string) => void;
  editable?: boolean;
  autofocus?: boolean;
  placeholder?: string;
  className?: string;
  /** Shows Notion's + and drag handle beside blocks, for whole documents rather than small fields. */
  blockHandles?: boolean;
  /** The file being edited, which links to other files are relative to. */
  filePath?: string;
  /** Opens a file in the library that a link leads to. */
  onOpenFile?: (path: string) => void;
  onerror: (error: unknown) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  // Created outside React, as the bubble menu plugin moves it in and out of the editor.
  const [bubble] = useState(() => (editable ? Object.assign(document.createElement("div"), { className: "bubble-menu" }) : null));
  const slashMenu = useRef<HTMLDivElement>(null);
  const [slash, setSlashState] = useState<Slash | null>(null);
  const slashRef = useRef(slash);
  const setSlash = (next: Slash | null) => {
    slashRef.current = next;
    setSlashState(next);
  };
  /** The toolbar's open dropdown. */
  const [toolbarMenu, setToolbarMenu] = useState<"turnInto" | "link" | "color" | null>(null);
  const [linkHref, setLinkHref] = useState("");
  /** True while the mouse is selecting text; the toolbar waits until it is released, like Notion's. */
  const selecting = useRef(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const editorRef = useRef<Editor | null>(null);
  /** Bumped on every change so the popup's pressed states follow the selection. */
  const [, setRevision] = useState(0);
  // The editor's callbacks are set up once, so they reach the latest props through refs.
  const latest = useRef({ onchange, onerror, filePath, onOpenFile });
  latest.current = { onchange, onerror, filePath, onOpenFile };
  const fileLinks = useFileLinks(filePath);

  useEffect(() => {
    const instance = new Editor({
      element: element.current!,
      editable,
      autofocus,
      extensions: [
        // Markdown has no underline, so it would be lost on save.
        // The drop cursor is styled in app.css, like Notion's thick blue line.
        StarterKit.configure({
          underline: false,
          link: { openOnClick: false },
          // Replaced by the highlighted one below.
          codeBlock: false,
          dropcursor: { color: false, width: 3, class: "drop-cursor" },
        }),
        TaskList,
        TaskItem.configure({ nested: true }),
        Image.configure({ allowBase64: true }),
        CodeBlock,
        Callout.configure({ icon: (kind) => renderToStaticMarkup(<Icon name={kind === "note" ? "info" : kind} size={18} />) }),
        // Markdown tables can't hold column widths, so columns size to their text.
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
                // Tiptap's Placeholder, with includeChildren, updates its placeholders piecemeal and leaves them behind
                // on blocks the cursor has left. Only the empty block holding the cursor shows one, so this works it
                // out afresh from the selection instead.
                addProseMirrorPlugins: () => [
                  new Plugin({
                    props: {
                      decorations: ({ doc, selection: { $anchor } }) => {
                        const node = $anchor.parent;
                        // Not in code blocks, where slash commands don't apply.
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
              // "> " makes a toggle, so quotes start with '" ', as in Notion.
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
                  // Selects the block, as in Notion, unless the slash menu is open and Escape closes it instead.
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
        // ⌘-click opens a link while editing, as in Notion; a plain click does when the text can't be edited.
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

  // Text selections only, so selecting an image or code doesn't offer text formatting.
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
    // "show" positions the menu before it is visible, which the plugin skips, so it is placed again after.
    editor.view.dispatch(editor.state.tr.setMeta(bubbleKey, "show"));
    editor.view.dispatch(editor.state.tr.setMeta(bubbleKey, "updatePosition"));
  }

  /** The type of the block holding the selection; lists and quotes win over the paragraphs inside them. */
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
    // Between kinds of toggle only the title changes, so what is inside stays.
    if (current.is?.[0] === "detailsSummary" && block.is?.[0] === "detailsSummary") {
      return void chain.updateAttributes("detailsSummary", block.is[1]!).run();
    }
    // Clearing first takes the block out of any list, quote or toggle, as Notion does.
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

  /** Sets the link on the selection, or removes it when the field is empty. */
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
          // Code keeps its slashes.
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
              // With nothing matching, keys type as usual; Notion keeps the menu open until a space.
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

  /** Opens web links in the browser, through the main process, and links to files in the library in a tab. */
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

  /** Inserts the images at `pos`, or at the selection when it is missing, in the order given. */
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

  // Keeps the selection while clicking.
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

      {/* Inside the editor's element, so it scrolls with the text. */}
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

      {/* Portalled out of the editor, since Dockview's panel containment would make its fixed position relative to the panel. */}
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
