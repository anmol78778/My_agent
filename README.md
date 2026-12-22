# AutomateAI

> **Full-stack agentic AI automation platform** built with **React 19, Node.js, Express 5, MongoDB, LangGraph, and Model Context Protocol (MCP)** — enabling users to create custom AI agents that browse the web, manage Gmail & Google Calendar, interact with Instagram Business accounts, and execute sensitive actions safely behind **Human-in-the-Loop approval cards**.

![Node.js](https://img.shields.io/badge/Node.js-22+-339933?logo=node.js&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-Mongoose_9-47A248?logo=mongodb&logoColor=white)
![LangGraph](https://img.shields.io/badge/LangGraph-HITL_Workflows-1C3C3C)
![MCP](https://img.shields.io/badge/MCP-Stdio_Tool_Server-6E56CF)

---

## Highlights

- **Custom AI Agent Builder (Create, Edit & Manage):** Configure agents with custom names, instructions, knowledge bases, and granular per-agent tool permissions.
- **Model Context Protocol (MCP) Tool Server:** Dedicated stdio MCP server exposing **10 external tools** across Web Search, Gmail, Google Calendar, and Instagram Graph API (plus a safe local arithmetic calculator).
- **Human-in-the-Loop (HITL) Approval Workflow:** Destructive or external write actions (`send_email`, `create_calendar_event`, `delete_calendar_event`, `publish_instagram_image`) pause LangGraph execution via `interrupt()` and display interactive **Approve & Execute / Reject** cards before running.
- **Persistent Chat History & URL State Sync:** Readable MongoDB collections (`conversations`, `messages`, `actionlogs`) with date-grouped sidebar, live search, inline rename, deletion with checkpoint cleanup, and `/?c=<conversationId>` reload persistence.
- **Production-Grade Security:** Firebase Google Sign-In → HTTP-only JWT session cookies, **AES-256-GCM** encrypted OAuth tokens at rest, short-lived internal HS256 JWTs between backend and MCP server, strict per-user tenant isolation, security headers, and rate limiting.
- **Performance Optimisations:** Single shared MongoDB `MongoClient` reused by Mongoose and LangGraph `MongoDBSaver`, `limit + 1` cursor-style pagination, `secondaryPreferred` read routing, LRU-cached compiled agent graphs, background MCP warmup, and non-blocking parallel persistence for normal chat turns.

---

## System Architecture

```mermaid
flowchart LR
    UI["React 19 + Vite + Redux Toolkit"] -->|HTTP-only Cookie JWT| API["Express 5 API"]
    API -->|Auth Verify| FB["Firebase Admin"]
    API -->|Read/Write + Shared Pool| DB[("MongoDB Atlas\nconversations · messages · actionlogs\nusers · agents · integrations · langgraph")]
    API -->|Invoke / Resume| LG["LangGraph StateGraph\n(HITL interrupt & Command)"]
    LG -->|Inference| LLM["Groq LLM\n(openai/gpt-oss-120b)"]
    LG -->|Stdio + Short-Lived JWT| MCP["MCP Server\n(automate-ai-mcp-server)"]
    MCP --> GMAIL["Gmail API v1"]
    MCP --> CAL["Google Calendar API v3"]
    MCP --> IG["Meta / Instagram Graph API"]
    MCP --> TAV["Tavily Web Search API"]
```

---

## Available Agent Tools

| Category | Tool ID (UI) | MCP / Local Tool | Approval Required | Capabilities |
| :--- | :--- | :--- | :---: | :--- |
| **Utilities** | `calculator` | `calculator` *(local)* | No | Safe recursive-descent arithmetic parser (`+`, `-`, `*`, `/`, `%`, `^`, parentheses) — zero `eval`. |
| **Utilities** | `web.search` | `web_search` | No | Real-time web, news, and weather search via Tavily. |
| **Gmail** | `gmail.read` | `list_emails`, `read_email` | No | Gmail search syntax (`in:inbox`, `is:unread`, `from:`, `subject:`), full MIME decoding (`text/plain` + HTML fallback), attachment metadata. |
| **Gmail** | `gmail.send` | `send_email` | **Yes** | Sends RFC 2045 base64 UTF-8 emails with optional `cc`, `bcc`, `threadId`, and `inReplyTo`. |
| **Calendar** | `calendar.read` | `list_calendar_events` | No | Upcoming/range event lookup with timezone support (default `Asia/Kolkata`). |
| **Calendar** | `calendar.create` | `create_calendar_event` | **Yes** | Creates events with summary, description, location, ISO 8601 offset timestamps, and attendees. |
| **Calendar** | `calendar.delete` | `delete_calendar_event` | **Yes** | Deletes an event by `eventId`. |
| **Instagram** | `instagram.read` | `get_instagram_profile`, `list_instagram_media` | No | Reads Business/Creator profile stats and recent posts with engagement metrics. |
| **Instagram** | `instagram.publish` | `publish_instagram_image` | **Yes** | Full 2-step Graph API flow (create media container → poll `status_code` → `media_publish` → fetch permalink). Validates public `https://` image URLs. |

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, Vite 8, Tailwind CSS v4, Base UI / shadcn components, Redux Toolkit, React Router 7, Axios, Lucide Icons, React Icons |
| **Backend** | Node.js (ESM), Express 5, Mongoose 9, MongoDB Driver 7, Zod 4, JSON Web Tokens, Axios, `dotenv`, `cookie-parser`, `cors` |
| **AI & Orchestration** | LangChain Core, LangGraph (`StateGraph`, `interrupt`, `Command`), `@langchain/groq`, `@langchain/langgraph-checkpoint-mongodb`, `@langchain/mcp-adapters`, `@modelcontextprotocol/server`, `@langchain/tavily` |
| **Auth & Integrations** | Firebase Auth + Firebase Admin SDK, Google OAuth 2.0 (`googleapis`), Meta / Instagram Graph API, Node.js `crypto` (AES-256-GCM) |

---

## Project Structure

```text
AutomateAI/
├── Backend/
│   ├── config/
│   │   ├── constants.js          # Shared tool IDs, service names, MCP JWT claims
│   │   ├── db.js                 # Pooled Mongoose connection with IPv4 + retry backoff
│   │   ├── encrypt-decrypt.js    # AES-256-GCM token encryption/decryption
│   │   ├── firebase.js           # Firebase Admin initialization
│   │   ├── googleOAuth.js        # Per-request Google OAuth2 client & scopes
│   │   └── mongoClient.js        # Shared MongoClient checkpointer reusing Mongoose pool
│   ├── controllers/
│   │   ├── agent.controller.js   # Scoped Agent CRUD
│   │   ├── auth.controller.js    # Firebase token verification + HTTP-only JWT cookie
│   │   ├── chat.controller.js    # Fast-path chat, HITL approve, history & audit logs
│   │   └── integration.controller.js # Google & Instagram OAuth connect/callback/disconnect
│   ├── mcp/
│   │   ├── langraph-mcp.js       # Cached stdio MCPAdapter client
│   │   └── server.js             # MCP server exposing Gmail, Calendar, Instagram & Search tools
│   ├── middleware/
│   │   ├── protect.js            # JWT session auth middleware
│   │   └── security.js           # Security headers, timing/error logger, rate limiter
│   ├── models/
│   │   ├── actionLog.model.js    # Audit trail for approval-gated actions
│   │   ├── agent.model.js        # Custom agent schema (per-user unique name index)
│   │   ├── conversation.model.js # Readable conversation metadata & indexes
│   │   ├── integration.model.js  # Encrypted OAuth credentials & status
│   │   ├── message.model.js      # Readable chat messages, approval state & latencyMs
│   │   └── user.model.js         # User schema
│   ├── routes/
│   │   ├── agent.routes.js
│   │   ├── auth.routes.js
│   │   ├── chat.routes.js
│   │   └── integration.routes.js
│   ├── utils/
│   │   ├── agentGraph.js         # Cached LangGraph agent with tool filtering & HITL node
│   │   └── chatGraph.js          # Default assistant LangGraph workflow
│   ├── index.js                  # Express 5 entry point, warmup & graceful shutdown
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   │   ├── ui/               # Base UI / shadcn primitives
│   │   │   ├── ChatHistorySidebar.jsx
│   │   │   ├── ChatMarkdown.jsx  # Safe zero-dependency JSX Markdown renderer
│   │   │   └── login-form.jsx
│   │   ├── features/             # Axios API modules (auth, agent, chat, integration)
│   │   ├── lib/                  # Tool catalog & utility helpers
│   │   ├── pages/                # Home, Agents, CreateAgent (Create/Edit), Integration, Login
│   │   ├── redux/                # Redux Toolkit slices & store
│   │   ├── App.jsx
│   │   ├── api.js
│   │   └── firebase.js
│   └── package.json
└── README.md
```

---

## API Reference

### Auth (`/api/auth`)
| Method | Endpoint | Auth | Description |
| :--- | :--- | :---: | :--- |
| `POST` | `/login` | Public | Verify Firebase ID token, upsert user, set HTTP-only JWT cookie |
| `POST` | `/logout` | Public | Clear session cookie |
| `GET` | `/me` | Cookie | Return authenticated user profile |

### Agents (`/api/agent`)
| Method | Endpoint | Auth | Description |
| :--- | :--- | :---: | :--- |
| `POST` | `/create` | Cookie | Create a new agent (name unique per user) |
| `GET` | `/all` | Cookie | List user's agents |
| `GET` | `/:id` | Cookie | Get agent by ID (tenant-scoped) |
| `PUT` | `/:id` | Cookie | Update agent instructions, knowledge base, or enabled tools |
| `DELETE` | `/:id` | Cookie | Delete agent (tenant-scoped) |

### Chat & History (`/api/chat`)
| Method | Endpoint | Auth | Description |
| :--- | :--- | :---: | :--- |
| `POST` | `/` | Cookie | Send message to Default Chat |
| `POST` | `/agent` | Cookie | Send message to a selected custom agent |
| `POST` | `/agent/approve` | Cookie | Resume paused HITL action (`approved: true/false`) |
| `GET` | `/conversations` | Cookie | Paginated history (`?page=1&limit=30&search=...`) |
| `GET` | `/conversations/:id` | Cookie | Load conversation metadata and messages |
| `PATCH` | `/conversations/:id` | Cookie | Rename a conversation |
| `DELETE` | `/conversations/:id` | Cookie | Delete conversation, messages, action logs & LangGraph checkpoints |
| `GET` | `/logs` | Cookie | Fetch recent approval action audit logs |

### Integrations (`/api/integrations`)
| Method | Endpoint | Auth | Description |
| :--- | :--- | :---: | :--- |
| `GET` | `/all` | Cookie | Get Gmail, Calendar & Instagram connection status + env config flags |
| `GET` | `/google/connect` | Cookie | Generate signed Google OAuth consent URL |
| `GET` | `/google/callback` | Public | Exchange code, encrypt tokens, redirect to `/integrations` |
| `DELETE` | `/google/disconnect` | Cookie | Best-effort Google token revocation + delete local connection |
| `GET` | `/instagram/connect` | Cookie | Generate signed Meta/Instagram OAuth URL |
| `GET` | `/instagram/callback` | Public | Exchange for long-lived token, resolve IG Business account, save encrypted |
| `DELETE` | `/instagram/disconnect` | Cookie | Delete Instagram connection |

### System
| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/health` | Returns DB connection state, status (`ok`/`degraded`), uptime, and timestamp |

---

## Local Setup

### Prerequisites
- **Node.js** v20+ (tested on v22)
- **MongoDB Atlas** cluster (or local MongoDB)
- **Firebase** project with Google Sign-In enabled + service account JSON
- **Groq** API key & **Tavily** API key
- **Google Cloud Console** project (OAuth 2.0 Web Client + Gmail & Calendar APIs enabled)
- **Meta for Developers** app *(optional, required only for Instagram tools; requires an Instagram Business/Creator account linked to a Facebook Page)*

### 1. Clone the Repository
```bash
git clone https://github.com/anmol78778/My_agent.git
cd AutomateAI
```

### 2. Configure Backend
```bash
cd Backend
npm install
```

Place your Firebase service account key at `Backend/serviceAccountKey.json` (or set `FIREBASE_SERVICE_ACCOUNT_JSON` in `.env`), then create `Backend/.env`:

```env
PORT=8000
NODE_ENV=development
FRONTEND_URL=http://localhost:5173
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>/<dbname>?retryWrites=true&w=majority

# Auth & Internal Security
JWT_SECRET=<strong-random-secret>
MCP_AUTH_SECRET=<separate-strong-random-secret>
ENCRYPTION_KEY=<64-hex-characters>   # Generate: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# AI & Search
GROQ_API_KEY=<your-groq-api-key>
GROQ_MODEL=openai/gpt-oss-120b
TAVILY_API_KEY=<your-tavily-api-key>

# Google OAuth (Gmail & Calendar)
GOOGLE_CLIENT_ID=<your-google-client-id>
GOOGLE_CLIENT_SECRET=<your-google-client-secret>
GOOGLE_REDIRECT_URI=http://localhost:8000/api/integrations/google/callback

# Meta / Instagram Graph API (Optional)
INSTAGRAM_APP_ID=<your-meta-app-id>
INSTAGRAM_APP_SECRET=<your-meta-app-secret>
INSTAGRAM_CONFIG_ID=
INSTAGRAM_REDIRECT_URI=http://localhost:8000/api/integrations/instagram/callback
INSTAGRAM_GRAPH_VERSION=v21.0
```

Start the backend:
```bash
npm run dev
```

*(The backend spawns and warms up the stdio MCP server automatically — no separate terminal needed.)*

### 3. Configure Frontend
```bash
cd ../frontend
npm install
```

Create `frontend/.env`:
```env
VITE_SERVER_URL=http://localhost:8000
VITE_FIREBASE_API_KEY=<your-firebase-web-api-key>
```

Start the frontend:
```bash
npm run dev
```

Open **`http://localhost:5173`**.

---

## Security Practices

- **No plaintext OAuth tokens:** Access and refresh tokens are encrypted using **AES-256-GCM** with random 12-byte IVs and authenticated tags before storage.
- **Scoped internal MCP authentication:** Every tool invocation carries a short-lived (2 min) HS256 JWT with pinned `issuer` and `audience` claims; secrets are never exposed to the LLM.
- **Human-in-the-Loop guardrails:** External write actions cannot execute without explicit user approval via the UI card.
- **Tenant isolation:** All agents, conversations, messages, integrations, and action logs are strictly scoped to the authenticated user's `_id`.
- **Safe client rendering:** Chat Markdown is rendered strictly as React JSX (no `dangerouslySetInnerHTML`).
- **Rate limiting & headers:** Built-in security headers (`nosniff`, `DENY`, `strict-origin-when-cross-origin`) and per-user/IP rate limits on auth and chat routes.

---

## Troubleshooting

| Issue | Fix |
| :--- | :--- |
| `AxiosError: Network Error` on login | Ensure the backend is running on port `8000` and MongoDB Atlas has your IP (or `0.0.0.0/0` in dev) whitelisted under **Network Access**. |
| `Error 400: redirect_uri_mismatch` | Add `http://localhost:8000/api/integrations/google/callback` (exact match, no trailing slash) to **Authorized redirect URIs** in Google Cloud Console. |
| `Error 403: access_denied` (Testing mode) | Add your Gmail address under **Google Auth Platform → Audience → Test users**. |
| `Gmail API has not been used in project...` | Enable **Gmail API** and **Google Calendar API** in Google Cloud Console → **APIs & Services → Library**, then wait ~1 minute. |
| `unauthorized_client` on email send | Your stored refresh token was created with a different OAuth client; go to `/integrations`, disconnect, and reconnect Google. |
| Instagram fails with `no_business_account` | Ensure your Instagram account is a **Business or Creator** account linked to a Facebook Page, and `INSTAGRAM_APP_ID`/`INSTAGRAM_APP_SECRET` are set in `Backend/.env`. |

---

## Roadmap

- Direct image file uploads via Cloudinary / S3 for Instagram posts
- Scheduled / recurring agent workflows (cron triggers)
- Multi-agent orchestration and streaming token responses (SSE)
- Docker Compose configuration & automated integration tests

---

## Author

**Anmol Kumar**

- GitHub: [@anmol78778](https://github.com/anmol78778)
- LinkedIn: [linkedin.com/in/anmol-kumar-050948281](https://www.linkedin.com/in/anmol-kumar-050948281/)

---

If you found this project helpful, consider giving it a star!
