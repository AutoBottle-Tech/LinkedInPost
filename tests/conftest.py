import os
import sys
import types

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)


def _stub(name, **attrs):
    mod = types.ModuleType(name)
    for k, v in attrs.items():
        setattr(mod, k, v)
    sys.modules[name] = mod
    return mod


# Google client libraries are not needed for unit tests; stub them when not installed.
try:
    import google.cloud.storage  # noqa: F401
    import google.oauth2.service_account  # noqa: F401
    import googleapiclient.discovery  # noqa: F401
except Exception:
    _stub('google')
    _stub('google.cloud', storage=_stub('google.cloud.storage', Client=object))
    _stub('google.oauth2')
    _stub('google.oauth2.service_account', Credentials=object)
    _stub('googleapiclient')
    _stub('googleapiclient.discovery', build=lambda *a, **k: None)
    sys.modules['google'].cloud = sys.modules['google.cloud']
    sys.modules['google'].oauth2 = sys.modules['google.oauth2']
