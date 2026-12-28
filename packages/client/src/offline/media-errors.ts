// What can go wrong with the files of a message on their way up. The app's
// uploader throws these; the feed sender and the outbox sort them.

/**
 * The api answered, but a file did not reach the bucket: the bucket refused
 * it, a browser blocked the request (CORS, CSP), or the shell refused the
 * address. That says nothing about the connection to the api, so the outbox
 * does not call the app offline for it. It backs off and, after a few, gives
 * the message up as failed (`feed.upload_failed`).
 */
export class TransferError extends Error {
  /** The bridge's code, such as `network`, `http.403` or `url.not_allowed`. */
  readonly problemCode: string;
  /** The local id of the file, once the sender knows it. */
  readonly fileId: string | undefined;

  constructor(
    problemCode: string,
    options?: { cause?: unknown; fileId?: string },
  ) {
    super(
      `upload failed: ${problemCode}`,
      options?.cause === undefined ? undefined : { cause: options.cause },
    );
    this.name = "TransferError";
    this.problemCode = problemCode;
    this.fileId = options?.fileId;
  }
}

/** The device no longer has a file a queued message needs, or cannot read it. */
export class LocalFileLost extends Error {
  constructor() {
    super("local file lost");
    this.name = "LocalFileLost";
  }
}

/**
 * One file of a message failed. `cause` says why: a `LocalFileLost`, a
 * `TransferError`, the api's refusal (`ApiProblemError`) or no answer.
 */
export class MediaFileError extends Error {
  /** The bridge's local id of the file. */
  readonly fileId: string;

  constructor(fileId: string, cause: unknown) {
    super(`file ${fileId} failed`, { cause });
    this.name = "MediaFileError";
    this.fileId = fileId;
  }
}
