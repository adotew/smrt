import { Mark } from "@tiptap/core";

export const textColors = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;
export type TextColor = (typeof textColors)[number];

export interface TextColorChange {
  color?: TextColor | null;
  bg?: TextColor | null;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    textColor: {
      setTextColor: (change: TextColorChange) => ReturnType;
    };
  }
}

const known = (value: string | null | undefined) => (textColors.includes(value as TextColor) ? (value as TextColor) : null);

export function colorTag(attrs: TextColorChange) {
  const parts = [attrs.color && `data-color="${attrs.color}"`, attrs.bg && `data-bg="${attrs.bg}"`].filter(Boolean);
  return parts.length ? `<span ${parts.join(" ")}>` : "";
}

const spanPattern = /^<span((?:\s+data-(?:color|bg)="[a-z]+")+)\s*>([\s\S]*?)<\/span>/;

export const TextColorMark = Mark.create({
  name: "textColor",

  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (element) => known(element.getAttribute("data-color")),
        renderHTML: (attributes) => (attributes.color ? { "data-color": attributes.color } : {}),
      },
      bg: {
        default: null,
        parseHTML: (element) => known(element.getAttribute("data-bg")),
        renderHTML: (attributes) => (attributes.bg ? { "data-bg": attributes.bg } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-color]" }, { tag: "span[data-bg]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["span", HTMLAttributes, 0];
  },

  addCommands() {
    return {
      setTextColor:
        (change) =>
        ({ state, tr, dispatch }) => {
          const type = state.schema.marks.textColor;
          const { from, to, empty } = state.selection;
          if (empty) return false;
          if (!dispatch) return true;
          state.doc.nodesBetween(from, to, (node, pos) => {
            if (!node.isText) return;
            const start = Math.max(pos, from);
            const end = Math.min(pos + node.nodeSize, to);
            const current = type.isInSet(node.marks)?.attrs ?? {};
            const next = { color: current.color ?? null, bg: current.bg ?? null, ...change };
            tr.removeMark(start, end, type);
            if (next.color || next.bg) tr.addMark(start, end, type.create(next));
          });
          return true;
        },
    };
  },

  markdownTokenizer: {
    name: "textColor",
    level: "inline",
    start: (src) => src.search(/<span\s+data-(?:color|bg)=/),
    tokenize(src, _tokens, lexer) {
      const match = src.match(spanPattern);
      if (!match) return undefined;
      const attr = (name: string) => known(match[1].match(new RegExp(`data-${name}="([a-z]+)"`))?.[1]);
      return { type: "textColor", raw: match[0], color: attr("color"), bg: attr("bg"), tokens: lexer.inlineTokens(match[2]) };
    },
  },

  parseMarkdown: (token, h) => h.applyMark("textColor", h.parseInline(token.tokens ?? []), { color: token.color, bg: token.bg }),

  renderMarkdown: (node, h) => {
    const open = colorTag(node.attrs ?? {});
    return open ? `${open}${h.renderChildren(node)}</span>` : h.renderChildren(node);
  },
});
