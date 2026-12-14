# 🤖 AutomateAI – AI-Powered Automation Platform

**AutomateAI** is an intelligent AI automation platform that enables users to build custom AI agents, automate complex workflows, and interact with external tools through a conversational interface.

Built using the MERN stack, LangChain, LangGraph, and Model Context Protocol (MCP), the platform combines AI-powered reasoning, tool integration, and workflow automation into a unified application.

---

## ✨ Key Features

- **AI-Powered Chat Interface:** Interact with intelligent AI agents through a modern conversational interface.
- **Custom AI Agent Builder:** Create and configure AI agents for different tasks and use cases.
- **Workflow Automation:** Automate multi-step tasks using AI-powered workflows.
- **MCP Integration:** Connect AI agents with external tools and services through the Model Context Protocol.
- **Tool Calling:** Enable AI agents to interact with tools and execute actions dynamically.
- **Persistent Conversations:** Maintain conversation history and contextual continuity.
- **Modern Dashboard:** Clean and responsive UI built with Shadcn UI.
- **State Management:** Efficient global state management using Redux Toolkit.
- **Authentication:** Secure user authentication and session management.
- **Subscription & Payments:** Integrate Razorpay for payment processing and subscription management.

---

## 🛠️ Tech Stack

| Technology | Purpose |
|---|---|
| React.js | Frontend development |
| Node.js | Backend runtime |
| Express.js | REST API development |
| MongoDB | Database and persistent storage |
| LangChain | LLM integration and tool orchestration |
| LangGraph | Agent workflows and state management |
| MCP | External tool connectivity |
| Shadcn UI | Modern UI components |
| Redux Toolkit | Global state management |
| Razorpay | Payment integration |
| Firebase Authentication | User authentication |

---

## 🏗️ System Architecture

```text
                  CLIENT SIDE
              React.js + Shadcn UI
                       |
                       v
                Redux Toolkit
                       |
                       v
                 Express.js API
                       |
              Authentication Layer
                       |
                       v
                 AI Agent Layer
                       |
                 LangGraph
                       |
              +--------+--------+
              |                 |
              v                 v
          LLM Model         MCP Client
              |                 |
              v                 v
         AI Reasoning      External Tools
              |                 |
              +--------+--------+
                       |
                       v
                   MongoDB
                       |
                       v
               Persistent Storage
```

---

## 🧠 AI Agent Workflow

1. The user sends a message through the interactive chat interface.
2. The backend receives the request through an Express API.
3. LangGraph manages the agent's execution flow and conversation state.
4. The LLM processes the request and determines whether a tool is required.
5. MCP provides access to external tools and services.
6. The selected tool executes the required operation.
7. The result is returned to the AI agent for further processing.
8. The final response is delivered to the user and conversation data is persisted.

---

## 📂 Project Structure

```text
AutomateAI/
│
├── Frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── redux/
│   │   ├── hooks/
│   │   └── App.jsx
│   └── package.json
│
├── Backend/
│   ├── controllers/
│   ├── routes/
│   ├── models/
│   ├── middleware/
│   ├── mcp/
│   ├── agent/
│   ├── config/
│   ├── server.js
│   └── package.json
│
└── README.md
```

*Note: Adjust the directory names to match your actual repository structure.*

---

## ⚙️ Installation & Setup

### 1. Clone the Repository

```bash
git clone https://github.com/anmol78778/My_agent.git
cd My_agent
```

### 2. Setup Backend

```bash
cd Backend
npm install
```

Create a `.env` file inside the Backend directory:

```env
PORT=8000

MONGODB_URI=your_mongodb_connection_string

JWT_SECRET=your_jwt_secret

GROQ_API_KEY=your_groq_api_key

TAVILY_API_KEY=your_tavily_api_key

FIREBASE_PROJECT_ID=your_firebase_project_id

RAZORPAY_KEY_ID=your_razorpay_key_id
RAZORPAY_KEY_SECRET=your_razorpay_key_secret
```

Start the backend:

```bash
npm run dev
```

### 3. Setup Frontend

Open another terminal:

```bash
cd Frontend
npm install
npm run dev
```

The application will be available at:

```text
http://localhost:5173
```

### 4. Run MCP Server

Configure the MCP server with the required environment variables and start it using the configured MCP entry point.

```bash
node mcp/server.js
```

---

## 🔐 Environment Variables

| Variable | Description |
|---|---|
| MONGODB_URI | MongoDB database connection |
| JWT_SECRET | JWT signing secret |
| GROQ_API_KEY | API key for Groq LLM |
| TAVILY_API_KEY | API key for web search |
| FIREBASE_PROJECT_ID | Firebase project configuration |
| RAZORPAY_KEY_ID | Razorpay public key ID |
| RAZORPAY_KEY_SECRET | Razorpay secret key |

Never commit your `.env` file or expose API credentials publicly.

---

## 🚀 Future Enhancements

- Multi-agent collaboration and orchestration.
- Visual drag-and-drop workflow builder.
- More third-party MCP server integrations.
- Advanced agent monitoring and execution logs.
- Scheduled and background task execution.
- Role-based access control.
- Advanced workflow analytics and performance tracking.

---

## 🎯 Project Objectives

The primary objective of AutomateAI is to simplify task automation by combining Large Language Models, agentic workflows, and external tool integrations.

Instead of relying on traditional rule-based automation, AutomateAI enables intelligent agents to understand user instructions, decide which tools to use, execute actions, and generate meaningful responses.

---

## 👨‍💻 Author

**Anmol Kumar**

- GitHub: [@anmol78778](https://github.com/anmol78778)
- LinkedIn: [Connect with me]([https://www.linkedin.com/](https://www.linkedin.com/in/anmol-kumar-050948281/))

---

⭐ If you find this project interesting, consider giving it a star!
