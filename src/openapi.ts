import { z } from "zod";
import { SHAPES } from "./mcp.js";
import { VERSION } from "./version.js";

const OPS: Record<string, string> = {
  search: "Search the web and developer sources and return an evidence pack.",
  fetch: "Read one URL as passages.",
  expand: "More text around a passage id, from the cache.",
  research: "Split a question into sub-questions, search each, and return one cited report.",
  verify: "Check one claim and sort the evidence into supports, contradicts and related.",
  extract: "Pull named fields from pages, each with its quote and source.",
  crawl: "Read many pages of one site.",
  watch: "Report what changed on a page since the last check.",
  index: "Refresh the index of the folders set in localPaths. Folders can only be added in config, not through the API.",
  status: "Backends, ranking, cache and local index.",
};

/** OpenAPI 3.1 description of the JSON API that `seekpack serve` exposes, built from the same schemas as the MCP tools. */
export function openApiSpec(serverUrl?: string): Record<string, unknown> {
  const paths: Record<string, unknown> = {};
  for (const [op, summary] of Object.entries(OPS)) {
    const shape = (SHAPES as Record<string, z.ZodRawShape>)[op] ?? {};
    const schema = z.toJSONSchema(z.object(shape), { io: "input", unrepresentable: "any" });
    delete (schema as Record<string, unknown>).$schema;
    paths[`/api/${op}`] = {
      post: {
        operationId: op,
        summary,
        requestBody: { required: !["status", "index"].includes(op), content: { "application/json": { schema } } },
        parameters: [{ name: "format", in: "query", required: false, schema: { type: "string", enum: ["json", "markdown"] }, description: "markdown returns the text an agent reads instead of the JSON data." }],
        responses: {
          "200": { description: "The result data as JSON, or markdown when format=markdown.", content: { "application/json": { schema: { type: "object" } }, "text/markdown": { schema: { type: "string" } } } },
          "400": { description: "Bad input or a failed call.", content: { "application/json": { schema: { type: "object", properties: { error: { type: "string" } } } } } },
          "401": { description: "Missing or wrong bearer token, when SEEKPACK_TOKEN is set." },
        },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: "seekpack", version: VERSION, description: "Local search engine for AI agents. The same operations are available as MCP tools at /mcp.", license: { name: "MIT" }, "x-logo": { url: `${serverUrl ?? ""}/favicon.svg`, altText: "seekpack" } },
    servers: serverUrl ? [{ url: serverUrl }] : [],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
    security: [{}, { bearer: [] }],
    paths,
  };
}
