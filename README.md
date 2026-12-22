# AutomateAI

**AutomateAI** is a full-stack agentic AI platform that lets users create custom AI agents to automate everyday tasks. Agents can search the web, manage Gmail and Google Calendar, and interact with Instagram Business accounts.

Built with React, Node.js, LangGraph, and Model Context Protocol (MCP), the platform includes Human-in-the-Loop approval to ensure sensitive actions are executed only with user permission.

## Features

- **Custom AI Agents:** Create, edit, and manage agents with custom instructions, knowledge bases, and tool permissions.
- **Web Search:** Search the internet and retrieve up-to-date information using Tavily.
- **Gmail Integration:** Read emails and send messages through AI agents.
- **Google Calendar:** View, create, and delete calendar events.
- **Instagram Integration:** View account information and publish images.
- **Human-in-the-Loop Approval:** Sensitive actions require explicit user approval before execution.
- **Persistent Chat History:** Save conversations and access previous messages.
- **Secure Authentication:** Google Sign-In using Firebase and HTTP-only JWT cookies.

## Tech Stack

| Category | Technologies |
|---|---|
| Frontend | React 19, Vite, Tailwind CSS, Redux Toolkit |
| Backend | Node.js, Express 5, MongoDB, Mongoose |
| AI & Agents | LangChain, LangGraph, Groq |
| Tool Integration | Model Context Protocol (MCP), Tavily |
| Authentication | Firebase Authentication, JWT |
| External APIs | Gmail, Google Calendar, Instagram Graph API |

## How It Works

1. Sign in using Google Authentication.
2. Create an AI agent and provide its instructions.
3. Select the tools the agent is allowed to use.
4. Start a conversation and give the agent a task.
5. The agent uses LangGraph to decide which tools are required.
6. If an action requires permission, the agent pauses and displays an approval request.
7. After approval, the action is executed and the conversation is saved.

## Getting Started

### Prerequisites

- Node.js 22+
- MongoDB Atlas account
- Firebase project
- Groq API key
- Tavily API key
- Google Cloud OAuth credentials (for Gmail and Calendar)
- Meta Developer app (optional, for Instagram)

### 1. Clone the Repository

```bash
git clone https://github.com/anmol78778/My_agent.git
cd My_agent
```

### 2. Backend Setup

```bash
cd Backend
npm install
```

Create a `.env` file inside the `Backend` folder:

```env
PORT=8000
NODE_ENV=development
FRONTEND_URL=http://localhost:5173

MONGODB_URI=your_mongodb_connection_string

JWT_SECRET=your_jwt_secret
MCP_AUTH_SECRET=your_mcp_secret
ENCRYPTION_KEY=your_64_character_hex_key

GROQ_API_KEY=your_groq_api_key
GROQ_MODEL=openai/gpt-oss-120b
TAVILY_API_KEY=your_tavily_api_key

GOOGLE_CLIENT_ID=your_google_client_id
GOOGLE_CLIENT_SECRET=your_google_client_secret
GOOGLE_REDIRECT_URI=http://localhost:8000/api/integrations/google/callback

INSTAGRAM_APP_ID=your_instagram_app_id
INSTAGRAM_APP_SECRET=your_instagram_app_secret
INSTAGRAM_CONFIG_ID=your_instagram_config_id
INSTAGRAM_REDIRECT_URI=http://localhost:8000/api/integrations/instagram/callback
INSTAGRAM_GRAPH_VERSION=v21.0
```

Configure Firebase Admin credentials using your service account configuration.

Generate the encryption key using:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Start the backend:

```bash
npm run dev
```

### 3. Frontend Setup

Open another terminal:

```bash
cd frontend
npm install
```

Create a `.env` file inside the `frontend` folder:

```env
VITE_SERVER_URL=http://localhost:8000
VITE_FIREBASE_API_KEY=your_firebase_api_key
```

Start the frontend:

```bash
npm run dev
```

Open `http://localhost:5173` in your browser.

## Security

- OAuth tokens are encrypted using AES-256-GCM before being stored.
- Sensitive operations require explicit user approval.
- User data and conversations are isolated by authenticated user.
- HTTP-only cookies are used for session authentication.
- Internal MCP requests use short-lived JWT authentication.

## Future Improvements

- Scheduled and recurring workflows.
- Multi-agent collaboration.
- Real-time streaming responses.
- Cloud storage for image uploads.
- Docker support and automated testing.

## Author

**Anmol Kumar**

- GitHub: [@anmol78778](https://github.com/anmol78778)
- LinkedIn: [Anmol Kumar](https://www.linkedin.com/in/anmol-kumar-050948281/)

---

If you find this project useful, consider giving it a ⭐ on GitHub!
