import { useEffect, useState } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router";
import { useDispatch, useSelector } from "react-redux";
import { RefreshCcw } from "lucide-react";

import Login from "./pages/Login";
import Home from "./pages/Home";
import Agents from "./pages/Agents";
import Integration from "./pages/Integration";
import CreateAgent from "./pages/CreateAgent";
import Activity from "./pages/Activity";
import { me } from "./features/auth";
import { getAllAgents } from "./features/agent";
import { setUserData } from "./redux/userSlice";
import { setAgents, setAgentsLoading } from "./redux/agentSlice";

function App() {
  const dispatch = useDispatch();
  const { userData } = useSelector((state) => state.user);
  const [authChecked, setAuthChecked] = useState(false);

  useEffect(() => {
    const fetchUser = async () => {
      try {
        const data = await me();
        dispatch(setUserData(data));
      } catch {
        dispatch(setUserData(null));
      } finally {
        setAuthChecked(true);
      }
    };
    fetchUser();
  }, [dispatch]);

  useEffect(() => {
    if (!userData) {
      dispatch(setAgents([]));
      return;
    }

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
  }, [userData, dispatch]);

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[radial-gradient(ellipse_80%_50%_at_50%_0%,#2b2f3a_0%,#191b21_55%,#121317_100%)] text-zinc-400">
        <div className="flex items-center gap-2.5 text-sm">
          <RefreshCcw size={16} className="animate-spin" />
          <span>Loading Automate AI...</span>
        </div>
      </div>
    );
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/login"
          element={userData ? <Navigate to="/" replace /> : <Login />}
        />
        <Route
          path="/"
          element={userData ? <Home /> : <Navigate to="/login" replace />}
        />
        <Route
          path="/agents"
          element={userData ? <Agents /> : <Navigate to="/login" replace />}
        />
        <Route
          path="/agents/new"
          element={userData ? <CreateAgent /> : <Navigate to="/login" replace />}
        />
        <Route
          path="/agents/:id/edit"
          element={userData ? <CreateAgent /> : <Navigate to="/login" replace />}
        />
        <Route
          path="/integrations"
          element={userData ? <Integration /> : <Navigate to="/login" replace />}
        />
        <Route
          path="/activity"
          element={userData ? <Activity /> : <Navigate to="/login" replace />}
        />
        <Route
          path="/integration"
          element={<Navigate to="/integrations" replace />}
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
