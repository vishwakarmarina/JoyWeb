const SARVAM_API_BASE = "https://api.sarvam.ai";
const EMBEDDING_MODEL = "embeddinggemma-2";
const CHAT_MODEL = "sarvam-105b-conversations";
const UPSTREAM_TIMEOUT_MS = 12000;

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
