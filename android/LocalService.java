package io.github.silentcaty.countdown;

import android.util.Base64;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.URI;
import java.security.KeyStore;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import javax.net.ssl.X509TrustManager;
import okhttp3.CertificatePinner;
import okhttp3.OkHttpClient;
import org.json.JSONObject;

final class LocalService {
    private static final int PORT = 46435;
    private static InetAddress address(String url) throws Exception {
        URI root = new URI(url);
        String ip = root.getHost();
        if (ip == null || !ip.matches("[0-9.]{7,15}") || !url.equals("https://" + ip + ":" + PORT + "/"))
            throw new IOException("地址无效");
        InetAddress address = InetAddress.getByName(ip);
        if (!ip.equals(address.getHostAddress()) || !address.isSiteLocalAddress())
            throw new IOException("请选择同一局域网内的电脑");
        return address;
    }
    // Discovery refuses the handshake. No HTTP, password or session data is sent here.
    // The user compares the fingerprint on the two screens before enrollment.
    private static final class Discovery implements X509TrustManager {
        X509Certificate peer;
        @Override public void checkServerTrusted(X509Certificate[] chain, String auth) throws CertificateException {
            if (chain != null && chain.length == 1) peer = chain[0];
            throw new CertificateException("Discovery only");
        }
        @Override public void checkClientTrusted(X509Certificate[] chain, String auth) throws CertificateException {
            throw new CertificateException("No client certificates");
        }
        @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
    }
    static JSONObject probe(JSONObject args) throws Exception {
        if (!args.getString("op").equals("probe")) throw new IOException("手机仅支持加入局域网");
        InetAddress host = address(args.getString("url"));
        Discovery discovery = new Discovery();
        SSLContext context = SSLContext.getInstance("TLS");
        context.init(null, new TrustManager[]{discovery}, null);
        try (SSLSocket socket = (SSLSocket) context.getSocketFactory().createSocket()) {
            socket.setSoTimeout(5000);
            socket.connect(new InetSocketAddress(host, PORT), 5000);
            try { socket.startHandshake(); } catch (SSLException expected) { /* untrusted certificate */ }
        }
        X509Certificate peer = discovery.peer;
        if (peer == null || peer.getEncoded().length > 4096 || peer.getBasicConstraints() != -1 ||
                !"CN=Countdown Local".equals(peer.getSubjectX500Principal().getName()))
            throw new CertificateException("意外的局域网证书");
        peer.checkValidity();
        peer.verify(peer.getPublicKey());
        return new JSONObject().put("cert", Base64.encodeToString(peer.getEncoded(), Base64.NO_WRAP));
    }

    private String previous = "", previousUrl = "";
    private OkHttpClient pinned;
    synchronized OkHttpClient client(OkHttpClient base, String url, String cert) throws Exception {
        if (pinned != null && cert.equals(previous) && url.equals(previousUrl)) return pinned;
        String ip = address(url).getHostAddress();
        byte[] raw = Base64.decode(cert, Base64.NO_WRAP);
        if (raw.length > 4096) throw new CertificateException("证书无效");
        X509Certificate leaf = (X509Certificate) CertificateFactory.getInstance("X.509")
            .generateCertificate(new ByteArrayInputStream(raw));
        leaf.checkValidity();
        leaf.verify(leaf.getPublicKey());
        if (leaf.getBasicConstraints() != -1) throw new CertificateException("需要设备证书");
        KeyStore roots = KeyStore.getInstance(KeyStore.getDefaultType());
        roots.load(null, null);
        roots.setCertificateEntry("countdown-local", leaf);
        TrustManagerFactory tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
        tmf.init(roots);
        X509TrustManager trusted = (X509TrustManager)tmf.getTrustManagers()[0];
        SSLContext tls = SSLContext.getInstance("TLS");
        tls.init(null, new TrustManager[]{trusted}, null);
        CertificatePinner pin = new CertificatePinner.Builder().add(ip, CertificatePinner.pin(leaf)).build();
        // Preserve OkHttp's hostname checks and disable redirects, just like the public client.
        pinned = base.newBuilder().proxy(Proxy.NO_PROXY).sslSocketFactory(tls.getSocketFactory(),trusted)
            .certificatePinner(pin).build();
        previous = cert;
        previousUrl = url;
        return pinned;
    }
}
