package dev.lcas.jetlagapp.bridge

import dev.lcas.jetlagapp.bridge.media.MediaException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** 05 §13 N1: uploads and pack downloads only go to the API and the buckets. */
class NativeUrlPolicyTest {
    private val policy = NativeUrlPolicy.of("api.example.com", "media.example.com,maps.example.com:8443")

    @Test
    fun allowsTheConfiguredOrigins() {
        assertTrue(policy.allows("https://api.example.com/v1/media"))
        assertTrue(policy.allows("https://media.example.com/bucket/key?X-Amz-Signature=abc&partNumber=2"))
        assertTrue(policy.allows("https://maps.example.com:8443/maps/pm/v1/file.pmtiles"))
        // Host names are case insensitive, and 443 is the default port.
        assertTrue(policy.allows("HTTPS://Media.Example.COM:443/key"))
    }

    @Test
    fun refusesOtherHosts() {
        assertFalse(policy.allows("https://evil.com/key"))
        assertFalse(policy.allows("https://example.com/key"))
        assertFalse(policy.allows("https://other.example.com/key"))
    }

    @Test
    fun refusesOtherSchemes() {
        assertFalse(policy.allows("http://media.example.com/key"))
        assertFalse(policy.allows("ftp://media.example.com/key"))
        assertFalse(policy.allows("file:///etc/passwd"))
        assertFalse(policy.allows("content://media.example.com/key"))
        assertFalse(policy.allows("//media.example.com/key"))
        assertFalse(policy.allows("media.example.com/key"))
        assertFalse(policy.allows(""))
    }

    @Test
    fun refusesOtherPorts() {
        assertFalse(policy.allows("https://media.example.com:8443/key"))
        assertFalse(policy.allows("https://media.example.com:444/key"))
        assertFalse(policy.allows("https://maps.example.com/key"))
        assertFalse(policy.allows("https://maps.example.com:443/key"))
    }

    @Test
    fun refusesLookalikeHosts() {
        assertFalse(policy.allows("https://api.example.com.evil.com/key"))
        assertFalse(policy.allows("https://evil-api.example.com/key"))
        assertFalse(policy.allows("https://xapi.example.com/key"))
        assertFalse(policy.allows("https://media.example.com.evil.com:8443/key"))
        assertFalse(policy.allows("https://api.example.com./key"))
        assertFalse(policy.allows("https://api%2eexample.com/key"))
        assertFalse(policy.allows("https://api.example.com%2eevil.com/key"))
        // Cyrillic "а" in place of the Latin one.
        assertFalse(policy.allows("https://аpi.example.com/key"))
    }

    @Test
    fun refusesUserInfoTricks() {
        assertFalse(policy.allows("https://api.example.com@evil.com/key"))
        assertFalse(policy.allows("https://api.example.com:443@evil.com/key"))
        assertFalse(policy.allows("https://user@api.example.com/key"))
        assertFalse(policy.allows("https://user:pass@api.example.com/key"))
        assertFalse(policy.allows("https://evil.com#@api.example.com/key"))
        assertFalse(policy.allows("https://evil.com?@api.example.com/key"))
        assertFalse(policy.allows("https://evil.com\\@api.example.com/key"))
        assertFalse(policy.allows("https://api.example.com\\.evil.com/key"))
    }

    @Test
    fun refusesUrlsWithWhitespaceAndControlCharacters() {
        assertFalse(policy.allows(" https://api.example.com/key"))
        assertFalse(policy.allows("https://api.example.com/key "))
        assertFalse(policy.allows("https://api.example.com/\nkey"))
        assertFalse(policy.allows("https://evil.com\t.api.example.com/key"))
    }

    @Test
    fun anEmptyOrBrokenConfigurationAllowsNothing() {
        assertFalse(NativeUrlPolicy.of(null, null).allows("https://api.example.com/key"))
        // An unresolved build setting is not a host.
        val broken = NativeUrlPolicy.of("\${jetlagApiHost}", "\${jetlagBucketHosts}, ,*,*.example.com,a:b:c,x:0,y:99999")
        assertFalse(broken.allows("https://evil.com/key"))
        assertFalse(broken.allows("https://x.example.com/key"))
        assertFalse(broken.allows("https://example.com/key"))
    }

    @Test
    fun localStackHostsOfADebugBuild() {
        val debug = NativeUrlPolicy.of("localhost:8443", "localhost:9443")
        assertTrue(debug.allows("https://localhost:9443/bucket/key?X-Amz-Signature=abc"))
        assertTrue(debug.allows("https://localhost:8443/v1/health"))
        assertFalse(debug.allows("http://localhost:9443/key"))
        assertFalse(debug.allows("https://localhost:9444/key"))
        assertFalse(debug.allows("https://localhost/key"))
        assertFalse(debug.allows("https://127.0.0.1:9443/key"))
    }

    @Test
    fun theBuildConfigurationHasHosts() {
        val built = NativeUrlPolicy.main
        assertFalse(built.allows("https://evil.com/key"))
        assertFalse(built.allows("http://localhost:9443/key"))
        val first = dev.lcas.jetlagapp.BuildConfig.JETLAG_BUCKET_HOSTS.split(",").first()
        assertTrue(built.allows("https://$first/key"))
    }

    @Test
    fun connectionsNeverFollowRedirects() {
        // Opening a connection does not connect.
        val http = policy.open("https://media.example.com/key")
        assertFalse(http.instanceFollowRedirects)
        assertThrows(MediaException::class.java) { policy.open("https://media.example.com.evil.com/key") }
    }

    // Plans and manifests, as `media.upload` and `packs.download` take them.

    private fun plan(upload: MultipartPlanUpload, thumb: String? = null) =
        MultipartPlan(mediaId = "m1", thumb = thumb?.let { MultipartPlanThumb(url = it) }, upload = upload)

    private fun multipart(vararg urls: String) = MultipartPlanUpload.Multipart(
        MultipartPlanUploadMultipart(
            uploadId = "u",
            partSize = 5,
            parts = urls.mapIndexed { i, url -> MultipartPlanUploadMultipartPartsItem(n = (i + 1).toLong(), url = url) },
            expiresAt = "2030-01-01T00:00:00Z",
        ),
    )

    private fun single(url: String) = MultipartPlanUpload.Single(MultipartPlanUploadSingle(url = url))

    @Test
    fun acceptsAPlanWithAllowedUrls() {
        policy.validate(plan(single("https://media.example.com/s"), thumb = "https://media.example.com/t"))
        policy.validate(plan(multipart("https://media.example.com/p1", "https://media.example.com/p2")))
    }

    @Test
    fun refusesAPlanWithOneBadUrl() {
        val e = assertThrows(MediaException::class.java) { policy.validate(plan(single("https://evil.com/s"))) }
        assertEquals("failed", e.code)
        assertEquals("url not allowed", e.message)
        assertThrows(MediaException::class.java) {
            policy.validate(plan(single("https://media.example.com/s"), thumb = "http://media.example.com/t"))
        }
        assertThrows(MediaException::class.java) {
            policy.validate(plan(multipart("https://media.example.com/p1", "https://media.example.com.evil.com/p2")))
        }
    }

    private fun manifest(vararg urls: String) = PackManifest(
        mapVersionId = "v1",
        files = urls.mapIndexed { i, url ->
            PackManifestFilesItem(path = "maps/pm/v1/f$i.pmtiles", url = url, sha256 = "00", bytes = 1)
        },
        expiresAt = "2030-01-01T00:00:00Z",
    )

    @Test
    fun packManifests() {
        policy.validate(manifest("https://maps.example.com:8443/a", "https://media.example.com/b"))
        assertThrows(MediaException::class.java) { policy.validate(manifest("https://maps.example.com:8443/a", "https://evil.com/b")) }
        assertThrows(MediaException::class.java) { policy.validate(manifest("http://maps.example.com:8443/a")) }
        assertThrows(MediaException::class.java) { policy.validate(manifest("https://api.example.com@evil.com/a")) }
    }
}
