package dev.lcas.jetlagapp.bridge.location

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import dev.lcas.jetlagapp.BuildConfig
import dev.lcas.jetlagapp.bridge.LocationPermission
import dev.lcas.jetlagapp.bridge.LocationPermissionAccuracy
import dev.lcas.jetlagapp.bridge.LocationPermissionAuthorization
import dev.lcas.jetlagapp.bridge.LocationProfile
import dev.lcas.jetlagapp.bridge.LocationSessionConfig
import dev.lcas.jetlagapp.bridge.LocationSessionConfigPatch
import dev.lcas.jetlagapp.bridge.media.MediaException
import java.time.Instant

/** Maps what Android knows about the two location permissions to the bridge's answer (05 §8.1, no "always"). */
object PermissionMapper {
    fun map(fine: Boolean, coarse: Boolean, asked: Boolean, canAskAgain: Boolean): LocationPermission = when {
        fine -> LocationPermission(LocationPermissionAuthorization.WhenInUse, LocationPermissionAccuracy.Full)
        // Android 12 lets the user pick "approximate": the session runs, and the server judges the accuracy.
        coarse -> LocationPermission(LocationPermissionAuthorization.WhenInUse, LocationPermissionAccuracy.Reduced)
        // Android cannot tell "never asked" from "asked, and don't ask again" without a flag of our own.
        !asked || canAskAgain -> LocationPermission(LocationPermissionAuthorization.NotDetermined, LocationPermissionAccuracy.Unknown)
        else -> LocationPermission(LocationPermissionAuthorization.Denied, LocationPermissionAccuracy.Unknown)
    }
}

/** What a patch does to a session record. Pure, so it can be tested without the system. */
object SessionChange {
    /** Throws `MediaException` when the patch is not allowed. */
    fun apply(record: SessionRecord, patch: LocationSessionConfigPatch, apiHost: String): SessionRecord {
        if (patch.gameId != null && patch.gameId != record.gameId) {
            throw MediaException.failed("the game of a session cannot change; start a new session")
        }
        var next = record
        patch.uploadUrl?.let { next = next.copy(uploadUrl = it) }
        patch.uploadToken?.let { next = next.copy(uploadToken = it) }
        patch.until?.let { next = next.copy(until = it) }
        patch.clockOffset?.let { text ->
            next = next.copy(clockOffsetMs = parseOffsetMs(text) ?: throw MediaException.failed("bad clock offset"))
        }
        patch.profile?.let { profile ->
            next = next.copy(
                profile = profileName(profile),
                state = stateFor(profile),
                reason = when (profile) {
                    LocationProfile.Active, LocationProfile.EndgameHider -> null
                    LocationProfile.Paused, LocationProfile.Rest -> "server"
                    LocationProfile.Off -> "stopped"
                },
            )
        }
        if (!UploadTarget.allows(next.uploadUrl, next.gameId, apiHost)) throw MediaException.failed("upload address not allowed")
        if (next.untilMs == null) throw MediaException.failed("bad until")
        return next
    }
}

/** The calls the web layer makes (`location.startSession` and friends), on top of the record and the service. */
class LocationControl(private val context: Context, private val kit: LocationKit = LocationKit.of(context)) {
    fun hasPermission(): Boolean =
        granted(Manifest.permission.ACCESS_FINE_LOCATION) || granted(Manifest.permission.ACCESS_COARSE_LOCATION)

    private fun granted(permission: String) =
        ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

    fun start(config: LocationSessionConfig) {
        val apiHost = BuildConfig.JETLAG_API_HOST
        if (!UploadTarget.allows(config.uploadUrl, config.gameId, apiHost)) throw MediaException.failed("upload address not allowed")
        val until = runCatching { Instant.parse(config.until) }.getOrNull() ?: throw MediaException.failed("bad until")
        if (!until.isAfter(Instant.now())) throw MediaException.failed("until has passed")
        val offset = config.clockOffset?.let { parseOffsetMs(it) ?: throw MediaException.failed("bad clock offset") } ?: 0L
        if (!hasPermission()) throw MediaException.permissionDenied("location")

        val previous = kit.sessions.load()
        val sameGame = previous?.gameId == config.gameId
        // Fixes of another game would only be refused.
        if (previous != null && !sameGame) kit.queue.clear()
        val state = stateFor(config.profile)
        kit.sessions.save(
            SessionRecord(
                gameId = config.gameId,
                uploadUrl = config.uploadUrl,
                uploadToken = config.uploadToken,
                profile = profileName(config.profile),
                until = config.until,
                clockOffsetMs = offset,
                state = state,
                reason = if (state == SessionRecord.RUNNING) null else "server",
                lastFixAtMs = if (sameGame) previous?.lastFixAtMs else null,
                lastUploadAtMs = if (sameGame) previous?.lastUploadAtMs else null,
                batchSeq = if (sameGame) previous?.batchSeq ?: 0 else 0,
            ),
        )
        apply(state == SessionRecord.RUNNING, becameRunning = true)
    }

    fun update(patch: LocationSessionConfigPatch) {
        val before = kit.sessions.load() ?: throw MediaException.notFound("no session")
        val after = SessionChange.apply(before, patch, BuildConfig.JETLAG_API_HOST)
        val running = after.state == SessionRecord.RUNNING
        if (running && !hasPermission()) throw MediaException.permissionDenied("location")
        kit.sessions.save(after)
        apply(running, becameRunning = running && before.state != SessionRecord.RUNNING)
    }

    fun stop() {
        kit.sessions.update { it.copy(state = SessionRecord.STOPPED, reason = "stopped") }
        LocationSessionService.stop(context)
        kit.scheduleBacklogFlush()
    }

    private fun apply(running: Boolean, becameRunning: Boolean) {
        if (running) {
            // Only a call from the foreground may start the service. A running
            // one is told to read the record again.
            if (becameRunning) {
                try {
                    LocationSessionService.sync(context)
                } catch (e: Exception) {
                    kit.sessions.update { it.copy(state = SessionRecord.STOPPED, reason = "rejected") }
                    throw MediaException.failed("the location service could not start")
                }
            } else {
                LocationSessionService.nudge(context)
            }
        } else {
            LocationSessionService.stop(context)
            kit.scheduleBacklogFlush()
        }
    }
}
