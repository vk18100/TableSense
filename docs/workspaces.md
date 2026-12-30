# Restaurant workspaces

Each restaurant has its own floor, team, live tables, waiting queue, alerts, settings, camera station and visit history. Table IDs such as T01 are local to a restaurant. An email can belong to one restaurant at a time. There is no restaurant picker or public manager role selector.

## Set up a restaurant

1. Enable authentication and follow [email setup](password-recovery.md). Set a private, random JWT_SECRET and a separate PASSWORD_RESET_SECRET. Select Brevo or Resend with EMAIL_PROVIDER and configure the matching API key and verified RESET_EMAIL_FROM. Use the public HTTPS site origin for APP_ORIGIN and restrict CORS_ORIGINS to trusted origins. Keep all credentials out of Git.
2. Set ALLOW_RESTAURANT_SIGNUP=true to allow new owners. Set it to false to close registration while retaining staff invitations. Signup requires working email configuration and is disabled in the local camera demo. For a fresh public installation, use SEED_USERS=false to avoid creating built-in demo users. Changing that flag does not remove existing accounts.
3. Select **Create workspace** on the sign-in page. Enter the owner's name, work email, restaurant name and table count. The six-digit email code expires after ten minutes, allows five attempts and can be resent after one minute. Choose a password and sign in.
4. In **Settings → Floor setup**, choose 1–50 tables with 1–12 seats each. New floors start with four seats per table. Changing the table count rearranges the grid. Stop the camera first. Only free or ready tables at the end can be removed. Unmap their camera zones before removing them. Custom legacy ID layouts are read-only here.

## Team access

| Member | Permissions |
| --- | --- |
| Owner | All manager actions, plus managing other managers and rotating connection keys |
| Manager | Manage waiters, floor, assignments, cameras, queue, settings and reports in this restaurant |
| Waiter | View assigned tables and related waiter alerts, record arrival, service and cleaning, and manage their own account |

An owner is a manager with additional ownership permissions. To share an existing restaurant, use **Team Management → Team access**. Choose an email and role, then send the invitation. The recipient opens **Join your team**, uses that email and the private single-use code, and sets a password. The invitation expires after 24 hours. The code proves access to the invited mailbox. The server determines the role and restaurant. Waiters see their first task after a manager assigns them a table.

The sender can check pending invitations and cancel them. Sending again for the same email and role replaces the previous code after the cooldown. A queued message is not a delivery receipt. Check the provider's delivery history if no email arrives. If an address already belongs to another restaurant, use a separate address.

Removing a member revokes sessions, outstanding invitations they issued, push subscriptions and open assignments. It retains historical records. A fresh invitation from the same restaurant can restore access. Only an owner can restore a former manager. Owners cannot remove themselves or transfer ownership here.

## Camera and API connections

- Open **Settings → Camera and event API keys** as the owner. Generate the camera key, save it privately and enter it during `python -m camera_agent.setup` on the restaurant PC. For an existing agent, change CAMERA_AGENT_KEY in its private .env.cameras file and restart it. See [camera setup](cameras.md). The server stores a digest of each key. Rotating it disconnects the previous station.
- Each restaurant supports one connected station and one active camera. Map the restaurant's own table IDs before enabling detection. Recorded videos cannot publish to a live workspace.
- For a separate vision client posting to the event and heartbeat endpoints, generate the event API key instead and pass it in the X-API-Key header. Never put it in a URL. A client cannot select another restaurant by changing the event payload.

## Upgrade and operations

Back up the database and test the upgrade on a copy first. Stop old API instances before switching versions. Run one API worker per deployment. Live state, WebSocket connections, alerts, camera frames and queues are held in that process. Use persistent database storage. Keep the original backup for rollback because older code cannot isolate new restaurant rows.

Startup assigns existing users, events and visits to the original workspace. It copies settings, cleaning assignments and camera profiles once and preserves the original tables. The existing manager named manager becomes owner, falling back to the first active manager by ID. Verify that choice before opening access. Existing account passwords are preserved.

Legacy server camera and ingest keys apply only to the original restaurant until the corresponding key is replaced. With authentication enabled, direct uploads require an ingest key. The old file-based forecast belongs only to the original workspace. New restaurants use seasonal averages from their own history. All restaurants use the configured server time zone.

Re-enable push alerts after upgrading or signing out. Push delivery requires a valid session. Existing email-less installations retain manual waiter codes for the original restaurant only. When email delivery is configured, replace any outstanding manual codes with email invitations.

Run `python -m pytest -q` from the backend directory to check upgrade, isolation, role permissions, signup, invitation redemption, key rotation, waiter actions and access removal. The tests use disposable SQLite databases and intercept outgoing mail.
