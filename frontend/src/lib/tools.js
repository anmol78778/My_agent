export const AVAILABLE_TOOLS = [
  {
    id: "calculator",
    name: "Calculator",
    category: "Utilities",
    description: "Perform accurate mathematical calculations",
    requiresApproval: false,
  },
  {
    id: "web.search",
    name: "Web Search",
    category: "Utilities",
    description: "Search the web for real-time information, weather, and news",
    requiresApproval: false,
  },
  {
    id: "gmail.read",
    name: "Read Gmail",
    category: "Gmail",
    description: "List, search, read, and summarize emails from your inbox",
    requiresApproval: false,
  },
  {
    id: "gmail.send",
    name: "Send Gmail",
    category: "Gmail",
    description: "Draft and send emails through your connected Gmail account",
    requiresApproval: true,
  },
  {
    id: "calendar.read",
    name: "Read Calendar",
    category: "Google Calendar",
    description: "List upcoming events and search your Google Calendar schedule",
    requiresApproval: false,
  },
  {
    id: "calendar.create",
    name: "Create Calendar Events",
    category: "Google Calendar",
    description: "Schedule new events with time, location, and attendees",
    requiresApproval: true,
  },
  {
    id: "calendar.delete",
    name: "Delete Calendar Events",
    category: "Google Calendar",
    description: "Delete events from your primary Google Calendar",
    requiresApproval: true,
  },
  {
    id: "drive.read",
    name: "Read Google Drive",
    category: "Google Drive",
    description: "Search files and read Google Docs, Sheets, Slides, and text files",
    requiresApproval: false,
  },
  {
    id: "drive.rag",
    name: "Search Knowledge Base (RAG)",
    category: "Google Drive",
    description: "Semantic Q&A over indexed Google Drive documents with source citations",
    requiresApproval: false,
  },
  {
    id: "drive.write",
    name: "Create Drive Files",
    category: "Google Drive",
    description: "Create Google Docs, folders, or text/Markdown/CSV/JSON files",
    requiresApproval: true,
  },
  {
    id: "drive.delete",
    name: "Trash Drive Files",
    category: "Google Drive",
    description: "Move app-created Google Drive files or folders to Trash",
    requiresApproval: true,
  },
  {
    id: "instagram.read",
    name: "Read Instagram",
    category: "Instagram",
    description: "View your Instagram Business profile stats and recent posts",
    requiresApproval: false,
  },
  {
    id: "instagram.publish",
    name: "Publish to Instagram",
    category: "Instagram",
    description: "Publish an image post with caption via a public HTTPS URL",
    requiresApproval: true,
  },
];

export const TOOL_LABELS = Object.fromEntries(
  AVAILABLE_TOOLS.map((tool) => [tool.id, tool.name])
);

export const ACTION_TOOL_META = {
  send_email: {
    title: "Send Email",
    subtitle: "Gmail",
    accent: "text-sky-300 border-sky-400/20 bg-sky-500/10",
  },
  create_calendar_event: {
    title: "Create Calendar Event",
    subtitle: "Google Calendar",
    accent: "text-emerald-300 border-emerald-400/20 bg-emerald-500/10",
  },
  delete_calendar_event: {
    title: "Delete Calendar Event",
    subtitle: "Google Calendar",
    accent: "text-red-300 border-red-400/20 bg-red-500/10",
  },
  create_drive_file: {
    title: "Create Drive File",
    subtitle: "Google Drive",
    accent: "text-amber-300 border-amber-400/20 bg-amber-500/10",
  },
  delete_drive_file: {
    title: "Move Drive File to Trash",
    subtitle: "Google Drive",
    accent: "text-red-300 border-red-400/20 bg-red-500/10",
  },
  publish_instagram_image: {
    title: "Publish Instagram Post",
    subtitle: "Instagram",
    accent: "text-pink-300 border-pink-400/20 bg-pink-500/10",
  },
};
