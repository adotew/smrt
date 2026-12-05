import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import { common, createLowlight } from "lowlight";

/** The languages offered by the picker, by how lowlight names them; the rest of `common` still highlights if typed after ```. */
export const languages: [name: string, label: string][] = [
  ["bash", "Bash"],
  ["c", "C"],
  ["cpp", "C++"],
  ["csharp", "C#"],
  ["css", "CSS"],
  ["diff", "Diff"],
  ["go", "Go"],
  ["xml", "HTML"],
  ["java", "Java"],
  ["javascript", "JavaScript"],
  ["json", "JSON"],
  ["kotlin", "Kotlin"],
  ["markdown", "Markdown"],
  ["php", "PHP"],
  ["python", "Python"],
  ["r", "R"],
  ["ruby", "Ruby"],
  ["rust", "Rust"],
  ["sql", "SQL"],
  ["swift", "Swift"],
  ["typescript", "TypeScript"],
  ["yaml", "YAML"],
];

/** Code blocks highlighted as in Notion, with a picker for the language and a copy button shown on hover. */
export const CodeBlock = CodeBlockLowlight.extend({
  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement("div");
      dom.className = "code-block";
      const bar = document.createElement("div");
      bar.className = "code-block-bar";
      bar.contentEditable = "false";
      const picker = document.createElement("select");
      picker.title = "Language";
      const copy = document.createElement("button");
      copy.textContent = "Copy";
      const pre = document.createElement("pre");
      const code = document.createElement("code");
      pre.append(code);
      bar.append(picker, copy);
      dom.append(bar, pre);

      const fill = (language: string | null) => {
        const known = languages.some(([name]) => name === language);
        const options: [string, string][] = [["", "Plain Text"], ...(language && !known ? [[language, language] as [string, string]] : []), ...languages];
        picker.replaceChildren(...options.map(([value, label]) => new Option(label, value, false, value === (language ?? ""))));
        code.className = language ? `language-${language}` : "";
      };
      fill(node.attrs.language);
      picker.disabled = !editor.isEditable;
      picker.addEventListener("change", () => {
        const pos = getPos();
        if (pos == null) return;
        editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "language", picker.value || null));
        editor.view.focus();
      });
      copy.addEventListener("mousedown", (event) => event.preventDefault());
      copy.addEventListener("click", () => {
        void navigator.clipboard.writeText(node.textContent);
        copy.textContent = "Copied";
        setTimeout(() => (copy.textContent = "Copy"), 1200);
      });

      return {
        dom,
        contentDOM: code,
        update: (updated) => {
          if (updated.type !== node.type) return false;
          if (updated.attrs.language !== node.attrs.language) fill(updated.attrs.language);
          node = updated;
          return true;
        },
        ignoreMutation: (mutation) => !pre.contains(mutation.target),
        stopEvent: (event) => bar.contains(event.target as Node),
      };
    };
  },
}).configure({ lowlight: createLowlight(common), defaultLanguage: null });
