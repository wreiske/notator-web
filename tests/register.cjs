// Use the project's TypeScript compiler and Next.js path alias in node:test.
const ts = require("typescript");
const fs = require("node:fs");
const path = require("node:path");

require.extensions[".tsx"] = require.extensions[".ts"] = (mod, file) => {
  const load = mod.require.bind(mod);
  mod.require = (name) => load(name.startsWith("@/")
    ? path.resolve(__dirname, "..", name.slice(2)) : name);
  const { outputText } = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    fileName: file,
  });
  mod._compile(outputText, file);
};
