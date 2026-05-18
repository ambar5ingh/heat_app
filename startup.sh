#!/bin/bash
# Azure App Service startup script
# Gunicorn with 1 worker + multiple threads, since data is cached in-memory across requests
gunicorn --bind=0.0.0.0:8000 --workers=1 --threads=8 --timeout=120 app:app
