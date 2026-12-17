import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getJson, NetError } from "./net";

const signOutMock = vi.fn(async () => ({ error: null }));
const unsubMock = vi.fn();
const authState = {
  session: null as null | { user: { id: string; email?: string; user_metadata?: Record<string, unknown> } },
  role: null as string | null,
  loading: true,
};

vi.mock("@/lib/supabaseClient", () => ({
  supabase: {
    auth: {
      signOut: (...args: unknown[]) => signOutMock(...args),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: unsubMock } } })),
      getSession: vi.fn(async () => ({ data: { session: null } })),
      updateUser: vi.fn(async () => ({ error: null })),
    },
  },
}));

vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({
    session: authState.session,
    role: authState.role,
    loading: authState.loading,
    signOut: () => signOutMock({ scope: "local" }),
  }),
}));

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@/lib/homeRoute", () => ({ redirectToHome: vi.fn() }));

import { useIdleLogout } from "@/hooks/useIdleLogout";
import { setAgentApiForTests, type AgentApi } from "@/lib/agent/api";
import { AgentHttpError } from "@/lib/agent/client";
import { agentStore } from "@/lib/agent/store";
import RoleSelectionPage from "@/pages/RoleSelectionPage";

describe("net.ts 401 vs 403 classification", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("maps 401 to auth and 403 to forbidden with a distinct permission message", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("{}", { status: 401 }));
    await expect(getJson("/x")).rejects.toMatchObject<Partial<NetError>>({
      kind: "auth",
      status: 401,
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("{}", { status: 403 }));
    let caught: unknown;
    try {
      await getJson("/x");
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(NetError);
    expect((caught as NetError).kind).toBe("forbidden");
    expect((caught as NetError).message).not.toMatch(/session has expired/i);
  });
});

describe("agentStore 403 handling and listener cleanup", () => {
  let calls = 0;
  beforeEach(() => { vi.useFakeTimers(); calls = 0; agentStore._reset(); unsubMock.mockClear(); });
  afterEach(() => { agentStore._reset(); setAgentApiForTests(null); vi.useRealTimers(); });

  it("403 stops retrying without setting authExpired, and unmount cleans up auth listener", async () => {
    setAgentApiForTests({ meta: () => { calls++; return Promise.reject(new AgentHttpError(403, "forbidden")); } } as unknown as AgentApi);
    agentStore.mount();
    agentStore.init("u-403");
    await vi.advanceTimersByTimeAsync(10);
    expect(agentStore.getState().metaStatus).toBe("error");
    expect(agentStore.getState().authExpired).toBe(false);
    expect(calls).toBe(1);
    agentStore.unmount();
    expect(unsubMock).toHaveBeenCalledTimes(1);
  });
});

describe("useIdleLogout defaults, document visibility, resume grace, and local scope", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    signOutMock.mockClear();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  it("does NOT sign out by default when enabled is omitted", async () => {
    function Probe() {
      useIdleLogout({ timeoutMs: 100, warnBeforeMs: 50 });
      return null;
    }
    await act(async () => { root.render(React.createElement(Probe)); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(signOutMock).not.toHaveBeenCalled();
  });

  it("when opted-in: pauses during sleep/resume and uses scope: 'local' after visible idle", async () => {
    const rafQueue: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});

    function OptInProbe() {
      useIdleLogout({ enabled: true, timeoutMs: 1000, warnBeforeMs: 200 });
      return null;
    }
    await act(async () => { root.render(React.createElement(OptInProbe)); });

    // Simulate a 3-hour sleep gap before next rAF tick -> must NOT fire on resume tick
    await act(async () => { vi.setSystemTime(Date.now() + 3 * 60 * 60 * 1000); });
    await act(async () => {
      const cb = rafQueue.shift();
      cb?.(performance.now());
    });
    expect(signOutMock).not.toHaveBeenCalled();

    // Advance 6 active visible ticks smoothly (<5s apart) to clear resume confirmation, then idle past 1000ms
    for (let i = 0; i < 6; i++) {
      await act(async () => { vi.setSystemTime(Date.now() + 50); });
      await act(async () => { rafQueue.shift()?.(performance.now()); });
    }
    expect(signOutMock).not.toHaveBeenCalled();

    await act(async () => { vi.setSystemTime(Date.now() + 1100); });
    await act(async () => { await rafQueue.shift()?.(performance.now()); });
    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(signOutMock).toHaveBeenCalledWith({ scope: "local" });
  });
});

describe("RoleSelectionPage loading gate", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("does not redirect to /login while AuthProvider is still loading", async () => {
    authState.loading = true;
    authState.session = null;
    authState.role = null;

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ["/select-role"] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, { path: "/select-role", element: React.createElement(RoleSelectionPage) }),
            React.createElement(Route, { path: "/login", element: React.createElement("div", null, "LOGIN_PAGE") }),
          ),
        ),
      );
    });
    expect(host.textContent).not.toContain("LOGIN_PAGE");

    // Once loading finishes with null session -> redirects to /login
    authState.loading = false;
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ["/select-role"] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, { path: "/select-role", element: React.createElement(RoleSelectionPage) }),
            React.createElement(Route, { path: "/login", element: React.createElement("div", null, "LOGIN_PAGE") }),
          ),
        ),
      );
    });
    expect(host.textContent).toContain("LOGIN_PAGE");
  });
});
