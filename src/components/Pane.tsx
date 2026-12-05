import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { AnimatePresence, motion } from "motion/react";
import Deck, { type DeckHandle } from "../views/Deck.tsx";
import Html from "../views/Html.tsx";
import { IconButton } from "./Icon.tsx";
import { WarmTooltipGroup } from "@/components/ui/warm-tooltip";
import MarkdownEditor, { type MarkdownEditorHandle } from "./MarkdownEditor.tsx";
import QuizFile from "../views/QuizFile.tsx";
import Reader, { type ReaderHandle } from "../views/Reader.tsx";
import { ease, grow } from "../lib/transitions.ts";

export interface PaneHandle {
  /** Lets pending markdown and deck saves land before their file moves. */
  flush: () => Promise<unknown>;
  toggleNotes: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  zoom: (scale: number | null) => void;
  undo: () => void;
  redo: () => void;
  startEditing: () => void;
  find: () => void;
  findStep: (step: 1 | -1) => void;
  highlight: () => void;
  /** The PDF's current page and page count, or null for other files. */
  page: () => { current: number; count: number } | null;
  goToPage: (page: number) => void;
  addNote: () => void;
  addImage: () => void;
}

const FILE_TYPES = ["md", "cards", "quiz", "html"] as const;

export const fileType = (path: string) =>
  FILE_TYPES.find((type) => path.toLowerCase().endsWith(`.${type}`)) ?? "pdf";

export default function Pane({
  ref,
  path,
  active,
  hovering,
  onOpenFile,
  onerror,
}: {
  ref?: Ref<PaneHandle>;
  path: string;
  /** The pane the sidebar and menu commands act on. */
  active: boolean;
  /** Whether the pointer is over the pane; the PDF toolbar shows only then, and only in the active pane. */
  hovering: boolean;
  /** Opens a file that a link in this one leads to. */
  onOpenFile: (path: string) => void;
  onerror: (error: unknown) => void;
}) {
  const [showingNotes, setShowingNotes] = useState(false);
  const [placingNote, setPlacingNote] = useState(false);
  const [editingText, setEditingText] = useState(false);
  const reader = useRef<ReaderHandle>(null);
  const markdown = useRef<MarkdownEditorHandle>(null);
  const deck = useRef<DeckHandle>(null);

  const type = fileType(path);
  const pdfPath = type === "pdf" ? path : null;

  const showingToolbar = pdfPath != null && !editingText && active && hovering;

  const toggleNotes = () => setShowingNotes((showing) => !showing);
  useImperativeHandle(ref, () => ({
    flush: () => Promise.all([reader.current?.flush(), markdown.current?.flush(), deck.current?.flush()]),
    toggleNotes,
    zoomIn: () => reader.current?.zoomIn(),
    zoomOut: () => reader.current?.zoomOut(),
    zoom: (scale) => reader.current?.zoom(scale),
    undo: () => (type === "md" ? markdown.current?.undo() : reader.current?.undo()),
    redo: () => (type === "md" ? markdown.current?.redo() : reader.current?.redo()),
    startEditing: () => deck.current?.startEditing(),
    find: () => reader.current?.find(),
    findStep: (step) => reader.current?.findStep(step),
    highlight: () => reader.current?.highlight(),
    page: () => reader.current?.page() ?? null,
    goToPage: (page) => reader.current?.goToPage(page),
    addNote: () => pdfPath && setPlacingNote(true),
    addImage: () => reader.current?.insertImage(),
  }));

  return (
    <>
      {pdfPath && (
        <Reader
          ref={reader}
          path={pdfPath}
          active={active}
          showingNotes={showingNotes}
          showingPageCount={showingToolbar}
          placingNote={placingNote}
          onPlacingNoteChange={setPlacingNote}
          onEditingTextChange={setEditingText}
          onerror={onerror}
        />
      )}
      {type === "md" && <MarkdownEditor key={path} ref={markdown} path={path} onOpenFile={onOpenFile} onerror={onerror} />}
      {type === "cards" && <Deck key={path} ref={deck} path={path} active={active} onerror={onerror} />}
      {type === "quiz" && <QuizFile key={path} path={path} onerror={onerror} />}
      {type === "html" && <Html key={path} path={path} />}
      {/* Swaps in place with the text formatting bar, which grows in the same way. */}
      <AnimatePresence initial={false}>
        {showingToolbar && (
          <motion.div
            key="pdf-toolbar"
            className="bottom-toolbar floating"
            style={{ x: "-50%" }}
            {...grow(0.9)}
            // Fades out more slowly than it appears, so leaving the page feels gentle rather than abrupt.
            exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.35, ease } }}
          >
            <WarmTooltipGroup>
              <IconButton tooltip name="notes" title="Notes" onClick={toggleNotes} pressed={showingNotes} />
              <IconButton
                tooltip
                name="pageNote"
                title="Add Note to Page"
                onClick={() => setPlacingNote(!placingNote)}
                pressed={placingNote}
              />
              <IconButton tooltip name="photo" title="Add Image to Page" onClick={() => reader.current?.insertImage()} />
            </WarmTooltipGroup>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
