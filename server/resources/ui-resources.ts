import fs from "node:fs/promises";
import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { viewSettings, withViewSettings } from "../services/view-settings.js";

const UI_DIR = path.join(import.meta.dirname, "..", "..", "ui");

/** One view per tool, named for it */
export const UI_FILES = ["search", "find-experts", "snowball", "record", "works", "funding", "export-ris", "export-bibtex", "check-conflicts", "export-csv", "find-reviewers", "build-panel", "collect-works"];

export function registerAllUiResources(server: McpServer): void {
  const { start } = viewSettings();
  for (const name of UI_FILES) {
    const uri = `ui://orcid/${name}.html`;
    registerAppResource(server, `ORCID ${name}`, uri, {}, async () => {
      const html = await fs.readFile(path.join(UI_DIR, `${name}.html`), "utf-8");
      return {
        contents: [{
          uri,
          mimeType: RESOURCE_MIME_TYPE,
          // The page carries the installation's choice of folded or open views
          text: withViewSettings(html, start),
          // Views run in a sandboxed frame. Without this permission the copy
          // buttons' clipboard writes silently do nothing.
          _meta: { ui: { permissions: { clipboardWrite: {} } } },
        }],
      };
    });
  }
}
