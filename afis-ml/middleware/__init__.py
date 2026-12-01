"""Middleware package for AFIS ML Service."""
from .auth import verify_service_token

__all__ = ["verify_service_token"]
