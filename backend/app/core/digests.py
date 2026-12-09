"""Stable metadata identities, independent of schemas and engine compilation."""

import json
from hashlib import sha256


def digest(value):
    return sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":"), default=str).encode()
    ).hexdigest()
