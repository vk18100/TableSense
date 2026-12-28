"""Send recovery messages without logging addresses, codes or provider responses."""
import logging
import os
import re

import httpx

from . import config

logger = logging.getLogger(__name__)
# Accept a single mailbox only. A profile field must never become a recipient list.
MAILBOX = re.compile(r"[a-zA-Z0-9_+.'%-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+")


def configured() -> bool:
    return bool(
        config.AUTH_ENABLED and os.getenv("CAMERA_LOCAL_DEMO") != "1"
        and len(config.PASSWORD_RESET_SECRET.strip()) >= 32
        and config.RESEND_API_KEY.strip() and MAILBOX.fullmatch(config.RESET_EMAIL_FROM)
    )


def send_email(recipient: str, subject: str, text: str) -> None:
    if not configured() or not MAILBOX.fullmatch(recipient):
        return
    try:
        response = httpx.post(
            "https://api.resend.com/emails",
            headers={"Authorization": f"Bearer {config.RESEND_API_KEY}"},
            json={"from": f"TableSense <{config.RESET_EMAIL_FROM}>", "to": [recipient],
                  "subject": subject, "text": text},
            timeout=8, follow_redirects=False,
        )
        if not response.is_success:
            logger.warning("Recovery email rejected (HTTP %d)", response.status_code)
    except (httpx.HTTPError, ValueError):
        logger.warning("Recovery email delivery could not be confirmed")
