import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { useFileChange } from "../lib/library.ts";
import { createSaver } from "../lib/saver.ts";
import { linkLabel } from "../lib/links.ts";
import Markdown, { type MarkdownHandle } from "./Markdown.tsx";

const api = window.smrt;

export interface MarkdownEditorHandle {
  flush: () => Promise<void>;
  undo: () => void;
  redo: () => void;
}

export default function MarkdownEditor({
  ref,
  path,
  editable = true,
  onOpenFile,
  onerror,
}: {
  ref?: Ref<MarkdownEditorHandle>;
  path: string;
  editable?: boolean;
  onOpenFile: (path: string) => void;
  onerror: (error: unknown) => void;
}) {
  const [initial, setInitial] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(0);
  const text = useRef<string | null>(null);
  const editor = useRef<MarkdownHandle>(null);
  const [saver] = useState(() =>
    createSaver({
      name: linkLabel(path),
      current: () => text.current,
      write: (value, base) => api.saveMarkdown(path, value, base),
      read: () => api.readMarkdown(path),
      show,
      onerror,
    }),
  );

  function show(content: string) {
    text.current = content;
    setInitial(content);
    setLoaded((n) => n + 1);
  }

  useImperativeHandle(ref, () => ({
    flush: saver.flush,
    undo: () => editor.current?.undo(),
    redo: () => editor.current?.redo(),
  }));

  useEffect(() => saver.close, []);

  useFileChange([path], async () => {
    await saver.idle();
    if (text.current == null) return;
    const edits = saver.edits();
    const content = await api.readMarkdown(path).catch(() => null);
    if (content == null || edits !== saver.edits()) return;
    saver.loaded(content);
    if (content !== text.current) show(content);
  });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const content = await api.readMarkdown(path);
        if (cancelled) return;
        saver.loaded(content);
        show(content);
      } catch (error) {
        if (!cancelled) onerror(error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="markdown">
      {initial != null && (
        <Markdown
          key={loaded}
          ref={editor}
          className="markdown-content"
          editable={editable}
          blockHandles={editable}
          filePath={path}
          onOpenFile={onOpenFile}
          value={initial}
          onchange={(markdown) => {
            text.current = markdown;
            saver.save(400);
          }}
          onerror={onerror}
        />
      )}
    </div>
  );
}
