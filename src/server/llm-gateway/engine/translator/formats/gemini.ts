// Gemini helper functions for translator

import { safeParseJSON } from "../concerns/json";
import { OPENAI_BLOCK, DEFAULT_IMAGE_MIME } from "../schema/index";

// Unsupported JSON Schema constraints that should be removed for Antigravity
const UNSUPPORTED_SCHEMA_CONSTRAINTS = [
  // Basic constraints (not supported by Gemini API)
  "minLength", "maxLength", "exclusiveMinimum", "exclusiveMaximum",
  "minItems", "maxItems", "format", "multipleOf",
  // Array keywords the Gemini schema proto has no field for. Agent tool
  // schemas set these routinely, and one occurrence rejects the whole request
  // with "Unknown name ...: Cannot find field".
  "uniqueItems", "contains",
  // 2020-12 keywords with no Gemini equivalent
  "unevaluatedProperties", "unevaluatedItems", "contentSchema",
  // Claude rejects these in VALIDATED mode
  "default", "examples",
  // JSON Schema meta keywords
  "$schema", "$defs", "definitions", "const", "$ref", "$comment",
  // Annotation keywords (rejected by Gemini/Antigravity - e.g. MCP tool schemas set these)
  "deprecated", "readOnly", "writeOnly",
  // Object validation keywords (not supported)
  "additionalProperties", "propertyNames", "patternProperties", "enumDescriptions",
  // Complex schema keywords (handled by flattenAnyOfOneOf/mergeAllOf)
  "anyOf", "oneOf", "allOf", "not",
  // Dependency keywords (not supported)
  "dependencies", "dependentSchemas", "dependentRequired",
  // Other unsupported keywords
  "title", "optional", "deprecated", "if", "then", "else", "contentMediaType", "contentEncoding",
  // UI/Styling properties (from Cursor tools - NOT JSON Schema standard)
  "cornerRadius", "fillColor", "fontFamily", "fontSize", "fontWeight",
  "gap", "padding", "strokeColor", "strokeThickness", "textColor"
];

// Default safety settings
export const DEFAULT_SAFETY_SETTINGS = [
  { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "OFF" },
  { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "OFF" },
  { category: "HARM_CATEGORY_HARASSMENT", threshold: "OFF" },
  { category: "HARM_CATEGORY_CIVIC_INTEGRITY", threshold: "OFF" }
];

// Gemini rejects "image/*" on fileData: guess a concrete type from the path.
function remoteImageMimeType(url: string): string {
  let pathname: string;
  try { pathname = new URL(url).pathname.toLowerCase(); } catch { return DEFAULT_IMAGE_MIME; }
  if (pathname.endsWith(".jpg") || pathname.endsWith(".jpeg")) return "image/jpeg";
  if (pathname.endsWith(".webp")) return "image/webp";
  if (pathname.endsWith(".gif")) return "image/gif";
  if (pathname.endsWith(".bmp")) return "image/bmp";
  return DEFAULT_IMAGE_MIME;
}

// Convert OpenAI content to Gemini parts
export function convertOpenAIContentToParts(content: string | Record<string, unknown>[]) {
  const parts = [];

  if (typeof content === "string") {
    parts.push({ text: content });
  } else if (Array.isArray(content)) {
    for (const item of content as Record<string, unknown>[]) {
      if (item.type === OPENAI_BLOCK.TEXT) {
        parts.push({ text: item.text });
      } else if (item.type === OPENAI_BLOCK.IMAGE_URL && (item.image_url as Record<string, unknown>)?.url && ((item.image_url as Record<string, unknown>).url as string).startsWith("data:")) {
        const url = (item.image_url as Record<string, unknown>).url as string;
        const commaIndex = url.indexOf(",");
        if (commaIndex !== -1) {
          const mimePart = url.substring(5, commaIndex); // skip "data:"
          const data = url.substring(commaIndex + 1);
          const mimeType = mimePart.split(";")[0];

          parts.push({
            inlineData: { mime_type: mimeType, data: data }
          });
        }
      } else if (item.type === OPENAI_BLOCK.IMAGE_URL && (item.image_url as Record<string, unknown>)?.url && ((((item.image_url as Record<string, unknown>).url as string).startsWith("http://") || ((item.image_url as Record<string, unknown>).url as string).startsWith("https://")))) {
        parts.push({
          fileData: { fileUri: (item.image_url as Record<string, unknown>).url, mimeType: remoteImageMimeType((item.image_url as Record<string, unknown>).url as string) }
        });
      } else if (item.type === OPENAI_BLOCK.INPUT_AUDIO && (item.input_audio as Record<string, unknown>)?.data) {
        const format = ((item.input_audio as Record<string, unknown>).format as string) || "wav";
        const mimeType = format === "mp3" ? "audio/mpeg" : `audio/${format}`;
        parts.push({
          inlineData: { mime_type: mimeType, data: (item.input_audio as Record<string, unknown>).data }
        });
      } else if (item.type === OPENAI_BLOCK.AUDIO_URL && (item.audio_url as Record<string, unknown>)?.url && ((item.audio_url as Record<string, unknown>).url as string).startsWith("data:")) {
        const url = (item.audio_url as Record<string, unknown>).url as string;
        const commaIndex = url.indexOf(",");
        if (commaIndex !== -1) {
          const mimePart = url.substring(5, commaIndex);
          const data = url.substring(commaIndex + 1);
          const mimeType = mimePart.split(";")[0];
          parts.push({
            inlineData: { mime_type: mimeType, data: data }
          });
        }
      } else if (item.type === OPENAI_BLOCK.FILE && (item.file as Record<string, unknown>)?.file_data && ((item.file as Record<string, unknown>).file_data as string).startsWith("data:")) {
        const url = (item.file as Record<string, unknown>).file_data as string;
        const commaIndex = url.indexOf(",");
        if (commaIndex !== -1) {
          const mimeType = url.substring(5, commaIndex).split(";")[0];
          const data = url.substring(commaIndex + 1);
          parts.push({ inlineData: { mime_type: mimeType, data: data } });
        }
      }
    }
  }

  return parts;
}

// Extract text content from OpenAI content
export function extractTextContent(content: string | Record<string, unknown>[], separator = "") {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.filter(c => c.type === OPENAI_BLOCK.TEXT).map(c => c.text).join(separator);
  }
  return "";
}

// Try parse JSON safely (null fallback on parse error; re-export keeps legacy API)
export function tryParseJSON(str: string) {
  return safeParseJSON(str, null);
}

// Generate request ID
export function generateRequestId() {
  return `agent-${crypto.randomUUID()}`;
}

// Generate session ID (binary-compatible format: UUID + timestamp)
export function generateSessionId() {
  return crypto.randomUUID() + Date.now().toString();
}

// Generate project ID
export function generateProjectId() {
  const adjectives = ["useful", "bright", "swift", "calm", "bold"];
  const nouns = ["fuze", "wave", "spark", "flow", "core"];
  const adj = adjectives[Math.floor(Math.random() * adjectives.length)];
  const noun = nouns[Math.floor(Math.random() * nouns.length)];
  return `${adj}-${noun}-${crypto.randomUUID().slice(0, 5)}`;
}

// Helper: Remove unsupported keywords recursively from object/array
// Also strips all vendor extension fields (x- prefixed) not supported by Gemini
function removeUnsupportedKeywords(obj: unknown, keywords: string[]) {
  if (!obj || typeof obj !== "object") return;

  if (Array.isArray(obj)) {
    for (const item of obj) {
      removeUnsupportedKeywords(item, keywords);
    }
    return;
  }

  const record = obj as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (keywords.includes(key) || key.startsWith("x-")) {
      delete record[key];
      continue;
    }

    const value = record[key];
    if (value && typeof value === "object") {
      removeUnsupportedKeywords(value, keywords);
    }
  }
}

// Convert const to enum
function convertConstToEnum(obj: Record<string, unknown>) {
  if (!obj || typeof obj !== "object") return;

  if (obj.const !== undefined && !obj.enum) {
    obj.enum = [obj.const];
    delete obj.const;
  }

  for (const value of Object.values(obj)) {
    if (value && typeof value === "object") {
      convertConstToEnum(value as Record<string, unknown>);
    }
  }
}

// Convert enum values to strings (Gemini requires string enum values + explicit type:"string")
function convertEnumValuesToStrings(obj: Record<string, unknown>) {
  if (!obj || typeof obj !== "object") return;

  if (obj.enum && Array.isArray(obj.enum)) {
    obj.enum = (obj.enum as unknown[]).map((v: unknown) => String(v));
    // Gemini API requires type:"string" when enum is present — without it returns 400
    if (!obj.type) {
      obj.type = "string";
    }
  }

  for (const value of Object.values(obj)) {
    if (value && typeof value === "object") {
      convertEnumValuesToStrings(value as Record<string, unknown>);
    }
  }
}

// Merge allOf schemas
function mergeAllOf(obj: Record<string, unknown>) {
  if (!obj || typeof obj !== "object") return;

  if (obj.allOf && Array.isArray(obj.allOf)) {
    const merged: Record<string, unknown> = {};

    for (const item of obj.allOf as Record<string, unknown>[]) {
      if (item.properties) {
        if (!merged.properties) merged.properties = {};
        Object.assign(merged.properties as Record<string, unknown>, item.properties);
      }
      if (item.required && Array.isArray(item.required)) {
        if (!merged.required) merged.required = [];
        for (const req of item.required as unknown[]) {
          if (!(merged.required as unknown[]).includes(req)) {
            (merged.required as unknown[]).push(req);
          }
        }
      }
    }

    delete obj.allOf;
    if (merged.properties) obj.properties = { ...(obj.properties as Record<string, unknown> || {}), ...(merged.properties as Record<string, unknown>) };
    if (merged.required) obj.required = [...((obj.required || []) as unknown[]), ...(merged.required as unknown[])];
  }

  for (const value of Object.values(obj)) {
    if (value && typeof value === "object") {
      mergeAllOf(value as Record<string, unknown>);
    }
  }
}

// Select best schema from anyOf/oneOf
function selectBest(items: Record<string, unknown>[]) {
  let bestIdx = 0;
  let bestScore = -1;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    let score = 0;
    const type = item.type;

    if (type === "object" || item.properties) {
      score = 3;
    } else if (type === "array" || item.items) {
      score = 2;
    } else if (type && type !== "null") {
      score = 1;
    }

    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  return bestIdx;
}

// Flatten anyOf/oneOf
function flattenAnyOfOneOf(obj: Record<string, unknown>) {
  if (!obj || typeof obj !== "object") return;

  if (obj.anyOf && Array.isArray(obj.anyOf) && (obj.anyOf as unknown[]).length > 0) {
    const nonNullSchemas = (obj.anyOf as Record<string, unknown>[]).filter((s: Record<string, unknown>) => s && s.type !== "null");
    if (nonNullSchemas.length > 0) {
      const bestIdx = selectBest(nonNullSchemas);
      const selected = nonNullSchemas[bestIdx];
      delete obj.anyOf;
      Object.assign(obj, selected);
    }
  }

  if (obj.oneOf && Array.isArray(obj.oneOf) && (obj.oneOf as unknown[]).length > 0) {
    const nonNullSchemas = (obj.oneOf as Record<string, unknown>[]).filter((s: Record<string, unknown>) => s && s.type !== "null");
    if (nonNullSchemas.length > 0) {
      const bestIdx = selectBest(nonNullSchemas);
      const selected = nonNullSchemas[bestIdx];
      delete obj.oneOf;
      Object.assign(obj, selected);
    }
  }

  for (const value of Object.values(obj)) {
    if (value && typeof value === "object") {
      flattenAnyOfOneOf(value as Record<string, unknown>);
    }
  }
}

// Flatten type arrays
function flattenTypeArrays(obj: Record<string, unknown>) {
  if (!obj || typeof obj !== "object") return;

  if (obj.type && Array.isArray(obj.type)) {
    const nonNullTypes = (obj.type as string[]).filter((t: string) => t !== "null");
    obj.type = pickSingleType(obj, nonNullTypes);
  }

  for (const value of Object.values(obj)) {
    if (value && typeof value === "object") {
      flattenTypeArrays(value as Record<string, unknown>);
    }
  }
}

// One type out of a JSON Schema type list: the structural one when the node
// carries its structure (properties → object, items → array), else the most
// permissive scalar.
function pickSingleType(obj: Record<string, unknown>, types: string[]): string {
  if (types.length === 0) return "string";
  if (types.length === 1) return types[0];
  if (obj.properties && types.includes("object")) return "object";
  if (obj.items && typeof obj.items === "object" && types.includes("array")) return "array";
  for (const t of ["string", "number", "integer", "boolean"]) if (types.includes(t)) return t;
  return types[0];
}

// Gemini's Schema proto: `items` only on ARRAY, `properties`/`required` only on
// OBJECT, else 400. Walks schema positions only — the `properties` map is a
// dictionary, so a parameter literally named `items` or `properties` survives.
function enforceTypeConstraints(node: unknown): void {
  if (!node || typeof node !== "object" || Array.isArray(node)) return;
  const obj = node as Record<string, unknown>;
  if (obj.properties && typeof obj.properties === "object" && !Array.isArray(obj.properties)) {
    for (const sub of Object.values(obj.properties as Record<string, unknown>)) enforceTypeConstraints(sub);
  }
  if (obj.items) enforceTypeConstraints(obj.items);
  if (obj.additionalProperties && typeof obj.additionalProperties === "object") enforceTypeConstraints(obj.additionalProperties);
  for (const key of ["anyOf", "oneOf", "allOf"]) {
    if (Array.isArray(obj[key])) for (const sub of obj[key] as unknown[]) enforceTypeConstraints(sub);
  }

  if (obj.type === "array") {
    const items = obj.items as Record<string, unknown> | undefined;
    if (!items || typeof items !== "object" || Object.keys(items).length === 0) obj.items = { type: "string" };
    else if (!items.type) items.type = items.properties ? "object" : items.items ? "array" : "string";
  } else if (obj.type !== undefined) {
    delete obj.items;
  }
  if (obj.type !== undefined && obj.type !== "object") {
    delete obj.properties;
    delete obj.required;
  }
}

// Infer missing type=object when properties exist (Gemini requires explicit type)
function ensureObjectType(obj: Record<string, unknown>) {
  if (!obj || typeof obj !== "object") return;
  if (obj.properties && !obj.type) obj.type = "object";
  for (const [key, v] of Object.entries(obj)) {
    if (!v || typeof v !== "object") continue;
    // The `properties` map is a dictionary of schemas, not a schema node. A parameter
    // that is itself called "properties" would otherwise make the map look like a node
    // with `properties` and no `type`, and get a bogus `type: "object"` entry.
    if (key === "properties" && !Array.isArray(v)) {
      for (const sub of Object.values(v as Record<string, unknown>)) ensureObjectType(sub as Record<string, unknown>);
    } else {
      ensureObjectType(v as Record<string, unknown>);
    }
  }
}

// Clean JSON Schema for Antigravity API compatibility - removes unsupported keywords recursively
export function cleanJSONSchemaForAntigravity(schema: Record<string, unknown>) {
  if (!schema || typeof schema !== "object") return schema;

  // Mutate directly (schema is only used once per request)
  const cleaned = schema;

  // Phase 1: Convert and prepare
  convertConstToEnum(cleaned);
  convertEnumValuesToStrings(cleaned);

  // Phase 2: Flatten complex structures
  mergeAllOf(cleaned);
  flattenAnyOfOneOf(cleaned);
  flattenTypeArrays(cleaned);

  // Phase 2.5: Infer missing type=object when properties exist (Gemini requirement)
  ensureObjectType(cleaned);

  // Phase 3: Remove all unsupported keywords at ALL levels (including inside arrays)
  removeUnsupportedKeywords(cleaned, UNSUPPORTED_SCHEMA_CONSTRAINTS);

  // Phase 4: Cleanup required fields recursively
  function cleanupRequired(obj: Record<string, unknown>) {
    if (!obj || typeof obj !== "object") return;

    if (obj.required && Array.isArray(obj.required) && obj.properties) {
      const validRequired = (obj.required as string[]).filter((field: string) =>
        Object.prototype.hasOwnProperty.call(obj.properties, field)
      );
      if (validRequired.length === 0) {
        delete obj.required;
      } else {
        obj.required = validRequired;
      }
    }

    // Recurse into nested objects
    for (const value of Object.values(obj)) {
      if (value && typeof value === "object") {
        cleanupRequired(value as Record<string, unknown>);
      }
    }
  }

  cleanupRequired(cleaned);

  // Phase 5: Add placeholder for empty object schemas (Antigravity requirement)
  function addPlaceholders(obj: Record<string, unknown>) {
    if (!obj || typeof obj !== "object") return;

    // Empty schema {} (no type, no properties) after $ref removal — treat as object with placeholder
    if (Object.keys(obj).length === 0) {
      obj.type = "object";
      obj.properties = {
        reason: {
          type: "string",
          description: "Brief explanation of why you are calling this tool"
        }
      };
      obj.required = ["reason"];
      return;
    }

    if (obj.type === "object") {
      if (!obj.properties || Object.keys(obj.properties).length === 0) {
        obj.properties = {
          reason: {
            type: "string",
            description: "Brief explanation of why you are calling this tool"
          }
        };
        obj.required = ["reason"];
      }
    }

    // Recurse into nested objects
    for (const value of Object.values(obj)) {
      if (value && typeof value === "object") {
        addPlaceholders(value as Record<string, unknown>);
      }
    }
  }

  addPlaceholders(cleaned);

  // Phase 6: Gemini protobuf type predicates (items only on array, properties/required only on object).
  enforceTypeConstraints(cleaned);

  return cleaned;
}

// Merge adjacent same-role turns, strip empty parts, and make sure the
// conversation opens on a user turn (Gemini rejects all three).
export function normalizeGeminiContents(contents: Record<string, unknown>[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const c of contents || []) {
    if (!c?.role || !Array.isArray(c.parts)) continue;
    const parts = (c.parts as Record<string, unknown>[]).filter(p => p && Object.keys(p).length > 0);
    if (parts.length === 0) continue;
    const last = out.at(-1);
    if (last?.role === c.role) (last.parts as unknown[]).push(...parts);
    else out.push({ ...c, parts: [...parts] });
  }
  if (out.length > 0 && out[0].role !== "user") {
    out.unshift({ role: "user", parts: [{ text: "..." }] });
  }
  return out;
}
