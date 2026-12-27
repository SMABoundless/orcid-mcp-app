import { errorMessage } from "./client.js";
import { forgetPeople, forgetWorks } from "./store.js";

interface TextContent {
  type: "text";
  text: string;
  [key: string]: unknown;
}

/** A tool result: text for the model, and the same data in structured form for the view. */
export function toolResult<T extends object>(
  text: string,
  data: T
): { content: TextContent[]; structuredContent: Record<string, unknown> } {
  return {
    content: [{ type: "text", text }],
    structuredContent: data as unknown as Record<string, unknown>,
  };
}

/** `what` names the thing asked for, for a "not found" message: e.g. "ORCID iD 0000-0002-1825-0097". */
export function toolError(error: unknown, what?: string): { isError: true; content: TextContent[] } {
  return { isError: true, content: [{ type: "text", text: errorMessage(error, what) }] };
}

/** Every tool only reads from ORCID. */
export const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

/**
 * An error from a tool that lists works. The last list is forgotten too, so that
 * "export those" says there is nothing to export instead of giving the results
 * of the call before.
 */
export function worksListError(error: unknown, subject?: string): ReturnType<typeof toolError> {
  forgetWorks();
  return toolError(error, subject);
}

/**
 * An error from a tool that lists people. The last list is forgotten too, so that
 * "export those" says there is nothing to export instead of giving the results
 * of the call before.
 */
export function peopleListError(error: unknown, subject?: string): ReturnType<typeof toolError> {
  forgetPeople();
  return toolError(error, subject);
}
