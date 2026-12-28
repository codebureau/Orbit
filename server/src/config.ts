export interface Config {
  host: string;
  port: number;
  /** Folder holding the database, or ":memory:" for a throwaway instance. */
  dataDir: string;
  staticDir: string;
  /** Who push services can contact about this server: a mailto: or https: address. */
  pushContact: string;
  /** False in automated tests, so they never contact a real push service. */
  push: boolean;
  /** The release running, and the commit it was built from. */
  version: string;
  commit: string;
  /** Replaces the random setup code, for automated tests. */
  setupCode?: string;
}

export function readConfig(env: Record<string, string | undefined>): Config {
  const port = Number(env.ORBIT_PORT ?? '8460');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('ORBIT_PORT must be a port number');
  }
  const pushContact = env.ORBIT_PUSH_CONTACT || 'https://example.com';
  if (!/^(mailto:|https:\/\/)./.test(pushContact)) {
    throw new Error('ORBIT_PUSH_CONTACT must start with mailto: or https://');
  }
  return {
    host: env.ORBIT_HOST ?? '127.0.0.1',
    port,
    dataDir: env.ORBIT_DATA_DIR ?? 'data',
    staticDir: env.ORBIT_STATIC_DIR ?? 'dist',
    version: env.ORBIT_VERSION || 'dev',
    commit: env.ORBIT_COMMIT || '',
    push: env.ORBIT_PUSH !== 'off',
    pushContact,
    setupCode: env.ORBIT_SETUP_CODE || undefined,
  };
}
