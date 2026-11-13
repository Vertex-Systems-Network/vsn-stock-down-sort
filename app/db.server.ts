import { AsyncLocalStorage } from "node:async_hooks";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { getAppEnvironment } from "./environment.server";

export function createPrismaClient() {
  if (getAppEnvironment() === "development") {
    return new PrismaClient({
      log: ["error"],
    });
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is required for hosted Prisma.");
  }

  const adapter = new PrismaPg({ connectionString });
  return new PrismaClient({
    adapter,
    log: ["error"],
  });
}

type RequestScope = { prisma?: PrismaClient; closed?: boolean };
const requestScope = new AsyncLocalStorage<RequestScope>();

/**
 * Shares one Prisma client (one Postgres pool) across a Worker invocation.
 * A fresh client per operation costs ~15 ms CPU plus a database handshake
 * each time, which pushed busy requests over the Worker resource limits.
 */
export async function runWithRequestPrisma<T>(
  handler: () => Promise<T>,
): Promise<T> {
  const scope: RequestScope = {};

  try {
    return await requestScope.run(scope, handler);
  } finally {
    // Work that outlives the invocation falls back to per-operation clients.
    scope.closed = true;
    await scope.prisma?.$disconnect();
  }
}

export async function withPrismaClient<T>(
  operation: (prisma: PrismaClient) => Promise<T>,
): Promise<T> {
  const scope = requestScope.getStore();
  if (scope && !scope.closed) {
    return operation((scope.prisma ??= createPrismaClient()));
  }

  const prisma = createPrismaClient();

  try {
    return await operation(prisma);
  } finally {
    await prisma.$disconnect();
  }
}
