from __future__ import annotations

import pytest


@pytest.fixture(autouse=True)
def _clear_live_env_api_key(monkeypatch: pytest.MonkeyPatch) -> None:
    """Isolate tests from any production PDF2EPUB_API_KEY present in services/pdf2epub/.env."""
    monkeypatch.setenv("PDF2EPUB_API_KEY", "")
