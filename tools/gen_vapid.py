"""Generate a VAPID key pair for Web Push. Prints .env lines. Requires: pip install pywebpush"""
import base64
from cryptography.hazmat.primitives import serialization
from py_vapid import Vapid

v = Vapid()
v.generate_keys()
pub = v.public_key.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
priv = v.private_pem().decode().strip().replace("\n", "\\n")
print("CBM_VAPID_PUBLIC_KEY=" + base64.urlsafe_b64encode(pub).decode().rstrip("="))
print('CBM_VAPID_PRIVATE_KEY="' + priv + '"')
print("CBM_VAPID_SUBJECT=mailto:you@example.com")
