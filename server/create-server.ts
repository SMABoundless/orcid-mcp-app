import { McpServer } from "@modelcontextprotocol/server";
import { SERVER_NAME, SERVER_VERSION } from "./constants.js";
import { registerSearchTools } from "./tools/search.js";
import { registerExpertTools } from "./tools/experts.js";
import { registerSnowballTools } from "./tools/snowball.js";
import { registerRecordTools } from "./tools/record.js";
import { registerWorkTools } from "./tools/works.js";
import { registerExportTools } from "./tools/export.js";
import { registerConflictTools } from "./tools/conflicts.js";
import { registerPeopleExportTools } from "./tools/people-export.js";
import { registerReviewerTools } from "./tools/reviewers.js";
import { registerCollectTools } from "./tools/collect.js";
import { registerAllUiResources } from "./resources/ui-resources.js";
import { INSTRUCTIONS, registerSkill } from "./resources/skill.js";

/** Builds a server with every tool and view registered. Used by both transports and by the tests. */
export function createServer(): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: INSTRUCTIONS });
  registerSearchTools(server);
  registerExpertTools(server);
  registerSnowballTools(server);
  registerRecordTools(server);
  registerWorkTools(server);
  registerExportTools(server);
  registerConflictTools(server);
  registerReviewerTools(server);
  registerCollectTools(server);
  registerPeopleExportTools(server);
  registerAllUiResources(server);
  registerSkill(server);
  return server;
}
