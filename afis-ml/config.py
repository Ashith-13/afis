"""
Configuration module for AFIS ML Service.
Enforces fail-fast validation for service tokens and runtime environment.
Spec: AFIS Phase 5B Production Security Correction.
"""

from typing import Literal
from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEV_FALLBACK_TOKEN = "afis_ml_default_dev_secret_token_at_least_32_chars"


class Settings(BaseSettings):
    """AFIS ML Service runtime settings with production fail-fast enforcement."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    HOST: str = Field(default="0.0.0.0", description="Service bind host")
    PORT: int = Field(default=8000, description="Service bind port")
    ENVIRONMENT: Literal["development", "production", "test"] = Field(
        default="development", description="Runtime environment"
    )
    LOG_LEVEL: str = Field(default="INFO", description="Logging severity level")
    BACKEND_URL: str = Field(
        default="http://localhost:5001", description="Node backend URL"
    )
    TIMEOUT_SECONDS: int = Field(
        default=30, description="Default solver / processing timeout"
    )

    # Shared security token for backend authentication
    ML_SERVICE_TOKEN: str = Field(
        default=DEV_FALLBACK_TOKEN,
        description="Shared secret token for X-Service-Token header authentication",
    )

    @model_validator(mode="after")
    def validate_production_security(self) -> "Settings":
        token = self.ML_SERVICE_TOKEN.strip() if self.ML_SERVICE_TOKEN else ""

        if self.ENVIRONMENT == "production":
            # 1. Never permit development fallback in production
            if token == DEV_FALLBACK_TOKEN or not token:
                raise ValueError(
                    "Production configuration error: ML_SERVICE_TOKEN must be explicitly set "
                    "in environment variables and cannot use the development fallback token."
                )
            # 2. Strict minimum length of 32 characters in production
            if len(token) < 32:
                raise ValueError(
                    "Production configuration error: ML_SERVICE_TOKEN must be at least 32 characters long."
                )
        else:
            # Development/test minimum length: 16 characters
            if not token or len(token) < 16:
                raise ValueError(
                    "ML_SERVICE_TOKEN must be at least 16 characters long."
                )

        return self


settings = Settings()
