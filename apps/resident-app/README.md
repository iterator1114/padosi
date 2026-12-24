# Padosi · Lean v1

React Native client for the [Padosi Figma mobile app](https://www.figma.com/design/0HZDm909yOxVt4kTiMRq1d/Padosi-%E2%80%93-Lean-v1?node-id=5-3). The app has English and Hindi interfaces, a resident experience and an in-app worker mode.

## Run locally

Use Node 24 LTS (24.3 or later) and npm. From the repository root run

```sh
cd apps/resident-app
npm ci
npm start
```

Open the Expo QR code with an Expo Go build compatible with SDK 58 on the same Wi-Fi network. For an emulator, start the Android emulator or iOS Simulator and press **a** or **i** in the Expo terminal. For the browser build, use **w** or run `npm run web`. If your device's Expo Go does not support the SDK, `npx expo run:android` or `npx expo run:ios` uses the corresponding local native toolchain. iOS compilation requires macOS and Xcode.

This is a managed Expo project. Local native project files are generated when needed. The dependency lockfile is included. The source ZIP excludes installed dependencies and build outputs.

## Connect to the API

By default the app connects to [Padosi’s Render development API](https://padosi-api-dev.onrender.com). No local server or environment file is required. Use **Check server connection** on the phone number screen to check liveness and readiness without sending an SMS. Sending a code or completing signup can send an actual SMS or create an account on the selected backend.

To override this default, copy `.env.example` to `.env.local` in `apps/resident-app` and set `EXPO_PUBLIC_API_URL` as shown below. A trailing `/v1` is optional. Expo includes this public value in the bundle. Keep credentials out of it.

| Target | Configuration |
| --- | --- |
| Render development API | Remove the variable or set `EXPO_PUBLIC_API_URL=https://padosi-api-dev.onrender.com` |
| Offline walkthrough | Set `EXPO_PUBLIC_API_URL=` with an empty value |
| Android emulator with a local server | `EXPO_PUBLIC_API_URL=http://10.0.2.2:3000` |
| iOS simulator or browser with a local server | `EXPO_PUBLIC_API_URL=http://localhost:3000` |
| Another server on a phone or release build | Use an HTTPS origin reachable from the device |

Restart Metro with `npx expo start --clear` after changing the setting. Rebuild installed binaries to change their bundled configuration. The earlier offline APK cannot connect to the API. An unreachable server produces an error and never enables demo login.

For local testing, start the [backend](../../backend/README.md) with PostgreSQL, PostGIS and Redis. Migrate and seed a local database. With `SMS_PROVIDER=console`, read the six-digit test code from the server log. Choose Resident, search for **Sushant**, select **Sushant Lok Phase 2**, **Block C**, flat **201**, and confirm consent. Tap the address on Home to refresh or cancel a pending request. The hosted database may have different data.

For Expo Web, include the exact browser origin in the deployed server’s `CORS_ORIGINS`, for example `http://localhost:8081`, and deploy the backend change that allows PATCH and DELETE. Native mobile clients do not use browser CORS. Development builds accept local network HTTP where the device permits it. Use only test data on local HTTP.

### Connected features

- SMS login and signup, resend cooldown, attempt feedback, session restoration, token rotation and logout.
- Profile name, about, English/Hindi preference, role selection and mode switching. Adding a role is permanent on the current backend.
- Signed-in devices under Profile or Me, individual revocation and logout on all devices.
- Colony and block lookup, founding requests, joining a flat with consent, membership status and pending cancellation. Home and verification screens refresh on `/v1/rt` events and on return to the app. A newly verified resident gets a fresh access token for the colony.
- After joining, choose a method offered by `GET /v1/me/verification`. Request RWA approval, ask eligible neighbours, or submit proof. Track confirmations and document review under **My home**. A rejected document can be replaced when uploads are available. Expired or rejected memberships can re-enter an address.
- Open the Home bell for pending neighbour requests. Review a request before confirming or declining it. While it is pending you can change your answer. The second confirmation from a different home completes verification.
- **Share request link** opens the Android share sheet. Installed builds handle `padosi://vouch/<membership-id>`. If a messenger doesn't recognise the link, paste it under **Notifications**. The recipient must sign in and meet the server's eligibility checks. The link alone grants no access.

### Android document verification

Install dependencies with `npm ci` and rebuild the Android app for the native document picker, image tools and link handler. Select a JPEG, PNG or PDF. Android downsamples photos and encodes them as JPEG. The submitted file must fit within 5 MiB. The app asks for a signed upload URL, sends the raw bytes directly to storage without a session token, and submits the upload ID with the document type. A document is sent only after **Submit for verification**.

The backend needs its private R2 documents bucket and credentials configured for uploads. Keep all storage credentials on the server. If storage is unavailable, use another method offered by the server. The RWA and staff review screens remain in [rwa-web](../rwa-web).

The native app keeps a device ID and rotating refresh credentials in Expo SecureStore. The bearer token stays in memory. The web preview uses in-memory sessions, so reloading requires sign-in. Token rotation is shared by simultaneous requests. A lost POST response is retried with its original idempotency key.

Other screens still use sample data. Worker jobs, worker ID verification, payments, notices, posts, complaints and emergency actions have no corresponding mobile modules registered on this backend revision. The screen index is available in offline mode only.

## Review the offline prototype

- **All screens** — Tap the Padosi logo on any welcome slide, long-press a bottom tab, or open Profile → Screen index. Filter by name or ID. The index includes 92 routes counting alternate states and permission prompts. Its review header lets you return to the list. The welcome carousel, OTP and loading timers pause when opened directly from the index.
- **Resident** — Get started → Send code → My home is in a colony. Keep the example number. The six-digit code fills automatically. Confirm Shanti Nagar, select a verification method and follow the bottom button. From the pending screen, either open Home or set up the profile and household.
- **Worker** — Choose I work in people’s homes after the demo OTP, then follow the four steps through the trial plan. Profile → Switch to worker mode jumps directly to the dashboard. Me → Switch to resident mode returns to resident Home.
- **Language** — Use EN / हिं on the introduction, index or profile setup, or change language in Settings. The selected language and text size reset on restart.
- **Bill outcomes** — Open the sample maintenance bill and select Google Pay for success, PhonePe for pending or Paytm for failure. Check status leads from pending to success. Retry reopens the payment sheet.
- **Other variants** — Try a short mobile number for the phone error, or use the screen index for rejected ID, OTP error, offline SOS, force update, maintenance, loading and empty states. The worker verification status row also leads to the rejected-ID example.
- **Safety** — SOS, call, payment, upload, authentication, QR and share actions are simulations. They do not reach emergency responders, banks, devices or external services. Use sample data only. No backend, persistent account, system permission prompt or real QR token is attached.

## Source map

| File | Responsibility |
| --- | --- |
| App.tsx | Font setup, screen dispatch, stack, Android back, review index and transient states |
| src/api/client.ts | Typed REST calls, retry and token rotation, WebSocket subscription |
| src/api/session.tsx | Device storage, sign-in state, roles, localized errors |
| src/api/residency.ts | Resident status, membership changes and incoming requests |
| src/api/proof.ts | Document picker, photo compression and direct upload |
| src/screens/Verification.tsx | Verification methods, status, neighbour requests and decisions |
| src/screens/Connected.tsx | Connected onboarding, profiles, colony requests, devices |
| src/routes.ts | Screen IDs, English and Hindi names, tab destinations and navigation rules |
| src/ui.tsx | Colors, text, inputs, buttons, sheets, cards, safe areas and tab bars |
| src/screens/Onboarding.tsx | Launch, introductions, sign-in, choice of role, verification, consent and permissions |
| src/screens/Community.tsx | Home, notices, feed, status, essentials and notifications |
| src/screens/Account.tsx | Invitations, profile, settings, app states, privacy and help |
| src/screens/Bills.tsx | Bills, UPI sheet, outcomes and receipts |
| src/screens/Complaints.tsx | Complaint creation, community list and progress |
| src/screens/Directory.tsx | Find help, profiles, simulated calls and reviews |
| src/screens/Safety.tsx | Alerts, online and offline SOS previews, contacts |
| src/screens/Household.tsx | Helpers, attendance, pay, vehicles and stickers |
| src/screens/Worker.tsx | Worker onboarding, home, calls, reviews, settings and pass |

See [SCREENS.md](SCREENS.md) for all IDs. Consent RES-11 is part of RES-06 in the design. The two modes share phone and OTP screens before RES-03r. Animation-only frames are represented within their screen, not separate navigation stops. The RWA web portal, internal web console and public website are outside this mobile repo.

## Implementation notes

The UI is built from native components with flexible spacing and scrollable content based on the 360 × 800 frames. Figma was reviewed visually. Plus Jakarta Sans, Hind, Lucide icons, gradients, illustrations and sample copy are approximations. Some Hindi wording and the contents of secondary states were adapted. The design contains different example identities and places across frames. In offline mode, data is illustrative and nothing is submitted. Some sample rows share a static detail screen.

Use the shared navigation context to connect future screens. Extend the typed API client as new backend modules become available. Bilingual strings use English and Hindi separated by a vertical bar. The index and navigation tests use the route catalog.

## Checks

```sh
npm test
npx expo export --platform android --platform ios
npx expo export --platform web
```

The tests run strict TypeScript checks and Node tests for coverage of the numbered screens, tab history, repeated actions, transient states and role switches. Expo exports produce application bundles. Installable signed binaries require a separate native build.


### Optional backend integration test

Use a disposable local database and Redis with the backend migrations and seed applied. This test creates sample accounts and records. It launches Fastify on loopback with in-memory SMS and storage providers, exercises all 21 mobile REST endpoints and checks both health routes. It waits for the actual OTP cooldown. Run from `backend/` with the backend dependencies installed and local configuration in `.env`.

```sh
NODE_ENV=test APP_ENV=local node --env-file=.env --import tsx ../apps/resident-app/tests/backend.integration.mjs
```
