import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

const unused = { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" };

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
  { files: ["backend/**/*.ts", "bot/**/*.ts"], rules: { "no-restricted-imports": ["error", { patterns: [{ regex: "frontend/", message: "What both sides need belongs in shared." }] }] } },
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
