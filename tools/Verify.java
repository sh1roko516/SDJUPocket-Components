import java.io.*;
import java.nio.file.*;
import java.security.*;
import java.security.spec.X509EncodedKeySpec;
import java.util.*;
import static java.nio.charset.StandardCharsets.UTF_8;

/** Receives only public verification inputs. Payload parsing and metadata checks live in release.py. */
class Verify {
    public static void main(String[] args) throws Exception {
        var lines = new BufferedReader(new InputStreamReader(System.in, UTF_8));
        var decoder = Base64.getDecoder();
        var spki = decoder.decode(lines.readLine());
        var fingerprint = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(spki));
        if (!fingerprint.equals(args[0])) throw new SignatureException("Unexpected publisher");
        var key = KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(spki));
        for (int i = 1; i < args.length; i++) {
            String kind = i == 1 ? "catalog" : "plugin";
            var verifier = Signature.getInstance("SHA256withECDSA");
            verifier.initVerify(key);
            verifier.update(("SDJUPocket " + kind + " v1\n").getBytes(UTF_8));
            verifier.update(Files.readAllBytes(Path.of(args[i])));
            if (!verifier.verify(decoder.decode(lines.readLine()))) {
                throw new SignatureException("Invalid " + kind + " signature");
            }
        }
    }
}
