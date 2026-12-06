import { Node, type NodeViewRenderer } from "@tiptap/core";

/** The fence's info string. `html` first, so GitHub and other apps still highlight the code. */
const INFO = "html live";

/**
 * A diagram, chart or interactive explainer, written as HTML inside the note and shown live, so a note's visuals live
 * in the note and never as files of their own. Saved as a fenced code block marked `html live`; a plain `html` block
 * stays code. The editor gives the node view, which runs the page.
 */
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
    // Longer than any run of backticks inside, such as in a script's template strings, so none of them ends it.
    const longest = Math.max(0, ...(html.match(/`+/g) ?? []).map((run) => run.length));
    const fence = "`".repeat(Math.max(3, longest + 1));
    return `${fence}${INFO}\n${html}\n${fence}`;
  },
});
