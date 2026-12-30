"""Send recovery messages without logging addresses, codes or provider responses."""
import logging
import os
import re

import httpx

from . import config

logger = logging.getLogger(__name__)
# Accept a single mailbox only. A profile field must never become a recipient list.
MAILBOX = re.compile(r"[a-zA-Z0-9_+.'%-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+")


def _sending_key() -> str:
    if config.EMAIL_PROVIDER == "brevo":
        return config.BREVO_API_KEY.strip()
    if config.EMAIL_PROVIDER == "resend":
        return config.RESEND_API_KEY.strip()
    return ""


def configured() -> bool:
    key = _sending_key()
    return bool(
        config.AUTH_ENABLED and os.getenv("CAMERA_LOCAL_DEMO") != "1"
        and len(config.PASSWORD_RESET_SECRET.strip()) >= 32
        and key and key.isascii() and key.isprintable()
        and MAILBOX.fullmatch(config.RESET_EMAIL_FROM)
    )


def send_email(recipient: str, subject: str, text: str) -> None:
    if not configured() or not MAILBOX.fullmatch(recipient):
        return
    key = _sending_key()
    if config.EMAIL_PROVIDER == "brevo":
        url = "https://api.brevo.com/v3/smtp/email"
        headers = {"api-key": key}
        payload = {
            "sender": {"name": "TableSense", "email": config.RESET_EMAIL_FROM},
            "to": [{"email": recipient}],
            "subject": subject,
            "textContent": text,
        }
    else:
        url = "https://api.resend.com/emails"
        headers = {"Authorization": f"Bearer {key}"}
        payload = {
            "from": f"TableSense <{config.RESET_EMAIL_FROM}>",
            "to": [recipient],
            "subject": subject,
            "text": text,
        }
    try:
        response = httpx.post(
            url, headers=headers, json=payload, timeout=8, follow_redirects=False,
        )
        if not response.is_success:
            logger.warning("Transactional email rejected (HTTP %d)", response.status_code)
    except (httpx.HTTPError, ValueError):
        logger.warning("Transactional email delivery could not be confirmed")
