import { Node, type NodeViewRenderer } from "@tiptap/core";

const INFO = "html live";

export const Visual = Node.create<{ view: NodeViewRenderer | null }>({
  name: "visual",
  group: "block",
  atom: true,
  selectable: true,

  addOptions() {
    return { view: null };
  },

  addAttributes() {
    return { html: { default: "" } };
  },

  parseHTML() {
    return [{ tag: "div[data-type='visual']", getAttrs: (element) => ({ html: element.textContent ?? "" }) }];
  },

  renderHTML({ node }) {
    return ["div", { "data-type": "visual" }, node.attrs.html];
  },

  addNodeView() {
    return this.options.view;
  },

  markdownTokenizer: {
    name: "visual",
    level: "block",
    start: (src) => src.search(/^ {0,3}(`{3,}|~{3,})[ \t]*html[ \t]+live[ \t]*$/m),
    tokenize(src) {
      const match = src.match(/^ {0,3}(`{3,}|~{3,})[ \t]*html[ \t]+live[ \t]*\r?\n([\s\S]*?)(?:^|\r?\n) {0,3}\1[`~]*[ \t]*(?:\r?\n|$)/m);
      if (!match || match.index !== 0) return undefined;
      return { type: "visual", raw: match[0], html: match[2] };
    },
  },

  parseMarkdown: (token, h) => h.createNode("visual", { html: token.html }),

  renderMarkdown: (node) => {
    const html = String(node.attrs?.html ?? "");
    const longest = Math.max(0, ...(html.match(/`+/g) ?? []).map((run) => run.length));
    const fence = "`".repeat(Math.max(3, longest + 1));
    return `${fence}${INFO}\n${html}\n${fence}`;
  },
});
