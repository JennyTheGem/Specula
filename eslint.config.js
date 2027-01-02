import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

const ONLY_LOG = "Only bot/src/log.ts writes.";
const unused = { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" };

const bothSides = { regex: "frontend/", message: "What both sides need belongs in shared." };
// With one argument it is mostly the end of a promise.
const PATH = "CallExpression[arguments.length>1]:matches([callee.name=/^(join|resolve)$/], [callee.property.name=/^(join|resolve)$/])";
const belowServers = "What lies below servers is opened only through serverFiles.ts.";

export default defineConfig([
  globalIgnores(["**/dist", "**/dist-sample", "**/node_modules", "data", ".claude"]),
  {
    files: ["**/*.{js,mjs,ts,tsx}"],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    rules: { "@typescript-eslint/no-unused-vars": ["error", unused] },
  },
  { files: ["**/*.{js,mjs,ts}"], ignores: ["frontend/src/**", "frontend/public/**"], languageOptions: { globals: globals.node } },
  // Both sides use shared, so it needs nothing of either.
  { files: ["shared/**/*.ts"], ignores: ["**/*.test.ts"], rules: { "no-restricted-imports": ["error", { patterns: [{ regex: "^(?!\\./)", message: "shared imports only from shared." }] }] } },
  { files: ["backend/**/*.ts", "bot/**/*.ts"], rules: { "no-restricted-imports": ["error", { patterns: [bothSides] }] } },
  // Files in there come from strangers, so only this one opens them.
  {
    files: ["backend/src/**/*.ts"],
    ignores: ["**/*.test.ts", "backend/src/testPower.ts", "backend/src/serverFiles.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [bothSides, { regex: "/openSafely(\\.ts)?$", message: belowServers }] }],
      "no-restricted-syntax": [
        "error",
        ...[
          `${PATH} > .arguments[value=/(^|[\\/])servers([\\/]|$)/]`,
          `${PATH} > .arguments > TemplateElement[value.raw=/(^|[\\/])servers([\\/]|$)/]`,
          `${PATH} > BinaryExpression.arguments Literal[value=/(^|[\\/])servers([\\/]|$)/]`,
          "ImportExpression > Literal[value=/[\\/]openSafely(\\.ts)?$/]",
          "TemplateLiteral:has(Identifier[name='dataDir']) > TemplateElement[value.raw=/[\\/]servers([\\/]|$)/]",
          "BinaryExpression:has(Identifier[name='dataDir']) > Literal[value=/[\\/]servers([\\/]|$)/]",
        ].map((selector) => ({ selector, message: belowServers })),
      ],
    },
  },
  // An error can hold the token, only log.ts knows what of it may be written.
  {
    files: ["bot/**/*.{js,mjs,ts}"],
    ignores: ["bot/src/log.ts"],
    rules: {
      "no-console": "error",
      "no-restricted-imports": ["error", { patterns: [bothSides, { regex: "^(node:)?(console|process)$", message: ONLY_LOG }] }],
      "no-restricted-properties": ["error", ...[["process", "stdout"], ["process", "stderr"], ["process", "emitWarning"], ["globalThis", "console"], ["global", "console"]].map(([object, property]) => ({ object, property, message: ONLY_LOG }))],
    },
  },
  {
    files: ["frontend/src/**/*.{ts,tsx}"],
    extends: [reactHooks.configs.flat.recommended],
    languageOptions: { globals: globals.browser },
  },
  { files: ["frontend/public/*.js"], languageOptions: { globals: globals.browser } },
  // BeyondUI components export helpers next to components.
  { files: ["frontend/src/**/*.tsx"], ignores: ["frontend/src/components/beyond/**"], extends: [reactRefresh.configs.vite] },
  { files: ["frontend/src/components/beyond/**"], linterOptions: { reportUnusedDisableDirectives: "off" } },
]);
