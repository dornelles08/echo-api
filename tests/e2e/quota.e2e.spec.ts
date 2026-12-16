import { describe, expect, it } from "vitest";

import { registerAndLogin } from "./helpers/auth";
import { makeWavBuffer, multipartFilePayload } from "./helpers/multipart";
import { type TestApp, useTestApp } from "./helpers/test-app";
import { e2eSql } from "./helpers/test-db";

async function getUserId(app: TestApp, token: string): Promise<string> {
  const response = await app.inject({
    method: "GET",
    url: "/api/me",
    headers: { authorization: `Bearer ${token}` },
  });
  const { user } = response.json() as { user: { id: string } };
  return user.id;
}

async function uploadFile(
  app: TestApp,
  token: string,
  { filename, contentType, data }: { filename: string; contentType: string; data: Buffer },
) {
  const { payload, headers } = multipartFilePayload({ filename, contentType, data });

  return app.inject({
    method: "POST",
    url: "/api/files/upload",
    headers: { authorization: `Bearer ${token}`, ...headers },
    payload,
  });
}

describe("Usage counter regression (T5.7)", () => {
  const app = useTestApp();
  const sql = e2eSql();

  it("creates exactly one usage_counters row per user after upload", async () => {
    const user = await registerAndLogin(app);
    const userId = await getUserId(app, user.token);

    // Primeiro upload de 1 minuto.
    const response1 = await uploadFile(app, user.token, {
      filename: "audio-1.wav",
      contentType: "audio/wav",
      data: makeWavBuffer(1),
    });
    expect(response1.statusCode).toBe(201);

    // Exatamente uma linha no counter (criada pelo getOrCreate no upload).
    const after1 = await sql`
      SELECT count(*)::int AS total FROM usage_counters WHERE user_id = ${userId}
    `;
    expect(after1[0]?.total).toBe(1);

    // Segundo upload de 1 minuto: mesmo counter, minutos acumulados.
    const response2 = await uploadFile(app, user.token, {
      filename: "audio-2.wav",
      contentType: "audio/wav",
      data: makeWavBuffer(1),
    });
    expect(response2.statusCode).toBe(201);

    const after2 = await sql`
      SELECT count(*)::int AS total FROM usage_counters WHERE user_id = ${userId}
    `;
    expect(after2[0]?.total).toBe(1);

    const minutesRow = await sql`
      SELECT minutes_used FROM usage_counters WHERE user_id = ${userId}
    `;
    expect(minutesRow[0]?.minutes_used).toBe(2);
  });

  it("debits exactly the expected minutes per upload", async () => {
    const user = await registerAndLogin(app);
    const userId = await getUserId(app, user.token);

    // 2 segundos de áudio = 1 minuto (arredondado para cima).
    await uploadFile(app, user.token, {
      filename: "audio.wav",
      contentType: "audio/wav",
      data: makeWavBuffer(2),
    });

    const rows = await sql`
      SELECT minutes_used FROM usage_counters WHERE user_id = ${userId}
    `;
    expect(rows[0]?.minutes_used).toBe(1);
  });
});
