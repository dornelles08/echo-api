import { describe, expect, it } from "vitest";

import { toBetterAuthUrl } from "./auth.routes";

describe("toBetterAuthUrl", () => {
  it("mantém a URL quando BETTER_AUTH_URL não está definido", () => {
    expect(toBetterAuthUrl("/api/auth/get-session", "localhost:3333", undefined)).toBe(
      "http://localhost:3333/api/auth/get-session",
    );
  });

  it("mantém a URL quando BETTER_AUTH_URL é origem pura (dev local)", () => {
    expect(
      toBetterAuthUrl("/api/auth/sign-in/email", "localhost:3333", "http://localhost:3333"),
    ).toBe("http://localhost:3333/api/auth/sign-in/email");
  });

  it("reescreve para o path externo completo (homelab sob /echo)", () => {
    expect(
      toBetterAuthUrl(
        "/api/auth/sign-in/email",
        "homelab.example.net",
        "https://homelab.example.net/echo/api/auth",
      ),
    ).toBe("http://homelab.example.net/echo/api/auth/sign-in/email");
  });

  it("preserva query string ao reescrever", () => {
    expect(
      toBetterAuthUrl(
        "/api/auth/callback/google?code=abc&state=xyz",
        "homelab.example.net",
        "https://homelab.example.net/echo/api/auth/",
      ),
    ).toBe("http://homelab.example.net/echo/api/auth/callback/google?code=abc&state=xyz");
  });

  it("não reescreve caminhos fora do mount de auth", () => {
    expect(
      toBetterAuthUrl(
        "/api/health",
        "homelab.example.net",
        "https://homelab.example.net/echo/api/auth",
      ),
    ).toBe("http://homelab.example.net/api/health");
  });

  it("ignora BETTER_AUTH_URL malformada", () => {
    expect(toBetterAuthUrl("/api/auth/get-session", "localhost:3333", "não-é-url")).toBe(
      "http://localhost:3333/api/auth/get-session",
    );
  });
});
