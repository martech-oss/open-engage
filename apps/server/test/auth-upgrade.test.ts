import { getAuthTables } from "better-auth/db";
import {
  organization as organizationPlugin,
  twoFactor as twoFactorPlugin,
} from "better-auth/plugins";
import { env, exports } from "cloudflare:workers";
import { eq, getTableColumns } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import {
  createDatabase,
  uuidv7,
  user,
  session,
  account,
  verification,
  organization,
  member,
  invitation,
  twoFactor,
} from "@openengage/database/testing";

import { createAuth } from "../src/auth/service";

const authTables = {
  user,
  session,
  account,
  verification,
  organization,
  member,
  invitation,
  twoFactor,
};

const origin = "http://localhost:8787";

// Written by Better Auth 1.6.35 with the BETTER_AUTH_SECRET of vitest.config.ts.
// They stand for rows that a deployed database already holds.
const legacy = {
  password: "legacy-password-1.6",
  passwordHash:
    "f093059d6a2df0cb4804f7942ef259e1:5d4d671aef0d69369c2f722d52f82a20766ed5b49acc2eb0e4a46a7ac0f99c1aaeb0dd396a9d8a7c4a0be9a9b145cc6239dbaa08d958880d816d85ac6b0d8ecb",
  totpSecret: "legacy-totp-secret-from-1-6-35-a",
  encryptedTotpSecret:
    "37846f6bd65393ad72500a213b02b7defd25de7dc6fa917b5addba84af7b86d02291f933ba95dfd0a2e00159002a3a2fc9201efdaa2bd82bf1ba0d9f0948c678efab2fee143792d1",
  encryptedBackupCodes:
    "f861685af9dfb5714e37ffc70a0e8c5c2671fd1671e3922eb2e807c503e8b485079dff0a34d6f0465be5821de01781f6fe8024bdeb5faaf05d02a3e41259c45b639dcdb718",
  backupCode: "aaaaa-11111",
  sessionToken: "legacy-session-token-1-6-35",
  sessionSignature: "UaYcViUd+13lsn/CL7IWSyW5LBmbtSmKRm4DvApm3zQ=",
};

describe("Better Auth schema", () => {
  it("has a column for every field Better Auth reads or writes", () => {
    const tables = getAuthTables({ plugins: [twoFactorPlugin(), organizationPlugin()] });
    const missing = Object.values(tables).flatMap(({ modelName, fields }) => {
      const table = Object.entries(authTables).find(([name]) => name === modelName)?.[1];
      if (!table) return [modelName];
      const columns = new Set(Object.keys(getTableColumns(table)));
      return Object.entries(fields)
        .map(([name, field]) => field.fieldName ?? name)
        .filter((name) => !columns.has(name))
        .map((name) => `${modelName}.${name}`);
    });
    expect(Object.keys(tables)).toEqual(expect.arrayContaining(Object.keys(authTables)));
    expect(missing).toEqual([]);
  });
});

describe("accounts created with Better Auth 1.6", () => {
  it("keeps the password and the signed-in session valid", async () => {
    const email = await seedLegacyUser();

    const existing = await call("/get-session", {
      cookie: `__Secure-openengage.session_token=${encodeURIComponent(`${legacy.sessionToken}.${legacy.sessionSignature}`)}`,
    });
    expect(await existing.json()).toMatchObject({ user: { email } });

    const wrong = await call("/sign-in/email", { body: { email, password: "not-the-password" } });
    expect(wrong.status).toBe(401);

    const signedIn = await call("/sign-in/email", { body: { email, password: legacy.password } });
    expect(signedIn.status).toBe(200);
    expect(await (await call("/get-session", { cookie: cookies(signedIn) })).json()).toMatchObject({
      user: { email },
    });
  });

  it("accepts the existing authenticator and backup codes", async () => {
    const email = await seedLegacyUser({ twoFactor: true });

    for (const verification of [
      { path: "/two-factor/verify-totp", code: await totp(legacy.totpSecret) },
      { path: "/two-factor/verify-backup-code", code: legacy.backupCode },
    ]) {
      const challenge = await call("/sign-in/email", {
        body: { email, password: legacy.password },
      });
      expect(await challenge.json()).toMatchObject({ twoFactorRedirect: true });
      const cookie = cookies(challenge);
      expect(await (await call("/get-session", { cookie })).json()).toBeNull();

      const verified = await call(verification.path, { cookie, body: { code: verification.code } });
      expect(verified.status).toBe(200);
      expect(
        await (await call("/get-session", { cookie: cookies(verified) })).json(),
      ).toMatchObject({ user: { email } });
    }
  });
});

describe("new accounts", () => {
  it("signs up, turns on TOTP, creates a workspace and signs out", async () => {
    const email = `${uuidv7()}@example.com`;
    const password = "a-new-long-password";
    const signUp = await call("/sign-up/email", { body: { email, password, name: "New User" } });
    expect(signUp.status).toBe(200);
    const unverified = await call("/sign-in/email", { body: { email, password } });
    expect(unverified.status).toBe(403);

    const orm = createDatabase(env.DB).orm;
    await orm.update(user).set({ emailVerified: true }).where(eq(user.email, email));
    const signedIn = await call("/sign-in/email", { body: { email, password } });
    let cookie = cookies(signedIn);

    const enabled = await call("/two-factor/enable", {
      cookie,
      body: { password, issuer: "OpenEngage" },
    });
    const setup = await enabled.json<{ method: string; totpURI: string; backupCodes: string[] }>();
    expect(setup.method).toBe("totp");
    expect(setup.backupCodes.length).toBeGreaterThan(0);
    const secret = new URL(setup.totpURI).searchParams.get("secret") ?? "";
    const verified = await call("/two-factor/verify-totp", {
      cookie,
      body: { code: await totp(decodeBase32(secret)) },
    });
    expect(verified.status).toBe(200);
    cookie = cookies(verified) || cookie;
    expect(
      await orm.select({ enabled: user.twoFactorEnabled }).from(user).where(eq(user.email, email)),
    ).toEqual([{ enabled: true }]);

    const slug = `ws-${uuidv7()}`;
    const created = await call("/organization/create", { cookie, body: { name: "New", slug } });
    expect(created.status).toBe(200);
    expect(await created.json()).toMatchObject({ slug, members: [{ role: "owner" }] });

    expect((await call("/sign-out", { cookie, body: {} })).status).toBe(200);
    expect(await (await call("/get-session", { cookie })).json()).toBeNull();
  });
});

async function seedLegacyUser(options: { twoFactor?: boolean } = {}): Promise<string> {
  const userId = uuidv7();
  const email = `${userId}@example.com`;
  const now = new Date();
  const orm = createDatabase(env.DB).orm;
  await orm.insert(user).values({
    id: userId,
    name: "Legacy User",
    email,
    emailVerified: true,
    twoFactorEnabled: options.twoFactor ?? false,
    createdAt: now,
    updatedAt: now,
  });
  await orm.insert(authTables.account).values({
    id: uuidv7(),
    accountId: userId,
    providerId: "credential",
    userId,
    password: legacy.passwordHash,
    createdAt: now,
    updatedAt: now,
  });
  if (options.twoFactor) {
    await orm.insert(authTables.twoFactor).values({
      id: uuidv7(),
      userId,
      secret: legacy.encryptedTotpSecret,
      backupCodes: legacy.encryptedBackupCodes,
    });
  } else {
    await orm.insert(session).values({
      id: uuidv7(),
      token: legacy.sessionToken,
      userId,
      expiresAt: new Date(now.getTime() + 86_400_000),
      createdAt: now,
      updatedAt: now,
    });
  }
  return email;
}

function call(
  path: string,
  { cookie, body }: { cookie?: string; body?: Record<string, unknown> },
): Promise<Response> {
  return exports.default.fetch(
    new Request(`${origin}/api/auth${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        origin,
        ...(cookie ? { cookie } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
  );
}

function cookies(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0] ?? "")
    .filter((value) => !value.endsWith("="))
    .join("; ");
}

async function totp(secret: string): Promise<string> {
  return (await createAuth(env).api.generateTOTP({ body: { secret } })).code;
}

function decodeBase32(value: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = Array.from(value.replace(/=+$/, ""))
    .map((character) => alphabet.indexOf(character).toString(2).padStart(5, "0"))
    .join("");
  const bytes = (bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2));
  return new TextDecoder().decode(new Uint8Array(bytes));
}
