import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { classify } from "./mock-ai.mjs";

const html = await readFile(new URL("./index.html", import.meta.url));
const ALLOWED_TOPICS = new Set(["delivery", "pricing", "other"]);
const AI_TIMEOUT_MS = 300;
const MAX_BODY_BYTES = 1024 * 1024;

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Error("body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isValidModelResult(result) {
  return (
    result !== null &&
    typeof result === "object" &&
    !Array.isArray(result) &&
    ALLOWED_TOPICS.has(result.topic) &&
    isNonEmptyString(result.draft)
  );
}

async function callModel(text) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("model timeout"));
    }, AI_TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      classify(text, { signal: controller.signal }),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function triage(text) {
  try {
    const raw = await callModel(text);
    const result = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!isValidModelResult(result)) {
      return { status: "manual_review", topic: null, draft: null };
    }
    return { status: "ready", topic: result.topic, draft: result.draft.trim() };
  } catch {
    return { status: "manual_review", topic: null, draft: null };
  }
}

async function handleTriage(request, response) {
  let payload;
  try {
    payload = JSON.parse(await readBody(request));
  } catch {
    return json(response, 400, { status: "invalid_input" });
  }

  if (
    payload === null ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    !isNonEmptyString(payload.text)
  ) {
    return json(response, 400, { status: "invalid_input" });
  }

  return json(response, 200, await triage(payload.text));
}

export function createTriageServer() {
  return createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(html);
      return;
    }
    if (request.method !== "POST" || request.url !== "/api/triage") {
      return json(response, 404, { status: "not_found" });
    }
    try {
      await handleTriage(request, response);
    } catch {
      if (!response.headersSent) json(response, 500, { status: "server_error" });
      else response.end();
    }
  });
}

const isEntryPoint =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntryPoint) {
  createTriageServer().listen(Number(process.env.PORT || 3000), "127.0.0.1");
}
