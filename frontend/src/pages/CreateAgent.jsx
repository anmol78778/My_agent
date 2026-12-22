import { useEffect, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { Link, useNavigate, useParams } from "react-router";
import {
  ArrowLeft,
  Bot,
  Check,
  RefreshCcw,
  ShieldAlert,
  Workflow,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { createAgent, getAgentById, updateAgent } from "@/features/agent";
import { AVAILABLE_TOOLS } from "@/lib/tools";
import { addAgent, updateAgentInStore } from "@/redux/agentSlice";

const darkPanel =
  "border border-white/10 bg-white/[0.04] shadow-[0_20px_60px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl";

const fieldCls =
  "rounded-xl border border-white/10 bg-white/[0.04] text-sm text-white backdrop-blur-xl placeholder:text-zinc-500 focus-visible:border-white/25 focus-visible:ring-0";

function CreateAgent() {
  const { id } = useParams();
  const isEditing = Boolean(id);
  const { agents } = useSelector((state) => state.agent);
  const cachedAgent = isEditing
    ? (agents || []).find((a) => a?._id === id)
    : null;

  const [name, setName] = useState(cachedAgent?.name || "");
  const [instructions, setInstructions] = useState(
    cachedAgent?.instructions || ""
  );
  const [knowledgeBase, setKnowledgeBase] = useState(
    cachedAgent?.knowledgeBase || ""
  );
  const [tools, setTools] = useState(
    Array.isArray(cachedAgent?.tools) ? cachedAgent.tools : []
  );
  const [initializing, setInitializing] = useState(isEditing && !cachedAgent);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const navigate = useNavigate();
  const dispatch = useDispatch();

  useEffect(() => {
    if (!isEditing) return;

    let active = true;
    getAgentById(id)
      .then((agent) => {
        if (!active || !agent) return;
        setName(agent.name || "");
        setInstructions(agent.instructions || "");
        setKnowledgeBase(agent.knowledgeBase || "");
        setTools(Array.isArray(agent.tools) ? agent.tools : []);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err?.response?.data?.message ||
            err?.message ||
            "Failed to load agent."
        );
      })
      .finally(() => {
        if (active) setInitializing(false);
      });

    return () => {
      active = false;
    };
  }, [id, isEditing]);

  const toggleTool = (toolId) => {
    setTools((prevTools) =>
      prevTools.includes(toolId)
        ? prevTools.filter((t) => t !== toolId)
        : [...prevTools, toolId]
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    const payload = {
      name: name.trim(),
      knowledgeBase: knowledgeBase.trim(),
      instructions: instructions.trim(),
      tools,
    };

    try {
      if (isEditing) {
        const updated = await updateAgent(id, payload);
        dispatch(updateAgentInStore(updated));
      } else {
        const created = await createAgent(payload);
        dispatch(addAgent(created));
      }
      navigate("/agents");
    } catch (err) {
      setError(
        err?.response?.data?.message ||
          err?.message ||
          (isEditing ? "Failed to update agent." : "Failed to create agent.")
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-[radial-gradient(ellipse_80%_50%_at_50%_0%,#2b2f3a_0%,#191b21_55%,#121317_100%)] text-white">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_40%,rgba(0,0,0,0.35)_100%)]"
      />

      <div className="relative z-10">
        <header className="z-30 flex h-16 shrink-0 items-center justify-between px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-lg bg-white text-zinc-900">
              <Workflow size={17} />
            </span>
            <span className="text-sm font-medium tracking-tight">
              Automate AI
            </span>
          </Link>

          <Link
            to="/agents"
            className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] px-3 py-2 text-xs text-zinc-300 transition hover:bg-white/10 hover:text-white"
          >
            <ArrowLeft size={14} />
            <span>Back to agents</span>
          </Link>
        </header>

        <main className="mx-auto w-full max-w-2xl px-5 pb-12 pt-10 sm:px-8 sm:pt-14">
          <div className="mb-9">
            <div className="mb-5 grid size-12 place-items-center rounded-2xl bg-white text-zinc-900 shadow-[0_10px_40px_rgba(255,255,255,0.12)]">
              <Bot size={24} />
            </div>

            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              {isEditing ? "Edit agent" : "Create an agent"}
            </h1>

            <p className="mt-2 text-sm text-zinc-400">
              {isEditing
                ? "Update your agent's instructions, knowledge base, and enabled tools."
                : "Configure your AI agent, instructions, and connected tools."}
            </p>
          </div>

          {initializing ? (
            <div
              className={`flex min-h-64 flex-col items-center justify-center gap-3 rounded-3xl p-8 text-zinc-400 ${darkPanel}`}
            >
              <RefreshCcw size={22} className="animate-spin text-zinc-300" />
              <p className="text-sm">Loading agent settings...</p>
            </div>
          ) : (
            <form
              onSubmit={handleSubmit}
              className={`space-y-7 rounded-3xl p-5 sm:p-7 ${darkPanel}`}
            >
              <section className="space-y-5">
                <div>
                  <label
                    htmlFor="agent-name"
                    className="mb-2 block text-xs font-medium text-zinc-300"
                  >
                    Agent Name
                  </label>
                  <Input
                    id="agent-name"
                    onChange={(e) => setName(e.target.value)}
                    value={name}
                    placeholder="e.g. Executive Assistant"
                    maxLength={100}
                    required
                    className={`h-11 ${fieldCls}`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="instructions"
                    className="mb-2 block text-xs font-medium text-zinc-300"
                  >
                    Instructions
                  </label>
                  <Textarea
                    id="instructions"
                    onChange={(e) => setInstructions(e.target.value)}
                    value={instructions}
                    placeholder="Describe the agent's role, tone, and how it should use tools..."
                    maxLength={2000}
                    required
                    className={`min-h-24 resize-y leading-6 ${fieldCls}`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="knowledgeBase"
                    className="mb-2 block text-xs font-medium text-zinc-300"
                  >
                    Knowledge Base{" "}
                    <span className="text-zinc-500">(optional)</span>
                  </label>
                  <Textarea
                    id="knowledgeBase"
                    onChange={(e) => setKnowledgeBase(e.target.value)}
                    value={knowledgeBase}
                    placeholder="Add background facts, contacts, brand voice, or preferences..."
                    className={`min-h-32 resize-y leading-6 ${fieldCls}`}
                  />
                </div>
              </section>

              <section>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-xs font-medium text-zinc-300">Tools</h2>
                    <p className="mt-1 text-xs text-zinc-500">
                      Select the capabilities available to this agent. Actions
                      marked with approval pause for your confirmation.
                    </p>
                  </div>
                  <span className="shrink-0 text-[11px] text-zinc-500">
                    {tools.length} selected
                  </span>
                </div>

                <div className="overflow-hidden rounded-2xl border border-white/10">
                  {AVAILABLE_TOOLS.map((t, index) => {
                    const selected = tools.includes(t.id);
                    return (
                      <button
                        type="button"
                        key={t.id}
                        onClick={() => toggleTool(t.id)}
                        className={`flex w-full items-center justify-between gap-4 px-4 py-3.5 text-left transition ${
                          index !== 0 ? "border-t border-white/[0.08]" : ""
                        } ${
                          selected
                            ? "bg-white/[0.09]"
                            : "bg-white/[0.02] hover:bg-white/[0.05]"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-xs font-medium text-zinc-100">
                              {t.name}
                            </p>
                            <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-zinc-400">
                              {t.category}
                            </span>
                            {t.requiresApproval && (
                              <span className="inline-flex items-center gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300">
                                <ShieldAlert size={10} />
                                Approval required
                              </span>
                            )}
                          </div>

                          <p className="mt-1 text-[11px] text-zinc-500">
                            {t.description}
                          </p>
                        </div>

                        <span
                          className={`flex size-[18px] shrink-0 items-center justify-center rounded-md border ${
                            selected
                              ? "border-white bg-white text-zinc-900"
                              : "border-white/20 text-transparent"
                          }`}
                        >
                          {selected && <Check size={12} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {error && (
                <p
                  role="alert"
                  className="rounded-xl border border-red-500/20 bg-red-500/[0.08] px-4 py-3 text-xs text-red-300"
                >
                  {error}
                </p>
              )}

              <div className="flex items-center justify-between gap-3 border-t border-white/[0.08] pt-5">
                <Button
                  type="button"
                  variant="ghost"
                  className="rounded-xl text-xs text-zinc-400 hover:bg-white/10 hover:text-white"
                  onClick={() => navigate("/agents")}
                >
                  Cancel
                </Button>

                <Button
                  type="submit"
                  disabled={loading}
                  className="h-10 rounded-xl bg-white px-5 text-xs font-medium text-zinc-900 hover:bg-zinc-200 disabled:opacity-60"
                >
                  {loading
                    ? isEditing
                      ? "Saving..."
                      : "Creating..."
                    : isEditing
                      ? "Save Changes"
                      : "Create Agent"}
                </Button>
              </div>
            </form>
          )}
        </main>
      </div>
    </div>
  );
}

export default CreateAgent;
