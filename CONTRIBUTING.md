# Contributing to TableSense

Thank you for your interest in contributing to TableSense.

TableSense welcomes improvements in computer vision, machine learning,
data analytics, backend engineering, frontend development,
documentation, testing, and deployment.

## 1. Getting Started

Fork the repository and clone your fork:

```bash
git clone https://github.com/YOUR_USERNAME/TableSense.git
cd TableSense
```

Add the original repository as upstream:

```bash
git remote add upstream https://github.com/vk18100/TableSense.git
```

Read the project documentation before making changes:

- [Project Overview](README.md)
- [System Architecture](docs/architecture.md)
- [Installation Guide](docs/installation.md)
- [Event Contract](docs/contract.md)
- [Security Policy](SECURITY.md)

## 2. Development Workflow

Update your local repository:

```bash
git fetch upstream
git switch main
git merge --ff-only upstream/main
```

Create a dedicated branch:

```bash
git switch -c feature/your-feature-name
```

### Branch Naming

| Branch Prefix | Purpose |
|---|---|
| feature/ | New functionality |
| fix/ | Bug fixes |
| docs/ | Documentation |
| refactor/ | Code improvements |
| test/ | Automated tests |
| security/ | Security improvements |
| perf/ | Performance optimization |

Avoid making unrelated changes in the same branch.

## 3. Module Ownership

| Module | Maintainer |
|---|---|
| Computer Vision | Vishal Kumar Singh |
| Machine Learning | Vishal Kumar Singh |
| Data Science and Forecasting | Vishal Kumar Singh |
| Backend and APIs | Sristi Gupta |
| Frontend Application | Sristi Gupta |
| System Integration | Both Maintainers |

Changes affecting shared interfaces should be reviewed
by both maintainers.

## 4. Coding Standards

### Python

- Follow consistent Python coding conventions.
- Use meaningful variable and function names.
- Keep functions focused on specific responsibilities.
- Add type hints where appropriate.
- Handle exceptions explicitly.
- Avoid unnecessary dependencies.
- Preserve compatibility with existing modules.

### TypeScript and React

- Use TypeScript for application code.
- Prefer reusable React components.
- Avoid unnecessary duplication.
- Maintain responsive layouts.
- Use Tailwind CSS consistently.
- Preserve existing API contracts.
- Handle loading, empty, and error states.
- Avoid unnecessary API requests and WebSocket connections.

### General Guidelines

- Write readable and maintainable code.
- Keep comments useful and concise.
- Avoid hardcoded credentials.
- Do not introduce fabricated operational data.
- Update documentation when behavior changes.

## 5. AI and Machine Learning Contributions

Changes to the vision pipeline must preserve compatibility
with backend event processing.

When modifying detection, tracking, or forecasting:

- Document model and configuration changes.
- Preserve existing table identifiers and event schemas.
- Evaluate changes using appropriate datasets.
- Record actual performance measurements.
- Separate simulated results from real-world results.
- Do not publish unauthorized restaurant footage.
- Do not commit unnecessary model weights or private datasets.
- Explain any changes to state transition thresholds.

Model accuracy claims must be supported by reproducible
evaluation results.

## 6. API and Integration Compatibility

The vision-to-backend event contract is documented in:

[docs/contract.md](docs/contract.md)

Changes to API endpoints, request schemas, response schemas,
authentication behavior, or WebSocket messages must be
coordinated across affected modules.

Breaking changes require explicit documentation and review.

## 7. Testing Requirements

Run relevant tests before submitting a contribution.

### Vision and Utility Tests

From the project root:

```bash
python -m pytest -q tests
```

### Backend Tests

From the project root:

```bash
cd backend
python -m pytest -q
```

### Frontend Validation

From the project root:

```bash
cd frontend
npm ci
npm run typecheck
npm run build
```

### Python Dependency Verification

```bash
python -m pip check
```

### Docker Verification

When Docker is available:

```bash
docker compose config --quiet
docker compose build
```

Use isolated test databases and avoid modifying actual
restaurant operational data during testing.

## 8. Commit Message Guidelines

Use clear commit messages that describe the purpose
of each change.

Examples:

```text
feat: improve table occupancy detection
fix: resolve WebSocket reconnection issue
docs: update installation instructions
test: add table state transition tests
refactor: simplify event processing
perf: optimize frame processing
security: improve environment configuration
```

Keep commits focused and avoid including unrelated files.

## 9. Pull Request Process

Before creating a pull request:

- Ensure relevant tests pass.
- Review all modified files.
- Update affected documentation.
- Remove temporary debugging code.
- Verify that no credentials are included.
- Explain integration or configuration changes.

Push your contribution:

```bash
git add <changed-files>
git commit -m "Describe your changes"
git push origin feature/your-feature-name
```

Create a pull request targeting the main branch of
the original repository.

Include:

- Summary of the changes
- Reason for the contribution
- Affected modules
- Testing performed
- Screenshots for visual changes
- Evaluation results for AI/ML changes
- Known limitations

Maintainers should review changes before merging.

## 10. Reporting Bugs

Use GitHub Issues:

https://github.com/vk18100/TableSense/issues

Include:

- Clear description of the problem
- Steps to reproduce
- Expected behavior
- Actual behavior
- Operating system
- Relevant dependency versions
- Sanitized logs or screenshots

Security vulnerabilities should be reported privately
according to the security policy.

## 11. Feature Requests

Feature requests should explain:

- The problem being addressed
- The proposed functionality
- Expected user benefits
- Affected components
- Potential integration challenges

Proposed features should align with the project's
restaurant intelligence and monitoring objectives.

## 12. Files That Must Not Be Committed

- Actual .env files
- API keys and passwords
- JWT signing secrets
- Python virtual environments
- node_modules directories
- Database backups
- Unauthorized camera footage
- Private datasets
- Temporary build outputs
- Editor history
- Unnecessary generated model files

Review staged changes before committing:

```bash
git diff --cached --name-status
```

## 13. Security and Privacy

All contributions must respect restaurant data privacy,
application security, and authorized camera usage.

See [SECURITY.md](SECURITY.md) for additional requirements.

## 14. Community Guidelines

- Communicate respectfully.
- Provide constructive technical feedback.
- Respect the work of other contributors.
- Document disagreements clearly.
- Prioritize correctness, maintainability, and security.

## 15. Maintainers

### Vishal Kumar Singh

AI/ML and Data Science

GitHub: https://github.com/vk18100

### Sristi Gupta

Full-Stack Development

GitHub: https://github.com/sristigupta04

---

Thank you for contributing to TableSense.