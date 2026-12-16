# Online Code Judge Platform

A containerized Online Code Judge Platform built with FastAPI, SQLite, Redis, Docker sandboxing, Mailpit, and AI-assisted evaluation.

## Architecture Overview

- **Web Service (`web`)**: FastAPI + Jinja2 server handling authentication, role-based access control (`student`, `teacher`, `admin`), problem authoring, reference solution verification, test management, CSV export, and submission views.
- **Message Queue (`redis`)**: Lightweight Redis list queue decoupling HTTP submission requests from background code execution.
- **Judge Worker (`worker`)**: Background worker popping queued submissions, running each test case inside an isolated Docker runner container, invoking the AI evaluator, and computing weighted final scores.
- **Sandbox Runner (`judge-runner:latest`)**: Minimal Alpine Linux image containing Python 3, C++ (`g++`), and Node.js, executed as non-root `sandbox` user with `--network none`, read-only root filesystem, memory cap, PIDs limit, CPU limit, and strict timeouts.
- **Mail Catcher (`mailpit`)**: Local SMTP server and web inbox (`http://localhost:8025`) for registration verification and password reset emails.

## Quick Start

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env