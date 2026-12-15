/** Invalid or missing framework configuration. Raised before any request is sent. */
export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/** A request was refused because the environment does not allow it. Nothing was sent. */
export class ProdGuardError extends Error {
  override readonly name = 'ProdGuardError';
}

/** No HTTP response was received. The message is already redacted. */
export class RequestError extends Error {
  override readonly name = 'RequestError';
}
