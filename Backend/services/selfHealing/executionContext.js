import { AsyncLocalStorage } from "node:async_hooks";

const executionStorage = new AsyncLocalStorage();

/**
 * Propagate active executionId & userId safely across async LangGraph/ToolNode execution
 * without polluting cached compiled graphs or leaking state between concurrent requests.
 */
export const runWithExecutionContext = (context, fn) =>
  executionStorage.run(context, fn);

export const getExecutionContext = () => executionStorage.getStore() || null;
