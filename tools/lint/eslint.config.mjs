import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The config lives in tools/lint, but the project is the repository root.
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export default defineConfig([
  globalIgnores([
    "**/node_modules/**",
    "main.js",
    "esbuild.config.mjs",
    "scripts/**",
    ".github/**",
    ".mtn-test-build/**",
    "docs/**",
    "assets/**",
    "test/**",
    "tools/**"
  ]),
  ...obsidianmd.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ["eslint.config.*"]
        },
        tsconfigRootDir: repoRoot
      }
    }
  }
]);
