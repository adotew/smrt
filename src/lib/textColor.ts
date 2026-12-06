import { Mark } from "@tiptap/core";

/** Notion's colours, by name. The file keeps the name, so app.css can pick a shade that suits light or dark mode. */
export const textColors = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;
export type TextColor = (typeof textColors)[number];

/** What to change; `null` takes a colour off and a missing key leaves it alone. */
export interface TextColorChange {
  color?: TextColor | null;
  bg?: TextColor | null;
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    textColor: {
      /** Colours the selected text or its background, keeping whichever of the two isn't given. */
      setTextColor: (change: TextColorChange) => ReturnType;
    };
  }
}

const known = (value: string | null | undefined) => (textColors.includes(value as TextColor) ? (value as TextColor) : null);

/** Renders the opening tag, or nothing when neither colour is set. */
export function colorTag(attrs: TextColorChange) {
  const parts = [attrs.color && `data-color="${attrs.color}"`, attrs.bg && `data-bg="${attrs.bg}"`].filter(Boolean);
  return parts.length ? `<span ${parts.join(" ")}>` : "";
}

const spanPattern = /^<span((?:\s+data-(?:color|bg)="[a-z]+")+)\s*>([\s\S]*?)<\/span>/;

/**
 * Notion's text and background colours, saved as `<span data-color="red" data-bg="yellow">`, since markdown has no
 * colours. Other markdown apps show the text uncoloured. One mark holds both, so a colour and a background never nest
 * two spans, and the span can be read without a DOM.
 */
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
          // Each run of text keeps its own other colour, so a selection mixing backgrounds can still be recoloured.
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
