import { Extension, textInputRule } from "@tiptap/core";

const symbols: [RegExp, string][] = [
  [/->$/, "→"],
  [/<-$/, "←"],
  [/=>$/, "⇒"],
  [/!=$/, "≠"],
  [/<=$/, "≤"],
  [/>=$/, "≥"],
  [/--$/, "—"],
];

export const Symbols = Extension.create({
  name: "symbols",
  addInputRules: () => symbols.map(([find, replace]) => textInputRule({ find, replace })),
});
