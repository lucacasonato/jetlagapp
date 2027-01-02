// The SQL lives in `server/migrations/{main,ephemeral}/NNNN_description.sql`.
// Text imports embed it in the bundle, so the server needs no file read
// permission for migrations. Add a new file to the lists below, in order.
// A test checks that the lists match the directories.
import { defineMigrations } from "./migrate.ts";
import type { Migration } from "./migrate.ts";
import main0001 from "../../migrations/main/0001_identity.sql" with {
  type: "text",
};
import main0002 from "../../migrations/main/0002_unlock.sql" with {
  type: "text",
};
import main0003 from "../../migrations/main/0003_maps.sql" with {
  type: "text",
};
import main0004 from "../../migrations/main/0004_rooms_games.sql" with {
  type: "text",
};
import main0005 from "../../migrations/main/0005_event_store.sql" with {
  type: "text",
};
import main0006 from "../../migrations/main/0006_media_ops.sql" with {
  type: "text",
};
import main0007 from "../../migrations/main/0007_media_thumb_hash.sql" with {
  type: "text",
};
import main0008 from "../../migrations/main/0008_geo_computations.sql" with {
  type: "text",
};
import main0009 from "../../migrations/main/0009_session_tokens.sql" with {
  type: "text",
};
import main0010 from "../../migrations/main/0010_email_passkeys.sql" with {
  type: "text",
};
import main0011 from "../../migrations/main/0011_social_nonces.sql" with {
  type: "text",
};
import main0012 from "../../migrations/main/0012_unlock_ext.sql" with {
  type: "text",
};
import main0013 from "../../migrations/main/0013_data_exports.sql" with {
  type: "text",
};
import main0014 from "../../migrations/main/0014_rooms_lobby.sql" with {
  type: "text",
};
import main0015 from "../../migrations/main/0015_admin_auth.sql" with {
  type: "text",
};
import main0016 from "../../migrations/main/0016_map_authoring.sql" with {
  type: "text",
};
import main0017 from "../../migrations/main/0017_apple_refresh_token.sql" with {
  type: "text",
};
import main0018 from "../../migrations/main/0018_app_bundles.sql" with {
  type: "text",
};
import main0019 from "../../migrations/main/0019_ci_tokens.sql" with {
  type: "text",
};
import main0020 from "../../migrations/main/0020_refresh_grace.sql" with {
  type: "text",
};
import main0021 from "../../migrations/main/0021_annotations.sql" with {
  type: "text",
};
import main0022 from "../../migrations/main/0022_notification_settings.sql" with {
  type: "text",
};
import main0023 from "../../migrations/main/0023_map_blob_gc.sql" with {
  type: "text",
};
import ephemeral0001 from "../../migrations/ephemeral/0001_ephemeral.sql" with {
  type: "text",
};
import ephemeral0002 from "../../migrations/ephemeral/0002_push_outbox_delivery.sql" with {
  type: "text",
};
import ephemeral0003 from "../../migrations/ephemeral/0003_client_errors.sql" with {
  type: "text",
};
import ephemeral0004 from "../../migrations/ephemeral/0004_idempotency.sql" with {
  type: "text",
};
import ephemeral0005 from "../../migrations/ephemeral/0005_idempotency_expiry.sql" with {
  type: "text",
};
import ephemeral0006 from "../../migrations/ephemeral/0006_bundle_health.sql" with {
  type: "text",
};

export const mainMigrations: Migration[] = defineMigrations({
  "0001_identity": main0001,
  "0002_unlock": main0002,
  "0003_maps": main0003,
  "0004_rooms_games": main0004,
  "0005_event_store": main0005,
  "0006_media_ops": main0006,
  "0007_media_thumb_hash": main0007,
  "0008_geo_computations": main0008,
  "0009_session_tokens": main0009,
  "0010_email_passkeys": main0010,
  "0011_social_nonces": main0011,
  "0012_unlock_ext": main0012,
  "0013_data_exports": main0013,
  "0014_rooms_lobby": main0014,
  "0015_admin_auth": main0015,
  "0016_map_authoring": main0016,
  "0017_apple_refresh_token": main0017,
  "0018_app_bundles": main0018,
  "0019_ci_tokens": main0019,
  "0020_refresh_grace": main0020,
  "0021_annotations": main0021,
  "0022_notification_settings": main0022,
  "0023_map_blob_gc": main0023,
});

export const ephemeralMigrations: Migration[] = defineMigrations({
  "0001_ephemeral": ephemeral0001,
  "0002_push_outbox_delivery": ephemeral0002,
  "0003_client_errors": ephemeral0003,
  "0004_idempotency": ephemeral0004,
  "0005_idempotency_expiry": ephemeral0005,
  "0006_bundle_health": ephemeral0006,
});
