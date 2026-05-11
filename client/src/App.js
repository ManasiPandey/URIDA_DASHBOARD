/* App routing and auth gating for login, home, and dashboard flows. */
import React, { useEffect, useState } from "react";
import { BrowserRouter as Router, Routes, Route, Navigate } from "react-router-dom";
import LoginPage from "./pages/Login/LoginPage.jsx";
import HomePage from "./pages/HomePage/HomePage";
import Dashboard from "./pages/Dashboard";
import DSS from "./components/DSS";
import AdminPanel from "./pages/AdminPanel/AdminPanel";
import ChainagePage from "./pages/ChainagePage";//chainage

function App() {
  const Protected = ({ children, allowRoles = null }) => {
    const [checking, setChecking] = useState(true);
    const [authed, setAuthed] = useState(false);
    const [role, setRole] = useState("");
    const idleTimeoutMs = 15 * 60 * 1000;

    useEffect(() => {
      let active = true;
      fetch("/api/auth/profile", { credentials: "include" })
        .then((res) => {
          if (!res.ok) {
            if (active) setAuthed(false);
            return null;
          }
          return res.json();
        })
        .then((data) => {
          if (!active) return;
          setAuthed(Boolean(data?.success));
          setRole(String(data?.user?.role || "").toLowerCase());
        })
        .catch(() => {
          if (active) {
            setAuthed(false);
            setRole("");
          }
        })
        .finally(() => {
          if (active) setChecking(false);
        });
      return () => {
        active = false;
      };
    }, []);

    useEffect(() => {
      if (!authed) return;
      let timerId;
      const resetTimer = () => {
        if (timerId) clearTimeout(timerId);
        timerId = setTimeout(() => {
          fetch("/api/auth/logout", { method: "POST", credentials: "include" })
            .catch(() => {})
            .finally(() => {
              window.location.replace("/");
            });
        }, idleTimeoutMs);
      };
      const events = ["mousemove", "mousedown", "keydown", "scroll", "touchstart"];
      events.forEach((evt) => window.addEventListener(evt, resetTimer));
      resetTimer();
      return () => {
        events.forEach((evt) => window.removeEventListener(evt, resetTimer));
        if (timerId) clearTimeout(timerId);
      };
    }, [authed]);

    if (checking) return null;
    if (!authed) return <Navigate to="/" replace />;
    if (Array.isArray(allowRoles) && allowRoles.length > 0 && !allowRoles.includes(role)) {
      return <Navigate to="/home" replace />;
    }
    return children;
  };
  const RootRoute = () => {
    const [checking, setChecking] = useState(true);
    const [authed, setAuthed] = useState(false);
    const [role, setRole] = useState("");

    useEffect(() => {
      let active = true;
      fetch("/api/auth/profile", { credentials: "include" })
        .then((res) => {
          if (!res.ok) {
            if (active) setAuthed(false);
            return null;
          }
          return res.json();
        })
        .then((data) => {
          if (!active) return;
          setAuthed(Boolean(data?.success));
          setRole(String(data?.user?.role || "").toLowerCase());
        })
        .catch(() => {
          if (active) {
            setAuthed(false);
            setRole("");
          }
        })
        .finally(() => {
          if (active) setChecking(false);
        });
      return () => {
        active = false;
      };
    }, []);

    if (checking) return null;
    if (authed) {
      if (role === "admin") return <Navigate to="/admin-panel" replace />;
      return <Navigate to="/home" replace />;
    }
    return <LoginPage />;
  };
  return (
    <Router future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Routes>
        <Route path="/" element={<RootRoute />} />
        <Route path="/home" element={<Protected><HomePage /></Protected>} />
        <Route path="/dashboard" element={<Protected><Dashboard /></Protected>} />
        <Route path="/dss" element={<Protected><DSS /></Protected>} />
        <Route
          path="/admin-panel"
          element={
            <Protected allowRoles={["admin"]}>
              <AdminPanel />
            </Protected>
          }
        />
        <Route path="/chainage" element={<ChainagePage />} />  //chainage
      </Routes>
    </Router>
  );
}

export default App;
