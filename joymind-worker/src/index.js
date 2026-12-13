const SARVAM_API_BASE = "https://api.sarvam.ai";
const EMBEDDING_MODEL = "embeddinggemma-2";
const CHAT_MODEL = "sarvam-105b-conversations";
const UPSTREAM_TIMEOUT_MS = 12000;
const DIAGRAM_TYPES = new Set(["flowchart", "mindmap", "concept-map"]);
const NODE_KINDS = new Set(["central", "start", "process", "decision", "topic", "outcome"]);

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
    headers: {
      "Content-Type": "application/json",
      ...corsHeaders(),
    },
  });
}

async function fetchWithRetry(url, options, retries = 1, delayMs = 250) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    let response;

    try {
      response = await fetch(url, {
        ...options,
        signal: controller.signal,
      });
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
        if (error.name === "AbortError") {
          throw new Error("Sarvam request timed out.");
        }
        throw new Error("Could not connect to Sarvam.");
      }
    } finally {
      clearTimeout(timeoutId);
    }

    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  throw new Error("Sarvam request failed.");
}

async function sarvamJson(path, body, apiKey) {
  const responseBody = await fetchWithRetry(`${SARVAM_API_BASE}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "api-subscription-key": apiKey,
    },
    body: JSON.stringify(body),
  });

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

function validateDiagram(value, requestedType) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Sarvam returned an invalid diagram.");
  }

  const { type, title, summary, nodes, edges } = value;
  if (!DIAGRAM_TYPES.has(type) || (requestedType !== "auto" && type !== requestedType)) {
    throw new Error("Sarvam returned an unsupported diagram type.");
  }
  if (typeof title !== "string" || !title.trim() || title.length > 100) {
    throw new Error("Sarvam returned an invalid diagram title.");
  }
  if (typeof summary !== "string" || !summary.trim() || summary.length > 360) {
    throw new Error("Sarvam returned an invalid diagram summary.");
  }
  if (!Array.isArray(nodes) || nodes.length < 2 || nodes.length > 10) {
    throw new Error("Sarvam returned an invalid number of diagram nodes.");
  }
  if (!Array.isArray(edges) || edges.length < 1 || edges.length > 14) {
    throw new Error("Sarvam returned an invalid number of diagram connections.");
  }

  const nodeIds = new Set();
  const safeNodes = nodes.map((node) => {
    if (!node || typeof node !== "object" || Array.isArray(node)) {
      throw new Error("Sarvam returned an invalid diagram node.");
    }
    if (typeof node.id !== "string" || !/^[a-zA-Z0-9_-]{1,24}$/.test(node.id) || nodeIds.has(node.id)) {
      throw new Error("Sarvam returned an invalid diagram node ID.");
    }
    if (typeof node.label !== "string" || !node.label.trim() || node.label.length > 90) {
      throw new Error("Sarvam returned an invalid diagram label.");
    }
    if (!NODE_KINDS.has(node.kind)) {
      throw new Error("Sarvam returned an invalid diagram node kind.");
    }
    nodeIds.add(node.id);
    return {
      id: node.id,
      label: node.label.trim(),
      kind: node.kind,
    };
  });

  const safeEdges = edges.map((edge) => {
    if (!edge || typeof edge !== "object" || Array.isArray(edge)) {
      throw new Error("Sarvam returned an invalid diagram connection.");
    }
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to) || edge.from === edge.to) {
      throw new Error("Sarvam returned a connection to an unknown diagram node.");
    }
    if (edge.label !== undefined && (typeof edge.label !== "string" || edge.label.length > 50)) {
      throw new Error("Sarvam returned an invalid connection label.");
    }
    return {
      from: edge.from,
      to: edge.to,
      ...(edge.label?.trim() ? { label: edge.label.trim() } : {}),
    };
  });

  return {
    type,
    title: title.trim(),
    summary: summary.trim(),
    nodes: safeNodes,
    edges: safeEdges,
  };
}

async function generateDiagram(question, requestedType, apiKey) {
  const data = await sarvamJson("/v2/chat/completions", {
    model: CHAT_MODEL,
    max_tokens: 1000,
    temperature: 0.3,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content: `You are JoyMind Think, a student-friendly visual learning assistant. Create a clear, factually sound diagram for the user's topic. Return only a JSON object with this exact shape: {"type":"flowchart|mindmap|concept-map","title":"short title","summary":"one-sentence explanation","nodes":[{"id":"n1","label":"short readable label","kind":"central|start|process|decision|topic|outcome"}],"edges":[{"from":"n1","to":"n2","label":"optional short relation"}]}. Use 2 to 10 nodes and 1 to 14 edges. Every edge must reference existing node IDs. Use concise labels, no markdown, no HTML, and no extra fields. For requested type "${requestedType}", use that type; for "auto", choose the clearest diagram type. A flowchart should show an ordered process, a mindmap should branch from a central topic, and a concept-map should show meaningful relationships.`,
      },
      {
        role: "user",
        content: question,
      },
    ],
  }, apiKey);

  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("Sarvam returned an empty diagram.");
  }

  let diagram;
  try {
    const jsonContent = content.trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/, "");
    diagram = JSON.parse(jsonContent);
  } catch {
    throw new Error("Sarvam returned invalid diagram JSON.");
  }

  return validateDiagram(diagram, requestedType);
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders() });
    }

    if (request.method !== "POST") {
      return new Response("Use POST", { status: 405, headers: corsHeaders() });
    }

    const route = new URL(request.url).pathname;
    if (route !== "/ask" && route !== "/think") {
      return jsonResponse({ error: "Route not found." }, 404);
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

    const question = body?.question;
    if (typeof question !== "string" || !question.trim()) {
      return jsonResponse({ error: "Missing 'question' in body." }, 400);
    }

    if (route === "/think") {
      const requestedType = body.diagramType ?? "auto";
      if (typeof requestedType !== "string" || (requestedType !== "auto" && !DIAGRAM_TYPES.has(requestedType))) {
        return jsonResponse({ error: "diagramType must be auto, flowchart, mindmap, or concept-map." }, 400);
      }

      try {
        const diagram = await generateDiagram(question.trim(), requestedType, env.SARVAM_API_KEY);
        return jsonResponse(diagram);
      } catch (error) {
        console.error("JoyMind think request failed:", error.message);
        return jsonResponse({ error: "JoyMind could not create that diagram right now." }, 502);
      }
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
