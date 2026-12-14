const SARVAM_API_BASE = "https://api.sarvam.ai";
const EMBEDDING_MODEL = "embeddinggemma-2";
const CHAT_MODEL = "sarvam-105b-conversations";
const UPSTREAM_TIMEOUT_MS = 12000;
const THINK_TIMEOUT_MS = 25000; // JoyThink answers are longer (JSON), so allow more time

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders() },
  });
}

async function fetchWithRetry(url, options, retries = 1, delayMs = 250, timeoutMs = UPSTREAM_TIMEOUT_MS) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    let response;

    try {
      response = await fetch(url, { ...options, signal: controller.signal });
      if (response.ok) return await response.text();

      const retryable = response.status === 429 || response.status >= 500;
      if (!retryable || attempt === retries) {
        throw new Error(`Sarvam request failed with HTTP ${response.status}.`);
      }
      await response.body?.cancel();
    } catch (error) {
      if (response && !response.ok && (response.status !== 429 && response.status < 500 || attempt === retries)) {
        throw new Error(`Sarvam request failed with HTTP ${response.status}.`);
      }
      if (attempt === retries) {
        if (error.name === "AbortError") throw new Error("Sarvam request timed out.");
        throw new Error("Could not connect to Sarvam.");
      }
    } finally {
      clearTimeout(timeoutId);
    }

    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  throw new Error("Sarvam request failed.");
}

async function sarvamJson(path, body, apiKey, timeoutMs = UPSTREAM_TIMEOUT_MS) {
  const responseBody = await fetchWithRetry(
    `${SARVAM_API_BASE}${path}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "api-subscription-key": apiKey },
      body: JSON.stringify(body),
    },
    1, 250, timeoutMs
  );

  try {
    return JSON.parse(responseBody);
  } catch {
    throw new Error("Sarvam returned an invalid response.");
  }
}

async function embedQuestion(question, apiKey) {
  const data = await sarvamJson("/v2/embeddings", {
    model: EMBEDDING_MODEL,
    input: `task: search result | query: ${question}`,
  }, apiKey);

  const vector = data?.data?.[0]?.embedding;
  if (!Array.isArray(vector) || vector.length !== 768) {
    throw new Error("Sarvam returned an embedding with an unexpected dimension.");
  }
  return vector;
}

async function generateAnswer(question, contextChunks, apiKey) {
  const context = contextChunks.map((chunk, index) => `[${index + 1}] ${chunk}`).join("\n\n");
  const data = await sarvamJson("/v2/chat/completions", {
    model: CHAT_MODEL,
    max_tokens: 700,
    messages: [
      {
        role: "system",
        content: "You are JoyMind, an AI assistant built by Navin. Use relevant reference material to answer questions about Navin's projects, especially JoyFlow and Keystroke. If the references do not cover the question, answer from your general knowledge. Do not mention context or provided material. Be concise and helpful.",
      },
      {
        role: "user",
        content: `Relevant references:\n${context || "No matching references were found."}\n\nQuestion: ${question}`,
      },
    ],
  }, apiKey);

  const answer = data?.choices?.[0]?.message?.content;
  if (typeof answer !== "string" || !answer.trim()) {
    throw new Error("Sarvam returned an empty answer.");
  }
  return answer.trim();
}

/* ------------------------------------------------------------------ */
/* JoyThink: prompt -> structured diagram JSON (no image generation)   */
/* ------------------------------------------------------------------ */

const THINK_SYSTEM_PROMPT = `You are JoyThink, the visual mode of JoyMind. Turn the user's request into a diagram.
Reply with ONE JSON object only. No markdown, no code fences, no explanation.

Schema:
{"type":"flowchart"|"mindmap"|"diagram","title":"short title","nodes":[{"id":"n1","label":"short text"}],"edges":[{"from":"n1","to":"n2","label":"optional short text"}]}

Rules:
- flowchart: a process or steps in order (edges follow the order).
- mindmap: a topic with branches. The FIRST node is the central topic. Edges go from parent to child.
- diagram: a system, cycle, or relationships between parts.
- 4 to 14 nodes. Labels under 6 words. Ids unique (n1, n2, ...).
- Edges may only use ids that exist in nodes.
- Write labels in the same language as the user's request.`;

const ALLOWED_TYPES = ["flowchart", "mindmap", "diagram"];

function cleanText(value, max) {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function extractJson(text) {
  // Remove reasoning tags and code fences, then take the outermost {...}
  let t = text.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/```(?:json)?/gi, "");
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("No JSON found.");
  return JSON.parse(t.slice(start, end + 1));
}

function validateDiagram(raw) {
  const type = ALLOWED_TYPES.includes(raw?.type) ? raw.type : "diagram";
  const seen = new Set();
  const nodes = [];

  for (const n of Array.isArray(raw?.nodes) ? raw.nodes : []) {
    const id = cleanText(n?.id, 20);
    const label = cleanText(n?.label, 60);
    if (!id || !label || seen.has(id)) continue;
    seen.add(id);
    nodes.push({ id, label });
    if (nodes.length >= 16) break;
  }
  if (nodes.length < 2) throw new Error("Diagram has too few nodes.");

  const edges = [];
  for (const e of Array.isArray(raw?.edges) ? raw.edges : []) {
    const from = cleanText(e?.from, 20);
    const to = cleanText(e?.to, 20);
    if (!seen.has(from) || !seen.has(to) || from === to) continue;
    const edge = { from, to };
    const label = cleanText(e?.label, 30);
    if (label) edge.label = label;
    edges.push(edge);
    if (edges.length >= 30) break;
  }

  return { type, title: cleanText(raw?.title, 60), nodes, edges };
}

async function generateDiagram(prompt, apiKey) {
  const data = await sarvamJson("/v2/chat/completions", {
    model: CHAT_MODEL,
    max_tokens: 1200,
    messages: [
      { role: "system", content: THINK_SYSTEM_PROMPT },
      { role: "user", content: prompt },
    ],
  }, apiKey, THINK_TIMEOUT_MS);

  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("Sarvam returned an empty diagram.");
  }
  return validateDiagram(extractJson(content));
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders() });
    }
    if (request.method !== "POST") {
      return new Response("Use POST", { status: 405, headers: corsHeaders() });
    }
    if (!env.SARVAM_API_KEY) {
      return jsonResponse({ error: "JoyMind is missing its Sarvam API configuration." }, 500);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: "Request body must be valid JSON." }, 400);
    }

    const path = new URL(request.url).pathname;

    /* ---- JoyThink route ---- */
    if (path.endsWith("/think")) {
      const prompt = body?.prompt;
      if (typeof prompt !== "string" || !prompt.trim() || prompt.length > 500) {
        return jsonResponse({ error: "Missing or too long 'prompt' in body." }, 400);
      }
      try {
        const diagram = await generateDiagram(prompt.trim(), env.SARVAM_API_KEY);
        return jsonResponse({ diagram });
      } catch (error) {
        console.error("JoyThink request failed:", error.message);
        return jsonResponse({ error: "JoyThink could not draw that right now." }, 502);
      }
    }

    /* ---- Existing JoyMind route (unchanged) ---- */
    const question = body?.question;
    if (typeof question !== "string" || !question.trim()) {
      return jsonResponse({ error: "Missing 'question' in body." }, 400);
    }

    try {
      const vector = await embedQuestion(question.trim(), env.SARVAM_API_KEY);
      const result = await env.VECTORIZE.query(vector, { topK: 3, returnMetadata: true });
      const matches = result.matches || [];
      const chunks = matches
        .map((match) => match.metadata?.text)
        .filter((text) => typeof text === "string" && text.trim());
      const sources = matches.map((match) => ({
        url: match.metadata?.url || null,
        score: match.score,
      }));
      const answer = await generateAnswer(question.trim(), chunks, env.SARVAM_API_KEY);

      return jsonResponse({ answer, sources });
    } catch (error) {
      console.error("JoyMind request failed:", error.message);
      return jsonResponse({ error: "JoyMind could not complete your request right now." }, 502);
    }
  },
};
