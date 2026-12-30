# Password recovery

Select **Forgot password?** on the sign-in page. Enter the same email or username used to sign in. Type or paste the six-digit code from your email, choose a different password, then sign in again. A successful reset signs out all existing TableSense sessions for that account.

## Enable email delivery

Password resets, restaurant verification and team invitations use one HTTPS email provider. TableSense sends each message to the selected provider only. An invalid provider name or a missing key disables email.

1. Choose a provider and verify the sender.
   - **Brevo** — [Verify the sender address](https://help.brevo.com/hc/en-us/articles/208836149-Create-a-new-sender-From-name-and-From-email) and [create an API key](https://help.brevo.com/hc/en-us/articles/40159485019794-Create-and-manage-your-API-keys) with permission to send transactional email. Use the HTTPS API key. An SMTP password won't work. Brevo can rewrite the sending address for a free mailbox such as Gmail. Check delivery before enabling public signup.
   - **Resend** — [Verify a sending domain](https://resend.com/docs/dashboard/domains/introduction) you control. Create a [sending API key](https://resend.com/docs/dashboard/api-keys/introduction) restricted to that domain.
2. Generate a separate reset secret locally with `python -c "import secrets; print(secrets.token_urlsafe(48))"`. Keep the output private.
3. On Render, open **tablesense-api → Environment**. Set the variables below in the backend service. For local development use the root `.env` instead. Keep secrets out of Git and frontend variables.
4. Restart or redeploy the backend with authentication enabled. Startup creates the two recovery tables through the existing schema setup. Use persistent storage. All workers must share the database and secret.
5. Test with an account and mailbox you control. Confirm receipt, reset once, and verify that the old password and old sessions no longer work. Check the sender's delivery log if email does not arrive.

| Backend setting | Value |
| --- | --- |
| AUTH_ENABLED | true |
| PASSWORD_RESET_SECRET | Independent random secret of at least 32 characters |
| EMAIL_PROVIDER | `brevo` or `resend`. Existing installations default to `resend`. |
| BREVO_API_KEY | Required only for Brevo |
| RESEND_API_KEY | Required only for Resend |
| RESET_EMAIL_FROM | One verified sender address without a display name |
| APP_ORIGIN | Public HTTPS site URL for invitation links |
| ALLOW_RESTAURANT_SIGNUP | Set to `false` until email delivery is verified. Set to `true` to allow new owners. |
| MANAGER_RECOVERY_EMAIL | Private inbox for the built-in manager username |
| WAITER_RECOVERY_EMAIL | Separate private inbox for the built-in waiter username |

For invited accounts the destination is the email used as the sign-in username. For the two built-in accounts enter **manager** or **waiter** in the form. Leaving either mailbox blank disables recovery for that account. Do not use a shared staff mailbox for a manager. Editing the unverified contact address on Profile cannot redirect recovery email. Linked Google identities are unchanged.

The disposable camera practice app disables recovery so it cannot send real emails. Its credentials are temporary. The normal server returns an unavailable message when email configuration is missing. Regular sign-in still works.

## Limits and failure handling

- Requests have the same public response regardless of account existence, delivery, or account-specific throttling. The server processes mail after that response. Check spam, wait for the resend timer, and contact the administrator if the code still does not arrive.
- Each account can request one email per 60 seconds and five per hour. New codes replace prior codes. Each expires in 10 minutes or after five incorrect attempts.
- A valid code is exchanged once for a five-minute reset ticket kept in memory. Refreshing the page discards the ticket. Neither codes nor tickets are stored in plaintext in the database.
- Per client IP, allow 10 requests for codes and 50 requests each for verification and reset in a 15-minute window. Configure trusted proxy addresses correctly so the service sees real client IPs. Avoid logging request bodies.
- Existing passwords and sessions are unchanged until the reset succeeds. The service sends a confirmation email and records a PASSWORD_RESET activity. A provider outage can delay or prevent email. The application does not retry delivery automatically.

## Local tests

From the backend directory run `python -m pytest -q tests/test_recovery.py`. The tests use an isolated database and intercept email delivery. No real sender or mailbox is required.
