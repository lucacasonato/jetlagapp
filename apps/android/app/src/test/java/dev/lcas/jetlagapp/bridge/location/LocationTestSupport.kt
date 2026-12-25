package dev.lcas.jetlagapp.bridge.location

/** A [FixStore] in memory, with the ordering rules of the SQLite one. */
class MemoryFixStore : FixStore {
    private var nextId = 1L
    private val rows = ArrayList<StoredFix>()

    override fun add(fix: QueuedFix) {
        rows += StoredFix(nextId++, fix)
    }

    override fun oldest(limit: Int): List<StoredFix> =
        rows.sortedWith(compareBy({ it.fix.atMs }, { it.id })).take(limit)

    override fun remove(ids: Collection<Long>) {
        rows.removeAll { it.id in ids }
    }

    override fun count(): Int = rows.size

    override fun removeBefore(cutoffMs: Long) {
        rows.removeAll { it.fix.atMs < cutoffMs }
    }

    override fun trimTo(keep: Int) {
        val drop = oldest(rows.size).take((rows.size - keep).coerceAtLeast(0)).map { it.id }
        rows.removeAll { it.id in drop }
    }

    override fun clear() = rows.clear()
}

class MemorySessionStore(private var record: SessionRecord? = null) : SessionStore {
    override fun load() = record

    override fun save(record: SessionRecord) {
        this.record = record
    }

    override fun clear() {
        record = null
    }

    override fun update(change: (SessionRecord) -> SessionRecord): SessionRecord? {
        val current = record ?: return null
        return change(current).also { record = it }
    }
}

fun fixAt(atMs: Long, lat: Double = 47.0, lng: Double = 8.0) = QueuedFix(atMs = atMs, lat = lat, lng = lng, acc = 5.0)

fun session(
    state: String = SessionRecord.RUNNING,
    url: String = "https://localhost:8443/v1/games/g1/locations",
) = SessionRecord(
    gameId = "g1",
    uploadUrl = url,
    uploadToken = "tok",
    profile = "active",
    until = "2026-12-24T18:00:00.000Z",
    state = state,
)
