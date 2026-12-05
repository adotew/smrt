import { mergeAttributes, Node } from "@tiptap/core";

export const calloutKinds = ["note", "tip", "important", "warning", "caution"] as const;
export type CalloutKind = (typeof calloutKinds)[number];

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    callout: {
      /** Wraps the selected blocks in a callout. */
      setCallout: (kind?: CalloutKind) => ReturnType;
    };
  }
}

/**
 * Notion's callouts, saved as GitHub's alerts (`> [!NOTE]`) so GitHub and other markdown apps show them too. Clicking the
 * icon changes the kind.
 */
export const Callout = Node.create<{ icon: (kind: CalloutKind) => string }>({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,

  addOptions() {
    return { icon: () => "" };
  },

  addAttributes() {
    return {
      kind: {
        default: "note",
        parseHTML: (element) => element.getAttribute("data-kind"),
        renderHTML: (attributes) => ({ "data-kind": attributes.kind }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="callout"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-type": "callout" }), 0];
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement("div");
      dom.dataset.type = "callout";
      const icon = document.createElement("button");
      icon.contentEditable = "false";
      icon.className = "callout-icon";
      const content = document.createElement("div");
      dom.append(icon, content);
      let kind = "";
      const show = (next: string) => {
        if (next === kind) return;
        kind = next;
        dom.dataset.kind = kind;
        icon.innerHTML = this.options.icon(kind as CalloutKind);
        icon.title = `${kind[0].toUpperCase()}${kind.slice(1)}. Click to Change`;
      };
      show(node.attrs.kind);
      icon.addEventListener("mousedown", (event) => event.preventDefault());
      icon.addEventListener("click", () => {
        const pos = getPos();
        if (pos == null || !editor.isEditable) return;
        const next = calloutKinds[(calloutKinds.indexOf(kind as CalloutKind) + 1) % calloutKinds.length];
        editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "kind", next));
      });
      return {
        dom,
        contentDOM: content,
        update: (updated) => {
          if (updated.type !== node.type) return false;
          show(updated.attrs.kind);
          return true;
        },
        ignoreMutation: (mutation) => !content.contains(mutation.target),
      };
    };
  },

  addCommands() {
    return {
      setCallout:
        (kind = "note") =>
        ({ commands }) =>
          commands.wrapIn(this.name, { kind }),
    };
  },

  markdownTokenizer: {
    name: "callout",
    level: "block",
    start: (src) => src.search(/^ {0,3}> ?\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/im),
    tokenize(src, _tokens, lexer) {
      const match = src.match(/^ {0,3}> ?\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\r?\n|$)((?: {0,3}>.*(?:\r?\n|$))*)/i);
      if (!match) return undefined;
      const inner = match[2].replace(/^ {0,3}> ?/gm, "");
      return {
        type: "callout",
        raw: match[0],
        kind: match[1].toLowerCase(),
        tokens: lexer.blockTokens(inner),
      };
    },
  },

  parseMarkdown: (token, h) => {
    const content = h.parseChildren(token.tokens ?? []);
    return h.createNode("callout", { kind: token.kind }, content.length ? content : [h.createNode("paragraph")]);
  },

  renderMarkdown: (node, h) => {
    const body = h.renderChildren(node.content ?? [], "\n\n");
    const lines = body.split("\n").map((line) => (line.trim() ? `> ${line}` : ">"));
    return [`> [!${String(node.attrs?.kind ?? "note").toUpperCase()}]`, ...lines].join("\n");
  },
});
