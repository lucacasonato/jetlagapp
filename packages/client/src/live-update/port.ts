// The part of the Capawesome Live Update plugin (9.1.0) that the app uses
// (05 §1.5). The plugin's own types satisfy this structurally; tests use fakes.

export interface ReadyResult {
  /** Bundle running now. null is the bundle built into the binary. */
  currentBundleId: string | null;
  /**
   * After a rollback: the bundle that failed to call `ready()`. Otherwise the
   * bundle that last called it.
   */
  previousBundleId: string | null;
  /** The plugin reset the app to the built-in bundle because `ready()` was late. */
  rollback: boolean;
}

export interface LiveUpdatePort {
  ready(): Promise<ReadyResult>;
  getCurrentBundle(): Promise<{ bundleId: string | null }>;
  getNextBundle(): Promise<{ bundleId: string | null }>;
  getDownloadedBundles(): Promise<{ bundleIds: string[] }>;
  downloadBundle(options: {
    url: string;
    bundleId: string;
    /** SHA-256 of the zip, hex. */
    checksum: string;
    /** RSASSA-PKCS1-v1_5 over the SHA-256 of the zip, base64. */
    signature: string;
  }): Promise<void>;
  setNextBundle(options: { bundleId: string | null }): Promise<void>;
  deleteBundle(options: { bundleId: string }): Promise<void>;
  /** Loads the next bundle and reloads the web view. */
  reload(): Promise<void>;
  getDeviceId(): Promise<{ deviceId: string }>;
  /**
   * The update channel the shell was built for: the plugin's native setting
   * (`defaultChannel`), `null` if there is none.
   */
  getChannel(): Promise<{ channel: string | null }>;
}

/** Name the plugin registers under. */
export const LIVE_UPDATE_PLUGIN_NAME = "LiveUpdate";
