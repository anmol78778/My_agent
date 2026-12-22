import { createSlice } from "@reduxjs/toolkit";

export const agentSlice = createSlice({
  name: "agent",
  initialState: {
    agents: [],
    selectedAgent: "",
    agentsLoading: false,
  },
  reducers: {
    setAgents: (state, action) => {
      state.agents = Array.isArray(action.payload) ? action.payload : [];
    },
    addAgent: (state, action) => {
      if (action.payload) {
        state.agents = [action.payload, ...state.agents];
      }
    },
    updateAgentInStore: (state, action) => {
      const updated = action.payload;
      if (!updated?._id) return;
      const previous = state.agents.find((a) => a?._id === updated._id);
      state.agents = state.agents.map((a) =>
        a?._id === updated._id ? updated : a
      );
      if (previous && state.selectedAgent === previous.name) {
        state.selectedAgent = updated.name;
      }
    },
    setSelectedAgent: (state, action) => {
      state.selectedAgent = action.payload;
    },
    setAgentsLoading: (state, action) => {
      state.agentsLoading = action.payload;
    },
    setDelete: (state, action) => {
      const id = action.payload;
      const deleted = state.agents.find((a) => a?._id === id);
      state.agents = state.agents.filter((a) => a?._id !== id);
      if (deleted && state.selectedAgent === deleted.name) {
        state.selectedAgent = "";
      }
    },
  },
});

export const {
  setAgents,
  addAgent,
  updateAgentInStore,
  setSelectedAgent,
  setAgentsLoading,
  setDelete,
} = agentSlice.actions;

export default agentSlice.reducer;
