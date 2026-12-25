package dev.lcas.jetlagapp.bridge.location

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit

/**
 * A fix waiting for upload. `atMs` is the capture time already corrected by
 * the server offset (epoch milliseconds). Coordinates stay on the device and in
 * the request to the API; they are never logged.
 */
data class QueuedFix(
    val atMs: Long,
    val lat: Double,
    val lng: Double,
    val acc: Double,
    val spd: Double? = null,
    val hdg: Double? = null,
    val alt: Double? = null,
    val altAcc: Double? = null,
    /** `fg` while the app is on screen, `bg` otherwise (`zFix.src`). */
    val src: String = "bg",
)

/** A queued fix with the row id the store gave it. */
data class StoredFix(val id: Long, val fix: QueuedFix)

/** Where queued fixes live. The device uses SQLite; tests use memory. */
interface FixStore {
    fun add(fix: QueuedFix)

    /** The oldest `limit` fixes, in capture order. */
    fun oldest(limit: Int): List<StoredFix>

    fun remove(ids: Collection<Long>)

    fun count(): Int

    /** Removes fixes captured before `cutoffMs`. */
    fun removeBefore(cutoffMs: Long)

    /** Removes the oldest fixes until at most `keep` are left. */
    fun trimTo(keep: Int)

    fun clear()
}

/**
 * The durable upload queue (05 §8.1): fixes are written before anything is
 * sent and removed when the server has acknowledged them, so a kill of the
 * process loses nothing that the provider already delivered.
 */
class FixQueue(private val store: FixStore, private val nowMs: () -> Long = System::currentTimeMillis) {
    fun enqueue(fix: QueuedFix) {
        store.add(fix)
    }

    /** The next batch: oldest first, never more than [FlushPolicy.MAX_BATCH]. Old fixes are dropped first. */
    fun nextBatch(): List<StoredFix> {
        prune()
        return store.oldest(FlushPolicy.MAX_BATCH)
    }

    fun acknowledge(batch: List<StoredFix>) = store.remove(batch.map { it.id })

    fun size(): Int = store.count()

    fun clear() = store.clear()

    /** Drops what is too old to be useful, and the oldest of an overlong queue. */
    fun prune() {
        store.removeBefore(nowMs() - FlushPolicy.MAX_AGE_MS)
        if (store.count() > FlushPolicy.MAX_QUEUED) store.trimTo(FlushPolicy.MAX_QUEUED)
    }
}

/** SQLite in the app's private storage. */
class SqliteFixStore(context: Context) : FixStore {
    private val helper = object : SQLiteOpenHelper(context.applicationContext, "jetlag-location.db", null, 1) {
        override fun onCreate(db: SQLiteDatabase) {
            db.execSQL(
                "CREATE TABLE fixes (id INTEGER PRIMARY KEY AUTOINCREMENT, at_ms INTEGER NOT NULL, lat REAL NOT NULL, " +
                    "lng REAL NOT NULL, acc REAL NOT NULL, spd REAL, hdg REAL, alt REAL, alt_acc REAL, src TEXT NOT NULL)",
            )
            db.execSQL("CREATE INDEX fixes_at ON fixes (at_ms, id)")
        }

        override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit
    }

    override fun add(fix: QueuedFix) {
        val values = ContentValues().apply {
            put("at_ms", fix.atMs)
            put("lat", fix.lat)
            put("lng", fix.lng)
            put("acc", fix.acc)
            fix.spd?.let { put("spd", it) }
            fix.hdg?.let { put("hdg", it) }
            fix.alt?.let { put("alt", it) }
            fix.altAcc?.let { put("alt_acc", it) }
            put("src", fix.src)
        }
        helper.writableDatabase.insertOrThrow("fixes", null, values)
    }

    override fun oldest(limit: Int): List<StoredFix> {
        val out = ArrayList<StoredFix>()
        helper.readableDatabase.query(
            "fixes", null, null, null, null, null, "at_ms ASC, id ASC", limit.toString(),
        ).use { c ->
            while (c.moveToNext()) {
                fun optional(column: String): Double? =
                    c.getColumnIndexOrThrow(column).let { if (c.isNull(it)) null else c.getDouble(it) }
                out += StoredFix(
                    id = c.getLong(c.getColumnIndexOrThrow("id")),
                    fix = QueuedFix(
                        atMs = c.getLong(c.getColumnIndexOrThrow("at_ms")),
                        lat = c.getDouble(c.getColumnIndexOrThrow("lat")),
                        lng = c.getDouble(c.getColumnIndexOrThrow("lng")),
                        acc = c.getDouble(c.getColumnIndexOrThrow("acc")),
                        spd = optional("spd"),
                        hdg = optional("hdg"),
                        alt = optional("alt"),
                        altAcc = optional("alt_acc"),
                        src = c.getString(c.getColumnIndexOrThrow("src")),
                    ),
                )
            }
        }
        return out
    }

    override fun remove(ids: Collection<Long>) {
        if (ids.isEmpty()) return
        // A batch is at most 120 rows, far below SQLite's variable limit.
        helper.writableDatabase.delete(
            "fixes",
            "id IN (${ids.joinToString(",") { "?" }})",
            ids.map { it.toString() }.toTypedArray(),
        )
    }

    override fun count(): Int =
        helper.readableDatabase.rawQuery("SELECT COUNT(*) FROM fixes", null).use { if (it.moveToFirst()) it.getInt(0) else 0 }

    override fun removeBefore(cutoffMs: Long) {
        helper.writableDatabase.delete("fixes", "at_ms < ?", arrayOf(cutoffMs.toString()))
    }

    override fun trimTo(keep: Int) {
        helper.writableDatabase.execSQL(
            "DELETE FROM fixes WHERE id IN (SELECT id FROM fixes ORDER BY at_ms ASC, id ASC " +
                "LIMIT MAX(0, (SELECT COUNT(*) FROM fixes) - ?))",
            arrayOf<Any>(keep),
        )
    }

    override fun clear() {
        helper.writableDatabase.delete("fixes", null, null)
    }
}

private val WIRE = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)

/** An instant in the wire form: UTC with three fractional digits (`zWireInstant`). */
fun wireInstant(epochMs: Long): String = WIRE.format(Instant.ofEpochMilli(epochMs).truncatedTo(ChronoUnit.MILLIS))
