"""
Pytest configuration and shared fixtures for AFIS ML Service tests.
"""

import os
import sys
import pytest
from fastapi.testclient import TestClient

# Ensure afis-ml directory is in sys.path
TEST_DIR = os.path.dirname(os.path.abspath(__file__))
APP_DIR = os.path.dirname(TEST_DIR)
if APP_DIR not in sys.path:
    sys.path.insert(0, APP_DIR)

# Set test environment variables before importing app
os.environ["ENVIRONMENT"] = "test"
os.environ["ML_SERVICE_TOKEN"] = "test_secret_token_at_least_32_characters_long_afis"
os.environ["LOG_LEVEL"] = "WARNING"

from main import app
from config import settings


@pytest.fixture(scope="session")
def client() -> TestClient:
    """Synchronous test client fixture."""
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def valid_auth_headers() -> dict:
    """Headers containing valid X-Service-Token."""
    return {"X-Service-Token": settings.ML_SERVICE_TOKEN}


@pytest.fixture
def invalid_auth_headers() -> dict:
    """Headers containing invalid service token."""
    return {"X-Service-Token": "invalid_wrong_unauthorized_token"}
