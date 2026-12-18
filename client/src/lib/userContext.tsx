import React, { createContext, useContext, useState, useEffect } from "react";

type UserRole = "Global Admin" | "Domain Admin" | "Analyst" | "Standard User" | "Consultant";

interface User {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  avatar: string;
  company: string;
  companySize?: string;
  jobTitle?: string;
  industry?: string;
  country?: string;
  authProvider?: string;
  weeklyDigestEnabled?: boolean;
  alertsEnabled?: boolean;
  alertThreshold?: string;
  alertEmailEnabled?: boolean;
  mentionEmailEnabled?: boolean;
  assignmentEmailEnabled?: boolean;
  // Set when an admin has required this user to choose a new password.
  passwordChangeRequired?: boolean;
  passwordChangedAt?: string | null;
}

interface UserContextType {
  user: User | null;
  login: (email: string, password: string) => Promise<User>;
  register: (
    email: string,
    password: string,
    name: string,
    company: string,
    avatar: string,
    companySize?: string,
    jobTitle?: string,
    industry?: string,
    country?: string
  ) => Promise<void>;
  logout: () => Promise<void>;
  refetch: () => Promise<void>;
  loading: boolean;
}

const UserContext = createContext<UserContextType | undefined>(undefined);

export function UserProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  // Check if user is logged in on mount
  useEffect(() => {
    const checkAuth = async () => {
      try {
        const response = await fetch("/api/me", {
          credentials: "include",
        });
        
        if (response.ok) {
          const userData = await response.json();
          setUser(userData);
        }
      } catch (error) {
        console.error("Auth check failed:", error);
      } finally {
        setLoading(false);
      }
    };

    checkAuth();
  }, []);

  const login = async (email: string, password: string): Promise<User> => {
    const response = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
      credentials: "include",
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || "Login failed");
    }

    const userData = await response.json();
    setUser(userData);
    return userData as User;
  };

  const register = async (
    email: string,
    password: string,
    name: string,
    company: string,
    avatar: string,
    companySize?: string,
    jobTitle?: string,
    industry?: string,
    country?: string
  ) => {
    const response = await fetch("/api/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        password,
        name,
        company,
        avatar,
        companySize,
        jobTitle,
        industry,
        country
      }),
      credentials: "include",
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || "Registration failed");
    }

    const userData = await response.json();
    setUser(userData);
  };

  const logout = async () => {
    await fetch("/api/logout", {
      method: "POST",
      credentials: "include",
    });
    try {
      const { clearTabContext } = await import("@/lib/tabContext");
      clearTabContext();
    } catch {}
    setUser(null);
  };

  const refetch = async () => {
    try {
      const response = await fetch("/api/me", {
        credentials: "include",
      });
      if (response.ok) {
        const userData = await response.json();
        setUser(userData);
      }
    } catch (error) {
      console.error("Refetch user failed:", error);
    }
  };

  return (
    <UserContext.Provider value={{ user, login, register, logout, refetch, loading }}>
      {children}
    </UserContext.Provider>
  );
}

export function useUser() {
  const context = useContext(UserContext);
  if (context === undefined) {
    throw new Error("useUser must be used within a UserProvider");
  }
  return context;
}

export function useOptionalUser() {
  return useContext(UserContext)?.user ?? null;
}
