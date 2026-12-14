# JoyMind Worker

This Worker serves `POST /ask`, uses Sarvam for chat and embeddings, and retrieves
reference chunks from the existing Cloudflare Vectorize index.

## Configure and deploy

From this directory, set the API key as a Cloudflare secret and deploy:

```powershell
npx wrangler secret put SARVAM_API_KEY
npx wrangler deploy
```

Do not put the API key in `wrangler.jsonc`, source code, or the browser.

## Rebuild the Vectorize data

The existing `joymind-index` was populated with Gemini embeddings. Although
Sarvam's `embeddinggemma-2` also returns 768-dimensional vectors, its vectors
are not compatible with Gemini's vector space. Re-embed and upsert the source
documents using Sarvam's `embeddinggemma-2` before relying on retrieved
references. The embedding input prefix for indexed documents is
`title: none | text: `.
