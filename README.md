# BountyMate AI Research War Room

A self-hosted, multi-agent research room. Agents share a persisted session, receive one another's actual model responses as context, and can independently challenge or review conclusions. The service does not initiate target scans or network tests; use it to analyze evidence and materials you are authorized to provide.

## Requirements

- Node.js 22.5 or newer (uses the built-in SQLite module; Node may print its experimental-module warning).
- An API key for an OpenAI-compatible chat-completions provider.

## Run locally

```sh
export AI_API_KEY="your-provider-api-key"
# Optional: AI_BASE_URL, AI_PROVIDER, AI_MODEL, AI_FALLBACK_MODEL, HOST, PORT, DB_PATH
npm start
```

Open `http://127.0.0.1:8080`. The server binds to localhost by default. Configure a key only in the server environment; it is never sent to the browser. `AI_BASE_URL` must be a trusted chat-completions endpoint. Provider/model identity and returned token usage are recorded per response. If no key is configured, the application reports the configuration error and does not fabricate agent messages.

Create a session with an authorized scope and supplied research context, choose participating agents, and start discussion. The orchestration calls the Lead Researcher, selected specialists, False Positive Reviewer, Verification Agent, and Report Writer through real model API requests. Each actual response and explicit system event is stored in the local SQLite database. Pause takes effect between tasks; Stop cancels in-flight requests. Session transcripts, task history, findings, and agent usage can be searched and exported as JSON.

## Configuration

| Variable | Default | Description |
|---|---|---|
| `AI_API_KEY` (`OPENAI_API_KEY` fallback) | — | Secret for the configured model provider |
| `AI_BASE_URL` | OpenAI chat completions URL | Trusted OpenAI-compatible endpoint |
| `AI_PROVIDER` | `OpenAI-compatible` | Provider label displayed and stored with responses |
| `AI_MODEL` | `gpt-4o-mini` | Model sent for each agent request |
| `AI_FALLBACK_MODEL` | — | Optional actual provider model attempted after a failed request |
| `HOST` | `127.0.0.1` | Bind address; keep local unless deployed behind appropriate access controls |
| `PORT` | `8080` | HTTP and WebSocket port |
| `DB_PATH` | `./data/bountymate.sqlite` | SQLite database path |

This initial version intentionally does not implement user authentication or multi-tenant access controls. Do not expose it to an untrusted network; use localhost or a trusted, access-controlled deployment.

## Validate

```sh
npm test
```
