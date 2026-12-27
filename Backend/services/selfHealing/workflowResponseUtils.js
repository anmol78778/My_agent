export const extractInterruptPayload = (result) => {
  const interrupts = result?.__interrupt__;
  if (!Array.isArray(interrupts) || interrupts.length === 0) {
    return null;
  }
  const first = interrupts[0];
  return first?.value || first;
};

export const extractLastAiContent = (result) => {
  const messages = result?.messages || [];
  const last = messages[messages.length - 1];
  if (!last) return "";
  if (typeof last.content === "string") return last.content;
  if (Array.isArray(last.content)) {
    return last.content
      .map((part) => (typeof part === "string" ? part : part?.text || ""))
      .join("")
      .trim();
  }
  return String(last.content || "");
};

export const buildGraphResponse = (result) => {
  const interruptPayload = extractInterruptPayload(result);
  if (interruptPayload?.pendingActions?.length) {
    return {
      requiresApproval: true,
      pendingActions: interruptPayload.pendingActions,
      aiResponse:
        "I need your approval before executing the following action(s).",
    };
  }
  return {
    requiresApproval: false,
    pendingActions: [],
    aiResponse: extractLastAiContent(result) || "Done.",
  };
};
