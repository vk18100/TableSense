# Security Policy

## Overview

TableSense is an AI-powered restaurant monitoring platform that
processes operational data through computer vision, backend APIs,
machine learning, and real-time web applications.

Security and responsible data handling are important throughout
the application lifecycle.

## Supported Versions

Security fixes are currently targeted at the latest version
of the main branch.

| Version | Security Support |
|---------|------------------|
| Latest main branch | Supported |
| Older commits | Not actively maintained |
| Experimental branches | Not guaranteed |

## Reporting a Vulnerability

If you discover a security vulnerability, please report it
privately to the project maintainers.

Use GitHub private vulnerability reporting when available:

https://github.com/vk18100/TableSense/security

If private reporting is unavailable, contact a maintainer
privately through their GitHub profile.

### Maintainers

- Vishal Kumar Singh: https://github.com/vk18100
- Sristi Gupta: https://github.com/sristigupta04

Please include:

- Description of the vulnerability
- Affected application component
- Steps to reproduce the issue
- Potential security impact
- Suggested remediation, if available
- Relevant logs with sensitive information removed

Do not publicly disclose credentials, personal information,
or unresolved security vulnerabilities.

## Authentication and Authorization

TableSense includes authentication and authorization mechanisms
for controlling access to restaurant operations.

Security-related functionality includes:

- JWT-based authentication
- Manager and waiter roles
- Protected backend endpoints
- Protected frontend routes
- Google OAuth integration
- Account session management
- Account activity monitoring
- Protected vision event ingestion

Frontend route protection must not replace backend
authorization checks.

Authentication must be enabled before production deployment.

## Environment Security

Sensitive configuration must be stored in local environment
variables or an appropriate production secret manager.

Never commit the following values:

- JWT signing secrets
- Google OAuth client secrets
- Event ingestion API keys
- PostgreSQL passwords
- Manager and waiter passwords
- VAPID private keys
- Camera credentials
- Authentication tokens

The .env.example file must contain placeholders only.

Generate strong, independent secrets using:

```bash
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

## Database Security

Database files may contain sensitive restaurant information.

Security requirements:

- Restrict database access.
- Use strong database credentials.
- Keep database backups outside the public repository.
- Configure persistent storage for production deployments.
- Encrypt sensitive backups where appropriate.
- Avoid exposing database ports publicly.
- Use isolated databases for testing and simulation.

## API Security

Backend APIs must validate incoming requests and enforce
appropriate user permissions.

Recommended security controls:

- Input validation
- Authentication and authorization
- Protected event ingestion
- Request size limits
- Rate limiting
- Secure error handling
- Restricted cross-origin access
- HTTPS communication

Controls that have not been implemented or tested must be
treated as production security requirements rather than
existing guarantees.

## WebSocket Security

Real-time communication must protect restaurant operational data.

Production requirements include:

- Secure WebSocket connections over WSS
- Authentication validation
- Appropriate role-based data access
- Connection origin validation
- Secure reconnection behavior
- Protection against unauthorized event access

## Computer Vision and Camera Security

Camera access must be authorized by the restaurant operator.

- Keep RTSP credentials private.
- Restrict camera network access.
- Do not publish unauthorized restaurant footage.
- Avoid unnecessary retention of identifiable video.
- Protect local datasets and recorded video files.
- Validate model weights obtained from external sources.

TableSense focuses on operational activity rather than
personal identity recognition.

## Restaurant Data Privacy

Operational data can include:

- Table occupancy
- Customer counts
- Table state transitions
- Dining duration
- Waiting queue information
- Staff assignments
- Service activity

Data collection should be limited to information necessary
for restaurant monitoring.

Restaurant operators are responsible for obtaining appropriate
authorization and complying with applicable privacy requirements.

## Dependency Security

Project dependencies should be reviewed periodically.

Python dependency compatibility:

```bash
python -m pip check
```

Frontend dependency vulnerability review:

```bash
cd frontend
npm audit
```

Compatibility checks and vulnerability audits serve different
purposes. Passing one does not guarantee the other.

Dependency updates must be tested before merging.

Avoid uncontrolled dependency upgrades that may break
computer vision or application integration.

## GitHub Repository Security

The repository should exclude:

- Environment configuration files
- Private credentials
- Python virtual environments
- Node.js dependencies
- Database backups
- Editor history
- Unauthorized video recordings
- Private datasets
- Temporary application files

Recommended GitHub security settings:

- Secret scanning and push protection, where available
- Dependabot alerts
- Dependency security updates
- Branch protection rules
- Required CI checks
- Pull request review

Removing sensitive files from the latest commit does not
automatically remove them from historical commits.

## Security Incident Response

If credentials or sensitive information are exposed:

1. Revoke or rotate affected credentials immediately.
2. Identify the affected files and commits.
3. Review access logs and possible unauthorized activity.
4. Remove sensitive information from tracked files.
5. Coordinate repository history cleanup when necessary.
6. Update affected application configuration.
7. Restart and verify affected services.
8. Document the incident without exposing sensitive values.

Repository history rewriting must be coordinated with all
contributors.

## Production Security Checklist

- [ ] Authentication enabled
- [ ] Default passwords replaced
- [ ] Strong JWT secret configured
- [ ] Secure event ingestion key configured
- [ ] Database credentials secured
- [ ] Google OAuth configuration verified
- [ ] HTTPS configured
- [ ] Secure WebSocket communication verified
- [ ] Backend authorization tested
- [ ] Rate limiting reviewed
- [ ] Dependencies audited
- [ ] Git history reviewed for exposed credentials
- [ ] Previously exposed credentials rotated
- [ ] Database backups protected
- [ ] Camera access restricted
- [ ] Restaurant data privacy requirements reviewed
- [ ] Automated tests passing
- [ ] Docker deployment tested

## Security Disclaimer

TableSense is an academic and portfolio software project.

The application has not undergone an independent professional
security audit. Production deployments require additional
security assessment, integration testing, and infrastructure
hardening.

No software system can guarantee complete protection against
all security vulnerabilities.

---

Maintained by the TableSense development team.

Vishal Kumar Singh — AI/ML and Data Science

Sristi Gupta — Full-Stack Development