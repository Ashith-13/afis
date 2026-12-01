"""
Deterministic tests for AFIS ML Service configuration security safeguards.
Spec: AFIS Phase 5B Production Security Correction.
"""

import pytest
from pydantic import ValidationError
from config import Settings, DEV_FALLBACK_TOKEN


def test_production_rejects_default_fallback_token():
    """Production mode must never permit the development fallback token."""
    with pytest.raises(ValidationError) as exc_info:
        Settings(
            ENVIRONMENT="production",
            ML_SERVICE_TOKEN=DEV_FALLBACK_TOKEN,
        )
    assert "cannot use the development fallback token" in str(exc_info.value)


def test_production_rejects_empty_token():
    """Production mode must reject empty token."""
    with pytest.raises(ValidationError) as exc_info:
        Settings(
            ENVIRONMENT="production",
            ML_SERVICE_TOKEN="",
        )
    assert "ML_SERVICE_TOKEN must be explicitly set" in str(exc_info.value)


def test_production_rejects_short_token():
    """Production mode must reject tokens with length < 32 characters."""
    with pytest.raises(ValidationError) as exc_info:
        Settings(
            ENVIRONMENT="production",
            ML_SERVICE_TOKEN="token_with_only_24_chars_len",  # 28 chars
        )
    assert "at least 32 characters long" in str(exc_info.value)


def test_production_accepts_secure_token():
    """Production mode accepts explicitly configured tokens >= 32 characters."""
    secure_token = "a" * 32
    settings_obj = Settings(
        ENVIRONMENT="production",
        ML_SERVICE_TOKEN=secure_token,
    )
    assert settings_obj.ML_SERVICE_TOKEN == secure_token
    assert settings_obj.ENVIRONMENT == "production"


def test_development_accepts_fallback_token():
    """Development mode allows default fallback token for developer onboarding."""
    settings_obj = Settings(
        ENVIRONMENT="development",
        ML_SERVICE_TOKEN=DEV_FALLBACK_TOKEN,
    )
    assert settings_obj.ML_SERVICE_TOKEN == DEV_FALLBACK_TOKEN


def test_development_rejects_weak_token():
    """Development mode rejects tokens < 16 characters."""
    with pytest.raises(ValidationError) as exc_info:
        Settings(
            ENVIRONMENT="development",
            ML_SERVICE_TOKEN="short_token_10c",
        )
    assert "at least 16 characters long" in str(exc_info.value)
