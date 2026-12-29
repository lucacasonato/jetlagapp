// The offline-first layer (CLI-02b): durable store, intent outbox, per-game
// local copy with reconciliation, connectivity and low-bandwidth mode.
export { keyOf, memoryDurable, prefixOf, TABLE } from "./durable.ts";
export type { Durable, DurableEntry, DurableOp, JsonValue } from "./durable.ts";
export { idbDurable, idbEnvFromGlobal } from "./durable-idb.ts";
export type { IdbEnv, IdbFactory } from "./durable-idb.ts";
export { openDurable } from "./durable-open.ts";
export {
  BLOB_CACHE_PREFIX,
  BlobCache,
  deleteBlobCaches,
} from "./blob-cache.ts";
export type { BlobCacheFactory, BlobCacheOptions } from "./blob-cache.ts";
export { sqlDurable } from "./durable-sql.ts";
export type { SqlStore } from "./durable-sql.ts";
export {
  classifierFromRules,
  DEFAULT_REASONS,
  offlineMessageKey,
  OfflineRefusal,
  onlineOnlyClassifier,
} from "./intent-class.ts";
export type {
  IntentClass,
  IntentClassifier,
  IntentInfo,
  OnlineOnlyReason,
  RulesClass,
} from "./intent-class.ts";
export { Connectivity, OFFLINE_AFTER } from "./connectivity.ts";
export type { ConnectivityOptions, SyncState } from "./connectivity.ts";
export {
  ENTER_AFTER,
  LEAVE_AFTER,
  LocationThinner,
  LowBandwidth,
  policyFor,
  SLOW_BITS_PER_SECOND,
  SLOW_ROUND_TRIP,
} from "./low-bandwidth.ts";
export type {
  LowBandwidthOptions,
  LowBandwidthPolicy,
  LowBandwidthSetting,
} from "./low-bandwidth.ts";
export {
  classifyFailure,
  IntentRejectedError,
  isPending,
  Outbox,
  UPLOAD_FAILED,
} from "./outbox.ts";
export type {
  DeadlineRisk,
  DeliveryState,
  IntentInput,
  OutboxEvent,
  OutboxOptions,
  OutboxRecord,
  OutboxSummary,
  ProblemInfo,
  RecordStatus,
  Send,
  SendContext,
  SendResult,
} from "./outbox.ts";
export {
  courierRequest,
  CourierTokens,
  gameIntentSender,
  gameViewLoader,
  intentPayload,
} from "./game-api.ts";
export type { CourierTokensOptions, GameRoutes } from "./game-api.ts";
export {
  ANNOTATION_SEND_TYPES,
  annotationIntentSender,
  isAnnotationSendType,
  withAnnotations,
} from "./annotation-send.ts";
export type {
  AnnotationAnswer,
  AnnotationReceived,
  AnnotationRoutes,
} from "./annotation-send.ts";
export {
  FEED_SEND_TYPES,
  feedIntentSender,
  isFeedSendType,
  LocalFileLost,
  MEDIA_UNAVAILABLE,
  MediaFileError,
  TransferError,
  withFeed,
} from "./feed-send.ts";
export type { FeedMedia, FeedRoutes, LocalMedia } from "./feed-send.ts";
export { COURIER_UNDELIVERED, CourierHandoff } from "./courier.ts";
export type {
  CourierBody,
  CourierHandoffOptions,
  CourierPort,
} from "./courier.ts";
export { packSource } from "./packs.ts";
export type { PackSource } from "./packs.ts";
export { GameSync } from "./game-sync.ts";
export type {
  GameFold,
  GameSummary,
  GameSyncOptions,
  WireGameView,
} from "./game-sync.ts";
export { LocalStore, wipeDurable } from "./local-store.ts";
export type { Durability, LocalStoreOptions } from "./local-store.ts";
