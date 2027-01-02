export function resolveApiUrls(options: {
  configuredApi?: string; configuredStore?: string;
  metroHost?: string; webHost?: string; webOrigin?: string; nativeDevelopment: boolean; android: boolean;
}) {
  // '/api/v1' means the address this page came from.
  const address = (value?: string) => {
    const clean = value?.trim().replace(/\/+$/, '');
    return clean?.startsWith('/') ? options.webOrigin && options.webOrigin + clean : clean;
  };
  const explicit = address(options.configuredApi);
  let host = options.android ? '10.0.2.2' : '127.0.0.1';
  if (options.webHost) host = options.webHost;
  if (options.nativeDevelopment && options.metroHost) {
    try {
      const metro = new URL(/^https?:\/\//.test(options.metroHost) ? options.metroHost : `http://${options.metroHost}`);
      // An Expo tunnel forwards Metro only; port 8000 is not exposed by it.
      if (!/\.(?:exp\.direct|expo\.dev)$/.test(metro.hostname)) host = metro.hostname;
    } catch { /* Keep the platform default when Metro has no usable host. */ }
  }
  const api = explicit || `http://${host}:8000/api/v1`;
  const parsed = new URL(api);
  const origin = parsed.origin;
  parsed.port = '5011'; parsed.pathname = ''; parsed.search = ''; parsed.hash = '';
  const store = address(options.configuredStore) || parsed.origin;
  return { api, origin, store };
}
