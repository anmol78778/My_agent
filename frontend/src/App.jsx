import { lazy, Suspense, useEffect, useState } from "react";
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useLocation,
} from "react-router";
import { useDispatch, useSelector } from "react-redux";
import { RefreshCcw } from "lucide-react";

import { setUnauthorizedHandler } from "./api";
import { me } from "./features/auth";
import { getAllAgents } from "./features/agent";
import { setUserData } from "./redux/userSlice";
import { setAgents, setAgentsLoading } from "./redux/agentSlice";
import { clearClientCache } from "./lib/cache";

// Route-level code splitting for faster initial load
const Login = lazy(() => import("./pages/Login"));
const Home = lazy(() => import("./pages/Home"));
const Agents = lazy(() => import("./pages/Agents"));
const Integration = lazy(() => import("./pages/Integration"));
const CreateAgent = lazy(() => import("./pages/CreateAgent"));
const Activity = lazy(() => import("./pages/Activity"));
const Executions = lazy(() => import("./pages/Executions"));
const KnowledgeBase = lazy(() => import("./pages/KnowledgeBase"));
const Profile = lazy(() => import("./pages/Profile"));

function FullPageLoader({ label = "Loading Automate AI..." }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[radial-gradient(ellipse_80%_50%_at_50%_0%,#2b2f3a_0%,#191b21_55%,#121317_100%)] text-zinc-400">
      <div className="flex items-center gap-2.5 text-sm">
        <RefreshCcw size={16} className="animate-spin" />
        <span>{label}</span>
      </div>
    </div>
  );
}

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

  // Automatically clear Redux user & client cache when session expires/revokes
  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearClientCache();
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
    return <FullPageLoader />;
  }

  return (
    <BrowserRouter>
      <Suspense fallback={<FullPageLoader label="Loading page..." />}>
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
            path="/executions"
            element={
              <ProtectedRoute userData={userData}>
                <Executions />
              </ProtectedRoute>
            }
          />
          <Route
            path="/knowledge"
            element={
              <ProtectedRoute userData={userData}>
                <KnowledgeBase />
              </ProtectedRoute>
            }
          />
          <Route
            path="/profile"
            element={
              <ProtectedRoute userData={userData}>
                <Profile />
              </ProtectedRoute>
            }
          />
          <Route
            path="/integration"
            element={<Navigate to="/integrations" replace />}
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

export default App;
