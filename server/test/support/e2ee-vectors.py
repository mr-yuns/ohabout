# e2ee.mjs 와 따로(파이썬 cryptography 로) 계산한 기대 값
import base64, json, unicodedata
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives import serialization as ser
L = 'ohabout/e2ee/v1'
b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b'=').decode()
def hkdf(ikm, salt, info): return HKDF(algorithm=hashes.SHA256(), length=32, salt=salt, info=info.encode()).derive(ikm)
def kdf(pw, salt_hex, n):
    salt = bytes.fromhex(salt_hex)
    master = Scrypt(salt=salt, length=32, n=n, r=8, p=1).derive(unicodedata.normalize('NFKC', pw).encode())
    return b64(hkdf(master, salt, L + '/login')), hkdf(master, salt, L + '/unlock')
pub = lambda priv: X25519PrivateKey.from_private_bytes(priv).public_key().public_bytes(ser.Encoding.Raw, ser.PublicFormat.Raw)
out = {}
salt = '000102030405060708090a0b0c0d0e0f'
login, unlock = kdf('correct horse battery staple', salt, 16384)
out['kdf'] = {'password': 'correct horse battery staple', 'salt': salt, 'N': 16384, 'loginKey': login, 'unlockKey': unlock.hex()}
login2, unlock2 = kdf('비밀번호는 열두 자 이상', 'ffeeddccbbaa99887766554433221100', 32768)
out['kdfKo'] = {'password': '비밀번호는 열두 자 이상', 'salt': 'ffeeddccbbaa99887766554433221100', 'N': 32768, 'loginKey': login2, 'unlockKey': unlock2.hex()}
alice = bytes.fromhex('77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a')
bob = bytes.fromhex('5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb')
out['pairs'] = {'alicePrivate': alice.hex(), 'alicePublic': b64(pub(alice)), 'bobPrivate': bob.hex(), 'bobPublic': b64(pub(bob))}
nonce = bytes(range(0x40, 0x4c))
locked = AESGCM(unlock).encrypt(nonce, alice, (L + '/private-key|' + b64(pub(alice))).encode())
out['lock'] = {'nonce': nonce.hex(), 'locked': 'v1.%s.%s' % (b64(nonce), b64(locked))}
key = bytes(range(0x20, 0x40))
shared = X25519PrivateKey.from_private_bytes(alice).exchange(X25519PublicKey.from_public_bytes(pub(bob)))
sk = hkdf(shared, pub(alice) + pub(bob), L + '/seal')
ctx = 'room:7:v2'
sealed = AESGCM(sk).encrypt(nonce, key, (L + '/seal|' + ctx).encode())
out['seal'] = {'key': key.hex(), 'context': ctx, 'nonce': nonce.hex(), 'sealed': 'v1.%s.%s.%s' % (b64(pub(alice)), b64(nonce), b64(sealed))}
space = bytes(range(0x80, 0xa0))
wctx = 'room:7:v2|space:3:v1'
wrapped = AESGCM(space).encrypt(nonce, key, (L + '/wrap|' + wctx).encode())
out['wrap'] = {'spaceKey': space.hex(), 'context': wctx, 'wrapped': 'v1.%s.%s' % (b64(nonce), b64(wrapped))}
text = '안녕하세요, ohabout! 판정 부탁드려요.'
aad = (L + '/content|room=7|kind=chat|key=2').encode()
ct = AESGCM(key).encrypt(nonce, text.encode(), aad)
out['text'] = {'text': text, 'about': {'roomId': 7, 'kind': 'chat', 'keyVersion': 2}, 'sealed': 'v1.%s.%s' % (b64(nonce), b64(ct))}
data = bytes(range(256))
aad2 = (L + '/content|room=7|kind=file|key=2').encode()
out['bytes'] = {'dataHex': data.hex(), 'about': {'roomId': 7, 'kind': 'file', 'keyVersion': 2}, 'blobHex': (nonce + AESGCM(key).encrypt(nonce, data, aad2)).hex()}
print(json.dumps(out, ensure_ascii=False, indent=2))
