export interface Config {
  host: string;
  port: number;
  /** Folder holding the database, or ":memory:" for a throwaway instance. */
  dataDir: string;
  staticDir: string;
  /** Replaces the random setup code, for automated tests. */
  setupCode?: string;
}

export function readConfig(env: Record<string, string | undefined>): Config {
  const port = Number(env.ORBIT_PORT ?? '8460');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('ORBIT_PORT must be a port number');
  }
  return {
    host: env.ORBIT_HOST ?? '127.0.0.1',
    port,
    dataDir: env.ORBIT_DATA_DIR ?? 'data',
    staticDir: env.ORBIT_STATIC_DIR ?? 'dist',
    setupCode: env.ORBIT_SETUP_CODE || undefined,
  };
}
