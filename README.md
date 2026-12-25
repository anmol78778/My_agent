# AutomateAI — Agentic AI Automation Platform

**AutomateAI** is a full-stack agentic AI platform that enables users to build, configure, and execute AI-powered agents capable of performing real-world tasks through external tools and integrations.

Unlike traditional AI chatbots that primarily generate text-based responses, AutomateAI focuses on **action-oriented AI workflows**. Users can interact with intelligent agents that search the web, manage emails, access Google Drive, interact with Google Calendar, and publish content to Instagram Business.

Built using the MERN stack, LangChain, LangGraph, and Model Context Protocol (MCP), the platform combines LLM-powered reasoning, tool orchestration, persistent workflow execution, and human-in-the-loop approvals into a unified automation environment.

---

## Key Highlights

- **Agentic AI Architecture:** Build AI agents capable of reasoning, selecting tools, and executing multi-step tasks.
- **Visual Agent Builder:** Create and configure custom agents through an intuitive interface.
- **Multi-Tool Orchestration:** Connect agents with external services and execute actions through integrated tools.
- **Human-in-the-Loop (HITL):** Introduce approval checkpoints before executing sensitive or consequential actions.
- **Persistent Conversations:** Maintain chat context and workflow state across interactions.
- **MCP Integration:** Use the Model Context Protocol to connect AI agents with external capabilities.
- **Secure Authentication:** Google authentication with Firebase, server-side token verification, and JWT-based session management.
- **Centralized Dashboard:** Monitor agents, integrations, and automation activity.

---

## Screenshots

### 1. Dashboard

The central workspace for accessing agents, monitoring automation activity, and navigating the platform.

![Dashboard](screenshots/image-1.png)

### 2. AI Agent Builder

An interface for configuring custom AI agents and defining their capabilities.

![AI Agent Builder](screenshots/image.png)

### 3. AI Chat Interface

An interactive interface for communicating with agents, submitting instructions, and initiating AI-powered workflows.

![AI Chat Interface](screenshots/image-2.png)

### 4. Integrations

Manage external service connections that extend the capabilities of AI agents.

![Integrations](screenshots/image-9.png)

### 5. Profile Management

Manage user profile information and account-related settings.

![Profile](screenshots/image-10.png)

### 6. Human-in-the-Loop Approval

A controlled execution workflow that introduces human review before sensitive actions are performed.

![Approval Request](screenshots/image-4.png)

![Approval Workflow](screenshots/image-5.png)

![Approval Review](screenshots/image-6.png)

![Approval Confirmation](screenshots/image-7.png)

![Approval Result](screenshots/image-8.png)

---

## Core Features

### 1. Custom AI Agent Creation

AutomateAI allows users to create specialized agents based on their automation requirements.

Each agent can be configured with its own purpose, instructions, and available capabilities.

**Key capabilities:**
- Create and manage multiple specialized agents.
- Define agent-specific system instructions.
- Assign relevant tools and integrations.
- Execute tasks through natural-language instructions.
- Extend agent capabilities without redesigning the entire application.

### 2. Agentic AI Execution Engine

The platform uses an LLM-driven execution architecture to move beyond simple prompt-response interactions.

An agent can interpret a user request, determine the appropriate action, select available tools, execute operations, and return the result.

The execution process follows this general lifecycle:

1. Receive the user's request.
2. Interpret the intent and identify the required task.
3. Determine whether an external tool is necessary.
4. Select and invoke the appropriate tool.
5. Process the tool response.
6. Continue reasoning or complete the workflow.
7. Return the final result.

LangGraph provides the workflow orchestration layer, enabling structured execution and state management across multiple steps.

### 3. External Service Integrations

AutomateAI connects AI agents with external services to enable practical task execution.

| Integration | Capabilities |
|---|---|
| Gmail | Read and manage emails, create and send emails |
| Google Calendar | Interact with calendar events and scheduling |
| Google Drive | Search and access files stored in Drive |
| Instagram Business | Publish content through supported Instagram APIs |
| Web Search | Retrieve relevant information from the internet |

Integrations transform AI-generated instructions into actual operations through authorized external APIs.

### 4. Human-in-the-Loop (HITL)

Autonomous execution should not mean unrestricted execution.

AutomateAI incorporates a human-in-the-loop mechanism to introduce explicit approval checkpoints into workflows.

For operations requiring user confirmation, the execution process can be paused until the user reviews the proposed action.

**Approval lifecycle:**

1. Agent identifies an operation requiring approval.
2. Execution pauses at the approval checkpoint.
3. The proposed action is presented to the user.
4. The user reviews and approves or rejects the request.
5. The workflow resumes or terminates according to the decision.

This approach provides greater control, transparency, and accountability when working with external services.

### 5. Persistent Workflow State

LangGraph is used to structure agent execution as stateful workflows rather than isolated LLM calls.

This enables:
- Maintaining execution context across workflow steps.
- Managing intermediate tool responses.
- Supporting multi-step agent operations.
- Integrating approval checkpoints.
- Persisting workflow state for continued execution.

MongoDB is used for application data persistence, with MongoDB-backed LangGraph checkpoint storage for workflow state.

### 6. Authentication and Session Management

The application implements Google authentication using Firebase Authentication.

The authentication flow includes:

1. User authenticates through Google.
2. The frontend obtains a Firebase authentication token.
3. The backend verifies the token using Firebase Admin.
4. User information is created or updated in MongoDB.
5. The backend establishes an authenticated session using a JWT.
6. Subsequent protected requests are validated through authentication middleware.

JWT-based sessions use HTTP-only cookies to reduce exposure of authentication tokens to client-side JavaScript.

### 7. Interactive AI Chat

The chat interface acts as the primary interaction layer between users and their agents.

Users can:
- Submit natural-language instructions.
- Interact with specialized agents.
- Initiate tool-assisted workflows.
- Receive execution results.
- Review approval requests where applicable.

---

## System Architecture

AutomateAI follows a modular full-stack architecture that separates the presentation layer, application services, agent orchestration, and external integrations.

### High-Level Architecture

```mermaid
flowchart TD
    A[User] --> B[React Frontend]
    B --> C[Express API Server]
    C --> D[Authentication Middleware]
    C --> E[Agent Execution Service]
    E --> F[LangGraph Orchestrator]
    F --> G[LLM]
    F --> H[Tool Selection and Execution]
    H --> I[MCP Integrations]
    I --> J[Gmail]
    I --> K[Google Drive]
    I --> L[Google Calendar]
    I --> M[Instagram]
    I --> N[Web Search]
    F --> O[Human Approval]
    O --> F
    C --> P[(MongoDB)]
    F --> Q[(LangGraph Checkpoints)]
```

### Architectural Responsibilities

| Layer | Responsibility |
|---|---|
| Frontend | User interface, agent configuration, chat, and approvals |
| Backend | API handling, authentication, business logic, and integration management |
| LangChain | LLM interaction and tool abstractions |
| LangGraph | Stateful workflow orchestration and execution control |
| MCP | Standardized communication with external tools and services |
| MongoDB | Application data persistence |
| Firebase | Google authentication and identity verification |

---

## Technology Stack

### Frontend
- React.js
- Redux Toolkit
- Tailwind CSS
- shadcn/ui

### Backend
- Node.js
- Express.js
- MongoDB
- Mongoose
- JWT
- Firebase Admin SDK

### Agentic AI
- LangChain
- LangGraph
- MCP (Model Context Protocol)
- LLM-powered tool calling
- Tavily-powered web search

### Integrations
- Gmail API
- Google Drive API
- Google Calendar API
- Instagram Graph API
- External web search APIs

---

## Project Structure

The project is organized into frontend and backend modules to maintain separation of concerns.

```text
AutomateAI/
│
├── Frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── redux/
│   │   ├── services/
│   │   └── ...
│   └── ...
│
├── Backend/
│   ├── config/
│   ├── controllers/
│   ├── middleware/
│   ├── models/
│   ├── routes/
│   ├── services/
│   ├── agents/
│   ├── tools/
│   ├── integrations/
│   └── ...
│
├── screenshots/
│
└── README.md
```

*The directory structure above represents the logical organization of the application.*

---

## Getting Started

### Prerequisites

Ensure that the following are installed:

- Node.js (v20 or later recommended)
- npm
- MongoDB Atlas account or local MongoDB instance
- Firebase project
- Google Cloud project with required APIs enabled
- API credentials for the integrations you intend to use
- LLM provider API key

### 1. Clone the Repository

```bash
git clone https://github.com/anmol78778/My_agent.git

cd My_agent
```

### 2. Install Dependencies

Install the frontend and backend dependencies separately.

```bash
cd Frontend
npm install

cd ../Backend
npm install
```

### 3. Configure Environment Variables

Create environment files in the respective application directories.

Configure the following credentials according to the integrations enabled in your application:

**Backend configuration:**
- MongoDB connection URI
- JWT secret
- Firebase service account credentials
- LLM provider API key
- Google OAuth client credentials
- Instagram application credentials
- Web search API key
- Frontend origin
- Integration callback URLs

**Frontend configuration:**
- Backend API base URL
- Firebase client configuration

Never commit actual API keys, OAuth secrets, service account credentials, or production environment files to GitHub.

### 4. Start the Application

Run the backend and frontend development servers using their respective npm scripts.

```bash
# Backend
npm run dev

# Frontend
npm run dev
```

Check the package scripts in each directory for the exact available commands.

---

## Security Considerations

Security is an important part of any application that executes actions on behalf of users.

AutomateAI incorporates several security-oriented design decisions:

- **Authentication:** Verify Firebase identity tokens on the backend.
- **Session Security:** Use HTTP-only cookies for JWT-based sessions.
- **Protected Routes:** Authenticate requests before accessing protected resources.
- **OAuth Authorization:** Use provider-issued access tokens for connected services.
- **Human Approval:** Require explicit confirmation for operations designated as sensitive.
- **Credential Isolation:** Keep API secrets and OAuth client secrets on the backend.
- **CORS Configuration:** Restrict cross-origin access to trusted frontend origins.

Production deployments should additionally enforce strict OAuth scopes, token lifecycle management, input validation, rate limiting, audit logging, and secure secret storage.

---

## Engineering Design Principles

The platform is designed around several important software engineering principles:

**Modularity:** Agent execution, integrations, authentication, and application logic are separated into distinct responsibilities.

**Extensibility:** New tools and integrations can be introduced without fundamentally changing the user interaction layer.

**Stateful Orchestration:** LangGraph provides a structured approach to multi-step execution and workflow persistence.

**Controlled Autonomy:** Human approval checkpoints allow users to retain control over important operations.

**Separation of Concerns:** The frontend, backend, orchestration engine, and integration layer have clearly defined responsibilities.

---

## Future Enhancements

Potential improvements to evolve the platform toward production-grade automation:

- Advanced agent memory and retrieval-augmented generation (RAG).
- Multi-agent collaboration and task delegation.
- Scheduled and event-triggered automation.
- Background execution using Redis and BullMQ.
- Retry strategies, timeouts, and failure recovery.
- Integration-level audit logs and execution history.
- Usage analytics and per-agent execution metrics.
- Fine-grained permissions and role-based access control.
- Automated evaluation of agent performance.
- Integration marketplace for reusable tools.

---

## Author

**Anmol Kumar**

- GitHub: https://github.com/anmol78778
- Project Repository: https://github.com/anmol78778/My_agent
