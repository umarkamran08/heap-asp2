"""PUT a file to an S3 presigned-style URL with AWS SigV4 (stdlib only).
Usage: python loom_put.py <recipe.json> <file>
recipe.json = the data object returned by createLoomObjectUpload (putUrl, putHeaders, awsSigV4).
Refuses a file without an `ok` review (gate.py).
Prints only the HTTP status (and error body on failure); never prints credentials."""
import datetime, hashlib, hmac, json, os, re, sys, urllib.parse, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gate import why_blocked

blocked = why_blocked(sys.argv[2])
if blocked:
    print("NOT UPLOADED:", blocked)
    sys.exit(3)

recipe = json.load(open(sys.argv[1], encoding="utf-8"))
recipe = recipe.get("data", recipe)
body = open(sys.argv[2], "rb").read()
# Our own processing note (the mp4 comment, `qa-speed=...`) is blanked in what is sent; the file on disk keeps it,
# because the tools and the review hash read it. Same length, so the announced size and the video data stay right.
body = re.sub(rb"qa-speed=[ -~]*", lambda m: b" " * len(m.group(0)), body)
cred = recipe["awsSigV4"]
url = urllib.parse.urlsplit(recipe["putUrl"])
region, service = cred["region"], cred.get("service", "s3")
now = datetime.datetime.now(datetime.timezone.utc)
amzdate, datestamp = now.strftime("%Y%m%dT%H%M%SZ"), now.strftime("%Y%m%d")
payload_hash = hashlib.sha256(body).hexdigest()
headers = {k.lower(): v for k, v in recipe.get("putHeaders", {}).items()}
headers.update({
    "host": url.netloc,
    "x-amz-date": amzdate,
    "x-amz-content-sha256": payload_hash,
    "x-amz-security-token": cred["sessionToken"],
})
signed = sorted(headers)
canonical_headers = "".join(f"{k}:{headers[k].strip()}\n" for k in signed)
signed_headers = ";".join(signed)
path = urllib.parse.quote(url.path, safe="/-_.~")
canonical_request = "\n".join(["PUT", path, url.query, canonical_headers, signed_headers, payload_hash])
scope = f"{datestamp}/{region}/{service}/aws4_request"
to_sign = "\n".join(["AWS4-HMAC-SHA256", amzdate, scope, hashlib.sha256(canonical_request.encode()).hexdigest()])

def h(key, msg):
    return hmac.new(key, msg.encode(), hashlib.sha256).digest()

k = h(h(h(h(("AWS4" + cred["secretAccessKey"]).encode(), datestamp), region), service), "aws4_request")
sig = hmac.new(k, to_sign.encode(), hashlib.sha256).hexdigest()
headers["authorization"] = (f"AWS4-HMAC-SHA256 Credential={cred['accessKeyId']}/{scope}, "
                            f"SignedHeaders={signed_headers}, Signature={sig}")
req = urllib.request.Request(recipe["putUrl"], data=body, method="PUT",
                             headers={k: v for k, v in headers.items() if k != "host"})
try:
    with urllib.request.urlopen(req, timeout=600) as r:
        print(r.status)
except urllib.error.HTTPError as e:
    print(e.code, e.read()[:400].decode("utf-8", "replace"))
    sys.exit(1)
