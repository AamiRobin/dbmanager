import type { DbEngine } from "@/lib/db/schema";

export interface ConnectionSnippets {
  databaseUrl: string;
  envSnippet: string;
  prismaSnippet: string;
  drizzleSnippet: string;
  cliCommand: string;
}

function escapeShellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function escapeEnvDoubleQuote(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\$/g, "\\$")
    .replace(/`/g, "\\`")
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n");
}

function escapeJsDoubleQuote(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n]/g, "");
}

export function buildConnectionSnippets(params: {
  engine: DbEngine;
  connectionUrl: string;
  databaseName: string;
  username: string;
}): ConnectionSnippets {
  const { engine, connectionUrl, databaseName, username } = params;

  const envVarName =
    engine === "redis"
      ? "REDIS_URL"
      : engine === "mongodb"
      ? "MONGODB_URI"
      : "DATABASE_URL";

  const envSnippet = `${envVarName}="${escapeEnvDoubleQuote(connectionUrl)}"`;

  let prismaSnippet = "";
  if (engine === "postgres") {
    prismaSnippet = `datasource db {\n  provider = "postgresql"\n  url      = env("DATABASE_URL")\n}`;
  } else if (engine === "mariadb" || engine === "mysql") {
    prismaSnippet = `datasource db {\n  provider = "mysql"\n  url      = env("DATABASE_URL")\n}`;
  } else if (engine === "mongodb") {
    prismaSnippet = `datasource db {\n  provider = "mongodb"\n  url      = env("MONGODB_URI")\n}`;
  } else if (engine === "sqlite") {
    prismaSnippet = `datasource db {\n  provider = "sqlite"\n  url      = env("DATABASE_URL")\n}`;
  } else {
    prismaSnippet = `// Redis is typically accessed via ioredis\nimport Redis from "ioredis";\nexport const redis = new Redis(process.env.REDIS_URL!);`;
  }

  let drizzleSnippet = "";
  if (engine === "postgres") {
    drizzleSnippet = `import { drizzle } from "drizzle-orm/node-postgres";\nexport const db = drizzle(process.env.DATABASE_URL!);`;
  } else if (engine === "mariadb" || engine === "mysql") {
    drizzleSnippet = `import { drizzle } from "drizzle-orm/mysql2";\nexport const db = drizzle(process.env.DATABASE_URL!);`;
  } else if (engine === "sqlite") {
    drizzleSnippet = `import { drizzle } from "drizzle-orm/better-sqlite3";\nexport const db = drizzle(process.env.DATABASE_URL!);`;
  } else if (engine === "mongodb") {
    drizzleSnippet = `import { MongoClient } from "mongodb";\nconst client = new MongoClient(process.env.MONGODB_URI!);\nexport const db = client.db("${escapeJsDoubleQuote(databaseName)}");`;
  } else {
    drizzleSnippet = `import Redis from "ioredis";\nexport const redis = new Redis(process.env.REDIS_URL!);`;
  }

  const quotedUrl = escapeShellSingleQuote(connectionUrl);
  let cliCommand = "";
  if (engine === "postgres") {
    cliCommand = `psql ${quotedUrl}`;
  } else if (engine === "mariadb" || engine === "mysql") {
    cliCommand = `mysql -u ${escapeShellSingleQuote(username)} -p ${escapeShellSingleQuote(databaseName)}`;
  } else if (engine === "mongodb") {
    cliCommand = `mongosh ${quotedUrl}`;
  } else if (engine === "redis") {
    cliCommand = `redis-cli -u ${quotedUrl}`;
  } else {
    cliCommand = `sqlite3 ${quotedUrl}`;
  }

  return {
    databaseUrl: connectionUrl,
    envSnippet,
    prismaSnippet,
    drizzleSnippet,
    cliCommand,
  };
}
