import JSON5 from "json5";

export interface WorkerConfigInput {
  projectName: string;
  appUrl: string;
  databaseId: string;
  transactionalFromEmail: string;
  transactionalFromName: string;
  turnstileSiteKey: string;
  server: string;
  agent: string;
  client: string;
}

interface ServerWorkerConfig {
  [key: string]: unknown;
  vars?: Record<string, unknown>;
}

export function parseWorkerConfig(config: string): ServerWorkerConfig {
  const parsed = JSON5.parse<unknown>(config);
  if (!isConfigObject(parsed)) throw new Error("Worker config must be an object");
  const vars = parsed["vars"];
  if (vars !== undefined) {
    if (!isConfigObject(vars)) throw new Error("Worker config vars must be an object");
    const environment = vars["ENVIRONMENT"];
    if (environment !== undefined && typeof environment !== "string") {
      throw new Error("Worker config vars.ENVIRONMENT must be a string");
    }
  }
  return parsed as ServerWorkerConfig;
}

function isConfigObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Secrets the server refuses to start without. `create` generates them and
// `doctor` checks they are set.
export const requiredSecretNames = [
  "BETTER_AUTH_SECRET",
  "CREDENTIAL_ENCRYPTION_KEY",
  "TRACKING_SIGNING_SECRET",
] as const;

export const emailSendingEventTypes = [
  "delivered",
  "deferred",
  "bounced",
  "failed",
  "rejected",
  "complained",
] as const;

// Wrangler is a dependency of the server package, so every Cloudflare command
// runs through its workspace.
export function serverWrangler(...args: string[]): string[] {
  return ["--filter", "@openengage/server", "exec", "wrangler", ...args];
}

export function cloudflareResourceNames(projectName: string) {
  return {
    database: `${projectName}-db`,
    bucket: `${projectName}-assets`,
    queues: {
      programMemberImport: `${projectName}-program-member-import`,
      jobs: `${projectName}-jobs`,
      delivery: `${projectName}-delivery`,
      deadLetter: `${projectName}-dead-letter`,
      emailEvents: `${projectName}-email-events`,
    },
  } as const;
}

export function readConfiguredResources(serverConfig: string) {
  const database = serverConfig.match(/"database_name"\s*:\s*"([^"]+)"/)?.[1] ?? "";
  const fromEmail = serverConfig.match(/"TRANSACTIONAL_FROM_EMAIL"\s*:\s*"([^"]+)"/)?.[1] ?? "";
  const emailEventsQueue = serverConfig.match(/"queue"\s*:\s*"([^"]+-email-events)"/)?.[1] ?? "";
  const queues = [
    ...new Set(
      Array.from(
        serverConfig.matchAll(/"(?:queue|dead_letter_queue)"\s*:\s*"([^"]+)"/g),
        (match) => match[1] ?? "",
      ),
    ),
  ];
  return {
    database,
    bucket: serverConfig.match(/"bucket_name"\s*:\s*"([^"]+)"/)?.[1] ?? "",
    queues,
    fromEmail,
    sendingDomain: fromEmail.split("@")[1] ?? "",
    emailEventsQueue,
    hasEmailBinding:
      /"send_email"\s*:/.test(serverConfig) &&
      /"name"\s*:\s*"EMAIL"/.test(serverConfig) &&
      /"allowed_sender_addresses"\s*:/.test(serverConfig),
  };
}

export function rewriteWorkerConfigs(input: WorkerConfigInput): {
  server: string;
  agent: string;
  client: string;
} {
  const { projectName } = input;
  const resources = cloudflareResourceNames(projectName);
  const server = parseWorkerConfig(
    input.server
      .replaceAll('"name": "openengage-server"', `"name": "${projectName}-server"`)
      .replaceAll('"service": "openengage-agent"', `"service": "${projectName}-agent"`)
      .replaceAll('"database_name": "openengage-db"', `"database_name": "${resources.database}"`)
      .replaceAll("00000000-0000-0000-0000-000000000000", input.databaseId)
      .replaceAll("openengage-assets", resources.bucket)
      .replaceAll("openengage-program-member-import", resources.queues.programMemberImport)
      .replaceAll("openengage-jobs", resources.queues.jobs)
      .replaceAll("openengage-delivery", resources.queues.delivery)
      .replaceAll("openengage-dead-letter", resources.queues.deadLetter)
      .replaceAll("openengage-email-events", resources.queues.emailEvents)
      .replaceAll("notifications@example.com", input.transactionalFromEmail)
      .replaceAll(
        '"TRANSACTIONAL_FROM_NAME": "OpenEngage"',
        `"TRANSACTIONAL_FROM_NAME": ${JSON.stringify(input.transactionalFromName)}`,
      )
      .replaceAll(
        '"TURNSTILE_SITE_KEY": ""',
        `"TURNSTILE_SITE_KEY": ${JSON.stringify(input.turnstileSiteKey)}`,
      )
      .replaceAll('"APP_URL": "http://localhost:5173"', `"APP_URL": "${input.appUrl}"`),
  );
  server.vars = { ...server.vars, ENVIRONMENT: "production" };
  return {
    server: `${JSON.stringify(server, null, 2)}\n`,
    agent: input.agent
      .replaceAll('"name": "openengage-agent"', `"name": "${projectName}-agent"`)
      .replaceAll('"service": "openengage-server"', `"service": "${projectName}-server"`),
    client: input.client
      .replaceAll('"name": "openengage"', `"name": "${projectName}"`)
      .replaceAll('"service": "openengage-server"', `"service": "${projectName}-server"`)
      .replaceAll('"APP_URL": "http://localhost:5173"', `"APP_URL": "${input.appUrl}"`),
  };
}

export const initialWorkerDeployCommands = [
  ["--filter", "@openengage/agent", "deploy:bootstrap"],
  ["deploy"],
] as const;
