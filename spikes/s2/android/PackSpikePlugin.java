// SPIKE S2 (throwaway). Android side of the offline-pack test: Capacitor
// plugin `PackSpike` with `download`, `status` and `remove`. Same layout and
// rules as the iOS plugin: 8 MiB Range chunks, sha256 per chunk, whole-file
// sha256 at the end, `<id>.part` directory swapped to `<id>` when complete.
package dev.lcas.jetlagapp;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(name = "PackSpike")
public class PackSpikePlugin extends Plugin {

    private static final Pattern SAFE = Pattern.compile("^[A-Za-z0-9_.-]{1,160}$");
    private long lastNotify = 0;

    static boolean valid(String s) {
        return SAFE.matcher(s).matches() && !s.equals(".") && !s.equals("..");
    }

    static File root(android.content.Context c) {
        File d = new File(c.getFilesDir(), "packs");
        d.mkdirs();
        return d;
    }

    static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format("%02x", x));
        return s.toString();
    }

    static String sha256(byte[] data, int len) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        md.update(data, 0, len);
        return hex(md.digest());
    }

    static String sha256File(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        byte[] buf = new byte[1 << 20];
        try (InputStream in = new FileInputStream(f)) {
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        return hex(md.digest());
    }

    @PluginMethod
    public void status(PluginCall call) {
        String id = call.getString("mapVersionId");
        if (id == null || !valid(id)) {
            call.reject("bad id");
            return;
        }
        File root = root(getContext());
        JSObject r = new JSObject();
        if (new File(new File(root, id), "complete.json").exists()) r.put("state", "complete");
        else r.put("state", new File(root, id + ".part").exists() ? "partial" : "none");
        call.resolve(r);
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String id = call.getString("mapVersionId");
        if (id == null || !valid(id)) {
            call.reject("bad id");
            return;
        }
        File root = root(getContext());
        deleteTree(new File(root, id));
        deleteTree(new File(root, id + ".part"));
        call.resolve();
    }

    static void deleteTree(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteTree(k);
        f.delete();
    }

    @PluginMethod
    public void download(PluginCall call) {
        final String base = call.getString("baseUrl");
        final String manifest = call.getString("manifest");
        final int stopAfter = call.getInt("stopAfterChunks", 0);
        if (base == null || manifest == null) {
            call.reject("bad arguments");
            return;
        }
        call.setKeepAlive(false);
        new Thread(() -> {
            try {
                call.resolve(run(base, new JSONObject(manifest), stopAfter));
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()));
            }
        }, "pack-download").start();
    }

    private JSObject run(String base, JSONObject pack, int stopAfter) throws Exception {
        long t0 = System.nanoTime();
        String id = pack.getString("mapVersionId");
        if (!valid(id)) throw new Exception("bad manifest");
        long total = pack.getJSONObject("sizes").getLong("totalBytes");
        File root = root(getContext());
        File fin = new File(root, id);
        JSObject out = new JSObject();
        if (new File(fin, "complete.json").exists()) {
            out.put("ms", 0).put("fetchedBytes", 0).put("resumedFromBytes", total).put("verifyMs", 0);
            return out;
        }
        File part = new File(root, id + ".part");
        part.mkdirs();
        long done = 0, resumed = 0, fetched = 0, verifyNs = 0;
        int chunksThisRun = 0;
        JSONArray files = pack.getJSONArray("files");
        byte[] buf = new byte[8 * 1024 * 1024];
        for (int fi = 0; fi < files.length(); fi++) {
            JSONObject f = files.getJSONObject(fi);
            String path = f.getString("path");
            String name = path.substring(path.lastIndexOf('/') + 1);
            if (!valid(name)) throw new Exception("bad file name");
            long bytes = f.getLong("bytes");
            File finalFile = new File(part, name);
            if (finalFile.exists()) {
                done += bytes;
                resumed += bytes;
                continue;
            }
            File partFile = new File(part, name + ".part");
            File stateFile = new File(part, name + ".state");
            JSONObject chunk = f.optJSONObject("chunk");
            long chunkBytes = chunk != null ? chunk.getLong("bytes") : Math.max(bytes, 1);
            JSONArray hashes = chunk != null ? chunk.getJSONArray("sha256") : null;
            int count = hashes != null ? hashes.length() : 1;
            int verified = 0;
            if (stateFile.exists()) {
                try (InputStream in = new FileInputStream(stateFile)) {
                    verified = Math.min(Integer.parseInt(new String(in.readAllBytes()).trim()), count);
                } catch (Exception ignored) {}
            }
            long prefix = Math.min(verified * chunkBytes, bytes);
            done += prefix;
            resumed += prefix;
            try (RandomAccessFile raf = new RandomAccessFile(partFile, "rw")) {
                raf.setLength(prefix); // drop a chunk that was in flight
                for (int i = verified; i < count; i++) {
                    long start = i * chunkBytes;
                    long end = Math.min(start + chunkBytes, bytes) - 1;
                    int len = (int) (end - start + 1);
                    HttpURLConnection c = (HttpURLConnection) new URL(base + "/" + path).openConnection();
                    c.setRequestProperty("Range", "bytes=" + start + "-" + end);
                    int code = c.getResponseCode();
                    if (code != 206 && !(code == 200 && count == 1)) {
                        throw new Exception(name + " chunk " + i + ": HTTP " + code);
                    }
                    int got = 0;
                    try (InputStream in = c.getInputStream()) {
                        while (got < len) {
                            int n = in.read(buf, got, len - got);
                            if (n < 0) break;
                            got += n;
                        }
                    } finally {
                        c.disconnect();
                    }
                    if (got != len) throw new Exception(name + " chunk " + i + ": short body");
                    long v0 = System.nanoTime();
                    String want = hashes != null ? hashes.getString(i) : f.getString("sha256");
                    if (!sha256(buf, len).equals(want)) {
                        throw new Exception(name + " chunk " + i + ": sha256 mismatch");
                    }
                    verifyNs += System.nanoTime() - v0;
                    raf.seek(start);
                    raf.write(buf, 0, len);
                    raf.getFD().sync();
                    try (FileOutputStream st = new FileOutputStream(stateFile)) {
                        st.write(Integer.toString(i + 1).getBytes());
                    }
                    done += len;
                    fetched += len;
                    chunksThisRun++;
                    long now = System.currentTimeMillis();
                    if (now - lastNotify > 250) {
                        lastNotify = now;
                        JSObject p = new JSObject();
                        p.put("bytesDone", done).put("bytesTotal", total).put("file", name);
                        notifyListeners("progress", p);
                    }
                    if (stopAfter > 0 && chunksThisRun >= stopAfter) throw new Exception("interrupted");
                }
            }
            long v0 = System.nanoTime();
            if (!sha256File(partFile).equals(f.getString("sha256"))) {
                throw new Exception(name + ": file sha256 mismatch");
            }
            verifyNs += System.nanoTime() - v0;
            if (!partFile.renameTo(finalFile)) throw new Exception("rename failed");
            stateFile.delete();
        }
        try (FileOutputStream o = new FileOutputStream(new File(part, "complete.json"))) {
            o.write("{}".getBytes());
        }
        deleteTree(fin);
        if (!part.renameTo(fin)) throw new Exception("swap failed"); // the atomic swap
        out.put("ms", (System.nanoTime() - t0) / 1_000_000)
            .put("fetchedBytes", fetched)
            .put("resumedFromBytes", resumed)
            .put("verifyMs", verifyNs / 1_000_000);
        return out;
    }
}
