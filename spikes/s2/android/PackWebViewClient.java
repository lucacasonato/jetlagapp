// SPIKE S2 (throwaway). Serves https://localhost/_packs/<id>/<file> from the
// pack directory with HTTP Range through shouldInterceptRequest; every other
// request goes to Capacitor's own handling.
package dev.lcas.jetlagapp;

import android.content.Context;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

public class PackWebViewClient extends BridgeWebViewClient {

    private final Context context;

    public PackWebViewClient(Bridge bridge) {
        super(bridge);
        this.context = bridge.getContext();
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        String path = request.getUrl().getPath();
        if (path == null || !path.startsWith("/_packs/")) {
            return super.shouldInterceptRequest(view, request);
        }
        String[] parts = path.substring(1).split("/");
        if (parts.length != 3 || !PackSpikePlugin.valid(parts[1]) || !PackSpikePlugin.valid(parts[2])) {
            return error(404, "Not Found", null);
        }
        File file = new File(new File(PackSpikePlugin.root(context), parts[1]), parts[2]);
        if (!file.isFile()) return error(404, "Not Found", null);
        long size = file.length();
        Map<String, String> h = new HashMap<>();
        h.put("Accept-Ranges", "bytes");
        h.put("Cache-Control", "no-store");
        h.put("Access-Control-Allow-Origin", "*");
        long start = 0;
        long end = size - 1;
        int status = 200;
        String reason = "OK";
        // WebView keeps the case the page used: pmtiles sends "range".
        String range = null;
        for (Map.Entry<String, String> e : request.getRequestHeaders().entrySet()) {
            if (e.getKey().equalsIgnoreCase("Range")) range = e.getValue();
        }
        if (range != null) {
            long[] r = parseRange(range, size);
            if (r == null) {
                h.put("Content-Range", "bytes */" + size);
                return error(416, "Range Not Satisfiable", h);
            }
            start = r[0];
            end = r[1];
            status = 206;
            reason = "Partial Content";
            h.put("Content-Range", "bytes " + start + "-" + end + "/" + size);
        }
        // WebView applies the request's Range start itself: it skips `start` bytes
        // of whatever stream it gets (and takes Content-Length from available()
        // after the skip). So the stream begins at byte 0 and ends after the
        // last byte of the range; a stream that begins at `start` is skipped
        // twice and the fetch fails. Found in this spike.
        long length = end + 1;
        if ("HEAD".equals(request.getMethod())) {
            return new WebResourceResponse("application/octet-stream", null, status, reason, h, new java.io.ByteArrayInputStream(new byte[0]));
        }
        try {
            return new WebResourceResponse("application/octet-stream", null, status, reason, h, new Bounded(file, 0, length));
        } catch (IOException e) {
            return error(404, "Not Found", null);
        }
    }

    private static WebResourceResponse error(int code, String reason, Map<String, String> h) {
        return new WebResourceResponse("text/plain", null, code, reason, h == null ? new HashMap<>() : h, new java.io.ByteArrayInputStream(new byte[0]));
    }

    /** Single range: a-b, a- and -n. Null when unsatisfiable. */
    static long[] parseRange(String header, long size) {
        if (!header.startsWith("bytes=") || size <= 0 || header.contains(",")) return null;
        String spec = header.substring(6);
        int dash = spec.indexOf('-');
        if (dash < 0) return null;
        String a = spec.substring(0, dash);
        String b = spec.substring(dash + 1);
        try {
            if (a.isEmpty()) {
                long n = Long.parseLong(b);
                if (n <= 0) return null;
                return new long[] { Math.max(0, size - n), size - 1 };
            }
            long s = Long.parseLong(a);
            if (s >= size) return null;
            if (b.isEmpty()) return new long[] { s, size - 1 };
            long e = Long.parseLong(b);
            if (e < s) return null;
            return new long[] { s, Math.min(e, size - 1) };
        } catch (NumberFormatException ex) {
            return null;
        }
    }

    /** `length` bytes of a file from `start`. */
    private static final class Bounded extends InputStream {

        private final FileInputStream in;
        private long left;

        Bounded(File f, long start, long length) throws IOException {
            in = new FileInputStream(f);
            in.getChannel().position(start);
            left = length;
        }

        @Override
        public int read() throws IOException {
            if (left <= 0) return -1;
            int b = in.read();
            if (b >= 0) left--;
            return b;
        }

        @Override
        public int read(byte[] buf, int off, int len) throws IOException {
            if (left <= 0) return -1;
            int n = in.read(buf, off, (int) Math.min(len, left));
            if (n > 0) left -= n;
            return n;
        }

        @Override
        public long skip(long n) throws IOException {
            long k = Math.min(Math.max(n, 0), left);
            long done = in.skip(k);
            left -= done;
            return done;
        }

        // WebView sizes the response from available(); the default says 0.
        @Override
        public int available() {
            return (int) Math.min(left, Integer.MAX_VALUE);
        }

        @Override
        public void close() throws IOException {
            in.close();
        }
    }
}
