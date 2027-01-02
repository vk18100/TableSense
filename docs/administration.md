# Platform administration

The **Platform → Administration** link opens `/admin`. Platform access starts disabled. Restaurant owners still manage their own staff under **Team Management**.

## Enable one administrator

1. Turn on `AUTH_ENABLED` and use a strong, private JWT signing secret. Use an owner who created their restaurant through verified email signup. A seeded manager or invited user is ineligible.
2. As the operator, verify the intended owner and their immutable login address in the correct database. The following read-only query lists eligible accounts. Keep the results private.

   ```sql
   SELECT u.id, u.username, r.name
   FROM users u
   JOIN restaurants r ON r.id = u.restaurant_id
   WHERE u.is_owner AND u.role = 'manager'
     AND NOT u.disabled AND NOT u.platform_suspended AND NOT r.platform_suspended
     AND EXISTS (
       SELECT 1 FROM account_activity a
       WHERE a.user_id = u.id AND a.action = 'RESTAURANT_CREATED'
     );
   ```

3. Set `PLATFORM_ADMIN_ACCOUNT` on the backend to the exact user ID and login joined by a colon, such as `42:owner@example.test`. Keep this value out of the frontend, git and screenshots. Restart the API and sign in again. A pre-existing ordinary session cannot gain the privilege.
4. Confirm that another owner, a manager and a waiter cannot open the page. To revoke access, clear the variable and restart all API processes. Before granting the same account access again, revoke its remaining sessions via **Account Security**.

## Using the panel

- **Restaurants** shows membership totals and camera agent connectivity. **Users** lists owners, managers and waiters. Search either directory and use the confirmation dialog to change access. The administrator's own login and own restaurant are protected.
- **Security activity** shows recorded successful and failed sign-ins for known accounts, plus each platform access change with its actor, target and time. Sign-in attempts for unknown usernames are omitted.
- **Refresh** requests a new snapshot. A successful response confirms API and database reachability at the displayed time. Camera status covers agents connected to this server process. It does not measure camera quality or availability across multiple processes.
- Manager counts include owners. Counts include suspended members but exclude former team members. A removed team member who is still suspended stays listed until the platform suspension is lifted. They still need a new team invitation.

## What changes when access is suspended

Access changes require a sign-in within the last 15 minutes. The API checks the signed session, current owner record, signup history and server setting. Existing restaurant routes stay scoped to the signed-in user's own restaurant. The panel never returns camera frames, credentials, push endpoints or reset codes.

Suspending an account revokes its sessions, pending reset and sent invitations, removes push subscriptions and releases any active waiter assignments. Suspending a restaurant revokes member sessions and pending reset and invitation access, removes subscriptions, stops agent connections and prevents event ingestion. Restaurant data and connection keys are retained. Reactivation preserves individual access restrictions. Members must sign in again and re-enable push notifications.

Schema setup adds a default-false flag to restaurants and users and creates the `platform_audit` table. Disable the panel by clearing the server setting. Rolling back to a pre-feature build would stop enforcing suspensions.

## Local verification

With the frontend built and Python Playwright with Chromium installed, run `python -m tools.check_admin` from the project root. It uses an isolated SQLite demo and disposable addresses. Set `ADMIN_PREVIEW_DIR` to a local directory to capture the three preview images. Run `python -m pytest -q tests/test_admin.py` from `backend` for the API tests.
