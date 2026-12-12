"use client";

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  type ReactNode,
} from "react";
import {
  getToken,
  setToken,
  removeToken,
  requestOtp,
  verifyOtp as apiVerifyOtp,
  getSession,
  type UserPublic,
} from "./api";

interface AuthContextType {
  user: UserPublic | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  requestOtp: typeof requestOtp;
  verifyOtp: (email: string, code: string) => Promise<void>;
  refreshUser: () => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserPublic | null>(null);
  // Match server and client during hydration. Never read storage on the server.
  const [isLoading, setIsLoading] = useState(true);
  const session = useRef({ token: null as string | null, revision: 0 });

  const refreshUser = useCallback(async () => {
    const token = getToken();
    session.current.token = token;
    const request = ++session.current.revision;
    try {
      const data = await (token ? getSession() : null);
      if (request === session.current.revision && token === getToken()) {
        setUser(data?.user ?? null);
      }
    } catch {
      // The client emits session-expired on 401. A temporary network error
      // must not erase a valid login or sign someone out mid-edit.
    } finally {
      if (request === session.current.revision) setIsLoading(false);
    }
  }, []);

  const clearSession = useCallback(() => {
    session.current.revision++;
    session.current.token = null;
    setUser(null);
    setIsLoading(false);
  }, []);

  useEffect(() => {
    const state = session.current;
    function syncStorage() {
      if (getToken() === state.token) return;
      setUser(null);
      setIsLoading(true);
      void refreshUser();
    }
    function reconnect() {
      if (getToken()) void refreshUser();
    }
    window.addEventListener("storage", syncStorage);
    window.addEventListener("online", reconnect);
    window.addEventListener("notator:session-expired", clearSession);
    void refreshUser();
    return () => {
      state.revision++;
      window.removeEventListener("storage", syncStorage);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("notator:session-expired", clearSession);
    };
  }, [clearSession, refreshUser]);

  const verifyOtp = useCallback(async (email: string, code: string) => {
    const request = ++session.current.revision;
    const data = await apiVerifyOtp(email, code);
    if (request !== session.current.revision) return;
    setToken(data.token);
    session.current.token = data.token;
    setUser(data.user);
    setIsLoading(false);
  }, []);

  const logout = useCallback(() => {
    removeToken();
    clearSession();
  }, [clearSession]);

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        isLoading,
        requestOtp,
        verifyOtp,
        refreshUser,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth requires AuthProvider");
  return context;
}
