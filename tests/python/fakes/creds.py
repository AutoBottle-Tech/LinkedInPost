"""Throw-away service-account key material for the fake Google token endpoint."""
from __future__ import annotations

import functools
import json

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa


@functools.lru_cache(maxsize=1)
def _pem() -> str:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    return key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    ).decode()


def service_account_json(token_uri: str) -> str:
    return json.dumps({
        'type': 'service_account',
        'project_id': 'fake-project',
        'private_key_id': 'fake-key-id',
        'private_key': _pem(),
        'client_email': 'bot@fake-project.iam.gserviceaccount.com',
        'client_id': '1234567890',
        'token_uri': token_uri,
    })
