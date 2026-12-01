"""
Authentication and Authorization middleware for AFIS ML Service.
Validates service-to-service communication via X-Service-Token header using constant-time comparison.
"""

import secrets
from fastapi import Header, HTTPException, status
from config import settings


async def verify_service_token(
    x_service_token: str = Header(
        ...,
        alias="X-Service-Token",
        description="Shared secret service token required for ML operations",
    )
) -> str:
    """
    Verify that incoming request contains the valid shared service token.
    Uses constant-time comparison to prevent timing attacks.
    """
    if not x_service_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing required X-Service-Token header",
        )

    # Constant-time comparison
    if not secrets.compare_digest(x_service_token.strip(), settings.ML_SERVICE_TOKEN.strip()):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Unauthorized: Invalid X-Service-Token provided",
        )

    return x_service_token
