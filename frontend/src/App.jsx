import { useEffect, useState } from "react";
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useLocation,
} from "react-router";
import { useDispatch, useSelector } from "react-redux";
import { RefreshCcw } from "lucide-react";

import Login from "./pages/Login";
import Home from "./pages/Home";
import Agents from "./pages/Agents";
import Integration from "./pages/Integration";
import CreateAgent from "./pages/CreateAgent";
import Activity from "./pages/Activity";
import { setUnauthorizedHandler } from "./api";
import { me } from "./features/auth";
import { getAllAgents } from "./features/agent";
import { setUserData } from "./redux/userSlice";
import { setAgents, setAgentsLoading } from "./redux/agentSlice";

function ProtectedRoute({ userData, children }) {
  const location = useLocation();
  if (!userData) {
    const from = `${location.pathname}${location.search}`;
    return <Navigate to="/login" state={{ from }} replace />;
  }
  return children;
}

function PublicLoginRoute({ userData }) {
  const location = useLocation();
  const redirectTo = location.state?.from || "/";
  if (userData) {
    return <Navigate to={redirectTo} replace />;
  }
  return <Login />;
}

function App() {
  const dispatch = useDispatch();
  const { userData } = useSelector((state) => state.user);
  const [authChecked, setAuthChecked] = useState(false);

  // Automatically clear Redux user when refresh token also expires/revokes
  useEffect(() => {
    setUnauthorizedHandler(() => {
      dispatch(setUserData(null));
    });
    return () => setUnauthorizedHandler(null);
  }, [dispatch]);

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
          element={<PublicLoginRoute userData={userData} />}
        />
        <Route
          path="/"
          element={
            <ProtectedRoute userData={userData}>
              <Home />
            </ProtectedRoute>
          }
        />
        <Route
          path="/agents"
          element={
            <ProtectedRoute userData={userData}>
              <Agents />
            </ProtectedRoute>
          }
        />
        <Route
          path="/agents/new"
          element={
            <ProtectedRoute userData={userData}>
              <CreateAgent />
            </ProtectedRoute>
          }
        />
        <Route
          path="/agents/:id/edit"
          element={
            <ProtectedRoute userData={userData}>
              <CreateAgent />
            </ProtectedRoute>
          }
        />
        <Route
          path="/integrations"
          element={
            <ProtectedRoute userData={userData}>
              <Integration />
            </ProtectedRoute>
          }
        />
        <Route
          path="/activity"
          element={
            <ProtectedRoute userData={userData}>
              <Activity />
            </ProtectedRoute>
          }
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
