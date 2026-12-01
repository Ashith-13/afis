import os
from dotenv import load_dotenv

load_dotenv()

variables = [
    "RAPIDAPI_KEY",
    "RAPIDAPI_HOST",
    "ORS_API_KEY",
    "DATA_GOV_IN_API_KEY",
    "DATA_GOV_IN_BASE_URL",
    "DATA_GOV_FREIGHT_RESOURCE",
]

for variable in variables:
    value = os.getenv(variable)

    if value:
        print(f"✅ {variable}: LOADED")
    else:
        print(f"❌ {variable}: MISSING")
        