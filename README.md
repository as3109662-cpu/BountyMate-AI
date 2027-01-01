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

## Android app

The native Android client is in [`android/`](android/). It uses Kotlin, Jetpack Compose Material 3, and connects to the same REST/WebSocket endpoints as the browser war room.

Requirements: Android Studio or Android SDK Platform 35, JDK 17+, and an authorized backend. Start the backend with `npm start`; for the Android emulator, the app defaults to `http://10.0.2.2:8080`. A physical device needs a reachable backend URL configured in the app. Since the backend binds to localhost by default, expose it to a trusted LAN only when needed (`HOST=0.0.0.0`) and use suitable network protections.

Build and install a locally signed debug APK:

```sh
cd android
./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

To produce a signed release APK, create a private keystore and pass its settings through environment variables; never commit the keystore:

```sh
keytool -genkeypair -v -keystore bountymate-release.jks -alias bountymate \
  -keyalg RSA -keysize 2048 -validity 10000
export BMT_RELEASE_STORE_FILE="$PWD/bountymate-release.jks"
export BMT_RELEASE_STORE_PASSWORD="your-keystore-password"
export BMT_RELEASE_KEY_ALIAS="bountymate"
export BMT_RELEASE_KEY_PASSWORD="your-key-password"
./gradlew assembleRelease
```

Without those signing variables, `assembleRelease` builds an **unsigned** APK. The `Android build` GitHub Actions workflow builds debug and release variants and uploads both as a workflow artifact; it does not publish an empty package.
