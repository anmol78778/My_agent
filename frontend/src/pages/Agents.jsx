import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { deleteAgent, getAllAgents } from "@/features/agent";
import { TOOL_LABELS } from "@/lib/tools";
import {
  setAgents,
  setAgentsLoading,
  setDelete,
  setSelectedAgent,
} from "@/redux/agentSlice";
import {
  ArrowLeft,
  Bot,
  Pencil,
  Plus,
  RefreshCcw,
  Search,
  Trash,
  Workflow,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { Link, useNavigate } from "react-router";

const darkPanel =
  "border border-white/10 bg-white/[0.04] shadow-[0_20px_60px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl";

const whiteBtn =
  "rounded-xl border-0 bg-white text-zinc-900 hover:bg-zinc-200 hover:text-zinc-900";

function Agents() {
  const [search, setSearch] = useState("");
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { agents, agentsLoading: loading } = useSelector((state) => state.agent);

  const safeAgents = Array.isArray(agents) ? agents : [];

  const filteredAgents = safeAgents.filter((agent) => {
    const query = search.toLowerCase();
    return (
      agent?.name?.toLowerCase()?.includes(query) ||
      agent?.instructions?.toLowerCase()?.includes(query) ||
      agent?.knowledgeBase?.toLowerCase()?.includes(query)
    );
  });

  useEffect(() => {
    const fetchAgents = async () => {
      dispatch(setAgentsLoading(true));
      try {
        const data = await getAllAgents();
        dispatch(setAgents(data));
      } catch (error) {
        console.error("Failed to fetch agents:", error);
      } finally {
        dispatch(setAgentsLoading(false));
      }
    };
    fetchAgents();
  }, [dispatch]);

  const handleDelete = async (id) => {
    try {
      await deleteAgent(id);
      dispatch(setDelete(id));
    } catch (error) {
      console.error("Failed to delete agent:", error);
    }
  };

  const handleUseAgent = (agentName) => {
    dispatch(setSelectedAgent(agentName));
    navigate("/");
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
            to="/"
            className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.05] px-3 py-2 text-xs text-zinc-300 transition hover:bg-white/10 hover:text-white"
          >
            <ArrowLeft size={14} />
            <span>Back to chat</span>
          </Link>
        </header>

        <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14">
          <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-center">
            <div>
              <div className="mb-3 flex items-center gap-2 text-xs font-medium uppercase tracking-[0.18em] text-violet-300/80">
                <Bot size={15} />
                Agent workspace
              </div>

              <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
                My Agents
              </h1>

              <p className="mt-2 text-sm text-zinc-400">
                Manage your AI agents and choose one to get started.
              </p>
            </div>

            <Link
              to="/agents/new"
              className={`inline-flex h-10 items-center gap-2 px-4 text-xs font-medium transition ${whiteBtn}`}
            >
              <Plus size={17} className="shrink-0" />
              <span>Create agent</span>
            </Link>
          </div>

          <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-sm">
              <Search
                size={17}
                className="absolute left-3 top-1/2 z-20 -translate-y-1/2 text-zinc-500"
              />

              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search agents..."
                className="h-10 rounded-xl border-white/10 bg-white/[0.04] pl-9 text-white backdrop-blur-xl placeholder:text-zinc-500 focus-visible:border-white/25 focus-visible:ring-white/10"
              />
            </div>

            <p className="text-xs text-zinc-500">
              {safeAgents.length} {safeAgents.length === 1 ? "Agent" : "Agents"}
            </p>
          </div>

          {loading ? (
            <div className="flex min-h-64 flex-col items-center justify-center gap-3 text-zinc-500">
              <RefreshCcw size={22} className="animate-spin text-zinc-300" />
              <p className="text-sm">Loading your agents...</p>
            </div>
          ) : filteredAgents.length > 0 ? (
            <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredAgents.map((agent) => (
                <div
                  key={agent?._id}
                  className={`group flex min-h-56 flex-col rounded-2xl p-5 transition hover:border-white/25 hover:bg-white/[0.06] ${darkPanel}`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="grid size-11 place-items-center rounded-xl bg-white text-zinc-900 shadow-[0_8px_24px_rgba(255,255,255,0.1)]">
                      <Bot size={22} />
                    </div>

                    <div className="flex items-center gap-1">
                      <Link
                        to={`/agents/${agent?._id}/edit`}
                        aria-label={`Edit ${agent?.name || "agent"}`}
                        title="Edit agent & tools"
                        className="rounded-lg p-2 text-zinc-500 transition hover:bg-white/10 hover:text-white"
                      >
                        <Pencil size={15} />
                      </Link>
                      <button
                        type="button"
                        onClick={() => handleDelete(agent?._id)}
                        aria-label={`Delete ${agent?.name || "agent"}`}
                        title="Delete agent"
                        className="rounded-lg p-2 text-zinc-500 transition hover:bg-red-500/10 hover:text-red-400 disabled:opacity-50"
                      >
                        <Trash size={16} />
                      </button>
                    </div>
                  </div>

                  <h2 className="mt-5 truncate text-base font-medium text-white">
                    {agent?.name || "Untitled Agent"}
                  </h2>

                  <p className="mt-2 line-clamp-3 flex-1 text-sm leading-6 text-zinc-400">
                    {agent?.instructions || "No instructions provided."}
                  </p>

                  {Array.isArray(agent?.tools) && agent.tools.length > 0 && (
                    <div className="mt-4 flex flex-wrap gap-1.5">
                      {agent.tools.map((toolId) => (
                        <span
                          key={toolId}
                          className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] text-zinc-300"
                        >
                          {TOOL_LABELS[toolId] || toolId}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="mt-5 flex items-center justify-between border-t border-white/[0.08] pt-4">
                    <span className="text-xs text-zinc-500">
                      {agent?.tools?.length || 0} tools
                    </span>

                    <Button
                      type="button"
                      onClick={() => handleUseAgent(agent.name)}
                      variant="ghost"
                      size="sm"
                      className="h-8 gap-1.5 rounded-lg text-zinc-300 hover:bg-white/10 hover:text-white"
                    >
                      <span>Use agent</span>
                      <ArrowLeft size={16} className="shrink-0 rotate-180" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="mt-6 flex min-h-72 flex-col items-center justify-center rounded-2xl border border-dashed border-white/15 bg-white/[0.02] px-5 text-center">
              <div className="grid size-12 place-items-center rounded-xl bg-white text-zinc-900">
                <Bot size={23} />
              </div>

              <h2 className="mt-4 text-base font-medium text-white">
                {search ? "No agents found" : "No agents yet"}
              </h2>

              <p className="mt-2 max-w-sm text-sm leading-6 text-zinc-500">
                {search
                  ? "Try searching with another name or keyword."
                  : "Create your first AI agent to get started."}
              </p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

export default Agents;
